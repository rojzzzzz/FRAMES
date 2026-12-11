module host_lock {
  // Two modern launchers, one project; legacy hosts are represented by file=4.
  // phase: idle=0, inspecting=1, writing=2, owned=3, listening=4, ready=5, releasing=6.
  // file: absent=0, incomplete=1, guarded=2, dead legacy=3, live legacy=4.
  type State = { phases: int -> int, guard: int, file: int, owner: int, aged: bool, held: bool }
  pure val processes = Set(1, 2)
  pure val empty = { phases: Map(1 -> 0, 2 -> 0), guard: 0, file: 0, owner: 0, aged: false, held: false }
  pure val initial = Set(empty,
    { ...empty, file: 1 }, { ...empty, file: 1, aged: true },
    { ...empty, file: 2 }, { ...empty, file: 3 }, { ...empty, file: 4 })

  pure def phase(s: State, p: int, n: int): State = { ...s, phases: s.phases.set(p, n) }
  pure def dropGuard(s: State, p: int): State = {
    ...phase(s, p, 0), guard: if (s.guard == p) 0 else s.guard
  }

  // Each event ends at an await / filesystem boundary of takeHostLock or launch.
  pure def launch(s: State, p: int): State =
    if (s.phases.get(p) == 0 and
        s.guard == 0 // MUTATION: require the OS guard
    ) { ...phase(s, p, 1), guard: p } else s

  pure def inspect(s: State, p: int): State =
    if (s.phases.get(p) != 1) s
    else if (s.file == 4 or (s.file == 1 and not(s.aged))) dropGuard(s, p)
    else if (s.file != 0) {
      // unlink failure exits the attempt; its finally closes the guard.
      if (s.held) dropGuard(s, p)
      else { ...s, file: 0, owner: 0, aged: false }
    } else {
      // Exclusive create; the write can be observed incomplete or interrupted.
      { ...phase(s, p, 2), file: 1, owner: p, aged: false }
    }

  pure def write(s: State, p: int): State =
    if (s.phases.get(p) == 2) { ...phase(s, p, 3), file: 2 } else s
  pure def listen(s: State, p: int): State =
    if (s.phases.get(p) == 3) phase(s, p, 4) else s
  pure def publish(s: State, p: int): State =
    if (s.phases.get(p) == 4 and not(s.held)) phase(s, p, 5) else s
  pure def stop(s: State, p: int): State =
    if (Set(3, 4, 5).contains(s.phases.get(p))) phase(s, p, 6) else s
  pure def release(s: State, p: int): State =
    if (s.phases.get(p) == 6) {
      // release closes the SQLite guard even when unlink throws.
      val dropped = dropGuard(s, p)
      if (s.held) dropped else { ...dropped, file: 0, owner: 0, aged: false }
    } else s
  pure def crash(s: State, p: int): State = dropGuard(s, p)

  pure def processSteps(s: State, p: int): Set[State] = Set(
    launch(s, p), inspect(s, p), write(s, p), listen(s, p), publish(s, p),
    stop(s, p), release(s, p), crash(s, p))
  pure def successors(s: State): Set[State] = processes.fold(Set(s), (states, p) => states.union(processSteps(s, p)))
    .union(Set(
      { ...s, held: if (s.file != 0) not(s.held) else false },
      if (s.file == 1) { ...s, aged: true } else s,
      if (s.file == 4) { ...s, file: 3 } else s))
  pure def expand(states: Set[State]): Set[State] = states.fold(states, (acc, s) => acc.union(successors(s)))
  // This is exhaustive finite-state exploration, not random simulation. The
  // fixed-point test fails if the chosen iteration bound ever becomes too small.
  pure val reachable = 0.to(24).fold(initial, (states, _) => expand(states))
  pure def singleHost(s: State): bool =
    processes.filter(p => Set(4, 5).contains(s.phases.get(p))).size() + (if (s.file == 4) 1 else 0) <= 1
  pure def accessible(s: State): bool = s.file == 4 or processes.exists(p => s.phases.get(p) == 5)

  // Recovery contract: external holds cease, crashes/shutdown cease, time passes,
  // active owners finish, and a caller retries after a failed acquisition.
  // This deterministic fair schedule must recover from EVERY reachable state;
  // it does not claim availability under permanent holds or infinitely many crashes.
  pure def recover(s: State): State =
    if (accessible(s)) s
    else if (s.held) { ...s, held: false }
    else if (s.file == 1 and not(s.aged)) { ...s, aged: true }
    else {
      val p = if (s.guard != 0) s.guard else 1
      val n = s.phases.get(p)
      if (n == 0) launch(s, p)
      else if (n == 1) inspect(s, p)
      else if (n == 2) write(s, p)
      else if (n == 3) listen(s, p)
      else if (n == 4) publish(s, p)
      else if (n == 5) s
      else release(s, p)
    }
  pure def recovered(s: State): State = 0.to(12).fold(s, (current, _) => recover(current))

  run fixedPointTest = assert(expand(reachable) == reachable)
  run allReachableSingleHostTest = assert(reachable.forall(s => singleHost(s)))
  // The second launcher sees a guarded lock with no URL while the first host
  // already listens. Without the guard it reclaims that live host's lock.
  pure val firstListening = listen(write(inspect(launch(empty, 1), 1), 1), 1)
  pure val secondListening = listen(write(inspect(inspect(launch(firstListening, 2), 2), 2), 2), 2)
  run singleHostTest = assert(singleHost(secondListening))
  run recoveryTest = assert(reachable.forall(s => accessible(recovered(s))))
  run recoveryUsesRealTransitionsTest = assert(reachable.forall(s => successors(s).contains(recover(s))))
}
