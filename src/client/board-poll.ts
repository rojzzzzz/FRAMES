import type { Board } from '../domain/board';
import { historyMark } from '../domain/board-update';
import { readBoardAnswer } from './board-answers';
import type { Editor } from './editor';

/** How long the host may stay silent, before an answer or halfway through one, before it counts as gone. */
const SILENCE_MS = 3000;
/** How long the host may hold a poll that has heard all the news before it answers that there is none. */
const HOLD_MS = 5000;

/** The board's revision on the host: the last part of `X-Frames-Shared`. */
const revisionIn = (headers: Headers) => Number(headers.get('X-Frames-Shared')?.split('.').at(-1));

/**
 * One question to the host per call: whether it has a newer board, with the news its headers carry. It resolves when the
 * host answers: at once when there is news this board has not heard, otherwise as soon as there is, or after `HOLD_MS`.
 * It resolves to whether the next poll can be asked at once: the host holds polls that way and the editor can take a board.
 * A newer board may take as long as it needs to arrive, and later calls only listen to the headers meanwhile.
 * They also do that while the editor cannot take a board, such as during a drag, so no board is downloaded to be thrown away.
 */
export function boardPoll(editor: Editor, { signal, heard, settle, silence = SILENCE_MS, request = fetch }: {
  signal: AbortSignal;
  /** Every answer's headers, as soon as they arrive. `answered` is false for a refusal, which carries no news of agents or members. */
  heard: (headers: Headers, answered: boolean) => void;
  /** Whether the host can be reached, each time that is known. */
  settle: (reachable: boolean) => void;
  silence?: number;
  request?: typeof fetch;
}): (() => Promise<boolean>) & { afterArrival: () => Promise<boolean> } {
  /** The newest revision the host has named, and a board that arrived but that the editor has not taken. */
  let named = 0, kept: Board | undefined, arriving = false, arrival: Promise<unknown> = Promise.resolve();
  /** The `X-Frames-News` of the last answer: what this board has heard. */
  let news: string | undefined;
  const report = (reachable: boolean) => { if (!signal.aborted) settle(reachable); };

  /** Hands the editor a board, keeping it to offer again while the editor cannot take it. */
  function offer(board: Board): boolean {
    const known = editor.receive(board);
    kept = known && board.revision > editor.getSnapshot().board.revision ? board : undefined;
    return known;
  }

  /** Asks the host for `path`, giving up after a silence before the answer, after its headers or anywhere in its body. */
  async function ask(path: string, held = false): Promise<Response> {
    const quiet = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => { clearTimeout(timer); }, alive = (wait = silence) => { done(); timer = setTimeout(() => { quiet.abort(); }, wait); };
    // A poll the host may hold is quiet for as long as it holds it.
    alive(held ? silence + HOLD_MS : silence);
    try {
      const response = await request(path, { signal: AbortSignal.any([signal, quiet.signal]) });
      if (response.status !== 200 || !response.body) { done(); return response; }
      alive();
      const body = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({ transform(piece, out) { alive(); out.enqueue(piece); }, flush: done }));
      return new Response(body, response);
    } catch (error) { done(); throw error; }
  }

  /** Whether the next poll may be asked at once: the host holds polls, and the editor can take the board that poll would read. */
  const again = () => news !== undefined && !arriving && !kept && editor.takesBoards();

  return Object.assign(async () => {
    const listening = arriving;
    try {
      if (kept) offer(kept);
      const held = editor.confirmed;
      // A board is only read in answer to the editor's own revision. Otherwise ask about the newest one, whose answer has no body.
      const reading = !listening && !kept && editor.takesBoards(), after = reading ? held.revision : Math.max(named, held.revision);
      // After a disconnect a board on its way comes first: reporting the host back now would save the draft on top of the old one.
      const coming = () => listening || (!kept && editor.takesBoards() && named > editor.confirmed.revision);
      const answer = (reachable: boolean) => { if (!reachable || editor.getSnapshot().connected || !coming()) report(reachable); };
      // Only a poll that reads the board may be held: while the editor cannot take one, a board kept for later must not wait behind it.
      const asked = reading ? news : undefined;
      const response = await ask(`/api/board?${new URLSearchParams({ board: held.id, after: String(after), history: historyMark(held), ...asked === undefined ? {} : { news: asked } })}`, asked !== undefined);
      heard(response.headers, response.status === 200 || response.status === 204);
      news = response.headers.get('X-Frames-News') ?? undefined;
      if (response.status === 204) named = after;
      if (response.status !== 200) { answer(response.status === 204); return again(); }
      named = revisionIn(response.headers);
      if (!reading || !editor.takesBoards()) {
        kept = undefined;
        void response.body?.cancel().catch(() => { /* It had already ended. */ });
        // The host sends a board that is not newer than the one it was asked about only when this address now serves another one.
        answer(named > after);
        return again();
      }
      arriving = true;
      arrival = readBoardAnswer(response, held, signal, path => ask(path)).then(offer).catch(() => false).then(reachable => { arriving = false; report(reachable); });
      return again();
    } catch {
      // While a board is arriving, its own silence says whether the host is gone: this question may only be waiting behind it.
      if (!listening) report(false);
      // Whatever it heard before, the host is asked again only after a pause.
      news = undefined;
      return false;
    }
  }, {
    /** Once no board is arriving, whether the next poll may be asked at once; false at once when none was. */
    afterArrival: async () => { if (!arriving) return false; await arrival; return again(); },
  });
}
