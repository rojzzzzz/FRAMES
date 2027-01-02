/**
 * Where each working agent's badge is. The host paces it, so every browser is told the same thing on the poll it
 * already makes: a step on an object shows long enough for that poll to see it, however quickly the next one follows.
 */

/** A step on an object shows at least this long: a browser asks for the board again 750 ms after each reply. */
const BADGE_DWELL_MS = 1_000;
/** How many steps may wait their turn. Past this the newest replaces the last, so the badge never trails far behind the agent. */
const MAX_WAITING = 3;

/** An agent's participant ID and the object its badge sits on. */
export type Badge = { agent: string; object: string };
/** A step and when the badge shows it. `object` is null for a step on no one object. */
type Stop = { object: string | null; from: number };
type Track = { stops: Stop[]; ends?: number };

/** When the badge may leave `stop`: a step with no badge needs no time to be seen. */
const seen = (stop: Stop) => stop.object === null ? stop.from : stop.from + BADGE_DWELL_MS;

export class BadgeTracks {
  private readonly tracks = new Map<string, Track>();

  /** The agent's step is now on `object`, or on no one object. */
  move(agent: string, object: string | null, now = Date.now()) {
    let track = this.tracks.get(agent);
    if (!track || (track.ends !== undefined && track.ends <= now)) this.tracks.set(agent, track = { stops: [] });
    delete track.ends;
    // Only the step showing now and those still to come matter.
    while (track.stops.length > 1 && track.stops[1]!.from <= now) track.stops.shift();
    const { stops } = track, last = stops.at(-1);
    if (last?.object === object) return;
    const waiting = stops.filter(stop => stop.from > now).length;
    if (last && last.from > now && (last.object === null || waiting >= MAX_WAITING)) {
      stops.pop();
      if (stops.at(-1)?.object === object) return;
    }
    const before = stops.at(-1);
    stops.push({ object, from: before ? Math.max(now, seen(before)) : now });
  }

  /** The agent's run is over: the step showing and the last one taken are seen, those waiting between them skipped, and the badge goes. */
  end(agent: string, now = Date.now()) {
    const track = this.tracks.get(agent), newest = track?.stops.at(-1);
    if (!track || !newest) return;
    const showing = track.stops.findLast(stop => stop.from <= now);
    const last = !showing || newest === showing || newest.object === showing.object ? showing ?? newest : { object: newest.object, from: Math.max(now, seen(showing)) };
    track.stops = showing && showing !== last ? [showing, last] : [last];
    track.ends = Math.max(now, seen(last));
  }

  /** The first time after `now` at which `visible` gives something else without another step, or undefined when it never will. */
  nextChange(now = Date.now()): number | undefined {
    const times = [...this.tracks.values()].flatMap(({ stops, ends }) => [...stops.map(stop => stop.from), ...ends === undefined ? [] : [ends]]).filter(time => time > now);
    return times.length ? Math.min(...times) : undefined;
  }

  /** The badges to show at `now`, one an agent at most. */
  visible(now = Date.now()): Badge[] {
    return [...this.tracks].flatMap(([agent, { stops, ends }]) => {
      if (ends !== undefined && now >= ends) return [];
      const object = stops.findLast(stop => stop.from <= now)?.object;
      return object ? [{ agent, object }] : [];
    });
  }
}
