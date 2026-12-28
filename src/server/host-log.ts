import { appendFileSync, mkdirSync, renameSync, statSync, truncateSync } from 'node:fs';
import { join } from 'node:path';

/** One line of `.frames/logs/host.log`: what the host was doing when it failed, never file contents or secrets. */
export interface HostLogLine {
  time: string;
  level: 'error';
  doing: string;
  message: string;
  code?: string;
}

export type HostLogSink = (line: HostLogLine) => void;

const MAX_MESSAGE = 200;
const MAX_DOING = 80;

/** The first line of an error's message with secrets hidden. A parse error quotes the text it choked on, so it is not shown. */
function describe(error: unknown, hidden: ReadonlySet<string>) {
  if (error instanceof SyntaxError) return 'The file is not valid JSON.';
  let text = (error instanceof Error ? error.message : String(error)).split('\n', 1).join('');
  for (const value of hidden) text = text.split(value).join('[hidden]');
  return text
    .replace(/(key|token|secret|password|authorization)\s*[=:]\s*(?:Bearer\s+)?\S+/gi, '$1=[hidden]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [hidden]')
    .replace(/[A-Za-z0-9+/=_-]{32,}/g, '[hidden]')
    .slice(0, MAX_MESSAGE);
}

/** A failure of the host in words meant for whoever asked, guests included: it names no path and no cause. Any other error is answered without its text. */
export class HostError extends Error {}

/** The host's record of what failed. A failing sink never reaches the caller, so logging cannot break what it observes. */
export class HostLog {
  lastError: HostLogLine | undefined;
  failedSaves = 0;
  private readonly thrown = new WeakSet<object>();
  private readonly hidden = new Set<string>();
  constructor(private readonly sink: HostLogSink = () => {}) {}

  /** Never writes `value`, such as the agent secret, wherever it appears in a message. */
  hide(value: string) { if (value) this.hidden.add(value); }

  /** Whether `error` was thrown after a line about it was written, so a catcher further up need not write another. */
  isLogged(error: unknown) { return typeof error === 'object' && error !== null && this.thrown.has(error); }

  /**
   * Records that `doing` failed with `error`. `save` marks a failed save of the board; `thrown` is the error raised in its place;
   * `opaque` is for errors from agent runtimes, which can quote card text: only the code is kept.
   */
  error(doing: string, error: unknown, { save = false, thrown, opaque = false }: { save?: boolean; thrown?: Error; opaque?: boolean } = {}) {
    if (thrown) this.thrown.add(thrown);
    const code = (error as { code?: unknown } | null)?.code;
    const line: HostLogLine = {
      time: new Date().toISOString(), level: 'error', doing: doing.slice(0, MAX_DOING),
      message: opaque ? 'The agent failed.' : describe(error, this.hidden), ...(typeof code === 'string' ? { code } : {}),
    };
    this.lastError = line;
    if (save) this.failedSaves++;
    try { this.sink(line); } catch { /* A log that cannot be written must not break the host. */ }
  }
}

/** Appends JSON lines to `.frames/logs/host.log`, moving it to `host.1.log` (replacing the older one) once it reaches `maxBytes`. */
export function fileSink(project: string, maxBytes = 1_000_000): HostLogSink {
  const folder = join(project, '.frames', 'logs');
  const file = join(folder, 'host.log');
  return line => {
    mkdirSync(folder, { recursive: true });
    const text = JSON.stringify(line) + '\n';
    const bytes = Buffer.byteLength(text);
    let size = 0;
    try { size = statSync(file).size; } catch { /* No log yet. */ }
    if (size > 0 && size + bytes > maxBytes) {
      try { renameSync(file, join(folder, 'host.1.log')); }
      catch { try { truncateSync(file); } catch { /* Keep appending; a log that grows beats none. */ } }
    }
    appendFileSync(file, text);
  };
}
