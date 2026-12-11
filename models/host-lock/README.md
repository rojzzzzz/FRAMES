# Host lock

Run `npm ci`, then `npm run check:model:host-lock` (Node 24+, no Java).
Quint is pinned to 0.35.0 and uses its TypeScript evaluator.

The command exhaustively expands the finite state set in `host-lock.qnt`, asserts
that expansion reached a fixed point, checks every reachable state's safety and
recovery, then removes the guard in a temporary copy. The same safety assertion
must reject that copy. Parse errors, missing tools and unrelated failures do not
count as catching the mutation. No production source is mutated.

## Correspondence

| Model | Implementation |
| --- | --- |
| `launch`, `guard` | `tryGuard` / SQLite `BEGIN IMMEDIATE`; acquisition without a guard cannot change the lock |
| `inspect`, absent file | `readLock` followed by exclusive `writeFile(..., { flag: 'wx' })` |
| incomplete file, `aged` | `readLock` returns undefined; `abandoned` becomes true after 2 seconds |
| guarded file, owner | `guarded: true`, instance identity; may be stale after a crash |
| dead / live legacy file | `legacyProcessEnded`, including a PID reused after the lock was written |
| `write` | completion of the initial JSON write; a crash can leave it incomplete |
| `listen`, `publish` | `launch` starts HTTP before `owned.ready` publishes its URL |
| `held` | another program denies delete/replace access to `server.lock` |
| `publish`, `stop`, `release` | replacement succeeds or fails into cleanup; HTTP drains before release; the guard closes even if unlink fails |
| `crash` | process death stops HTTP and releases the OS guard, leaving lock bytes behind |

`tests/host-lock.test.ts` supplies the existing concrete cases: truncated writes,
legacy PID reuse, temporary and prolonged Windows holds, and failed publication.
`src/server/host.ts` supplies the listen / publish / drain ordering.

## Claims and limits

- **tested**: all reachable states of two modern launchers for one project,
  starting with no file, a fresh/aged incomplete file, a stale guarded file,
  a dead legacy file, or a live legacy host. Crashes, retry, shutdown, time passing,
  legacy exit and external holds can interleave between modeled operations.
  Listening counts as serving even before the ready URL exists.
- **tested**: every reachable state reaches a ready or reusable host within
  13 recovery steps under the deterministic schedule in `recover`. Every recovery
  step must also be a real model transition. This shows there is no unrecoverable
  modeled lock state; it is a constructive recovery check, not a temporal proof
  for every possible scheduler. Recovery assumes holds cease, crashes/shutdown
  cease, time advances, owners finish, and callers retry after errors/timeouts.
- **tested**: removing the OS guard allows a second launcher to reclaim a guarded
  lock while the first host listens without a ready URL; `singleHostTest` fails.
- **not verified**: arbitrary process counts, all fair schedules, filesystem/SQLite
  correctness, or hostile programs editing/deleting the guard file. Extend the
  model or run platform integration tests to check these.
- **not verified**: unconditional availability for legacy locks whose process
  start time Windows cannot read. The implementation deliberately throws and
  preserves that lock (covered by its existing test). The model assumes legacy
  identity is known; this is a real scope difference, not a new production bug.

The model collapses milliseconds/retry counters to nondeterministic attempts and
an age bit. Held-file replacement may wait or fail; after failure, shutdown and
guard release still occur. Instance IDs and file snapshots collapse to owner
identity because a modern launcher keeps the SQLite guard throughout inspection
and ownership. Legacy *running hosts* are included, but concurrent legacy
launchers writing the file without the modern guard are outside this model.
Malformed URLs / failed probes do not grant ownership and are represented by
retry rather than HTTP payloads. No production behavior is changed.

Quint's ordinary simulator only samples executions; this model instead computes
the finite closure inside deterministic Quint tests. See the
[Quint simulator documentation](https://quint.sh/docs/simulator).
