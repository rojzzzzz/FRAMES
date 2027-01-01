import type { Board } from '../domain/board';
import { historyMark } from '../domain/board-update';
import { readBoardAnswer } from './board-answers';
import type { Editor } from './editor';

/** How long the host may stay silent, before an answer or halfway through one, before it counts as gone. */
const SILENCE_MS = 3000;

/** The board's revision on the host: the last part of `X-Frames-Shared`. */
const revisionIn = (headers: Headers) => Number(headers.get('X-Frames-Shared')?.split('.').at(-1));

/**
 * One question to the host per call: whether it has a newer board, with the news its headers carry. It resolves when the
 * host answers. A newer board may take as long as it needs to arrive, and later calls only listen to the headers meanwhile.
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
}): () => Promise<void> {
  /** The newest revision the host has named, and a board that arrived but that the editor has not taken. */
  let named = 0, kept: Board | undefined, arriving = false;
  const report = (reachable: boolean) => { if (!signal.aborted) settle(reachable); };

  /** Hands the editor a board, keeping it to offer again while the editor cannot take it. */
  function offer(board: Board): boolean {
    const known = editor.receive(board);
    kept = known && board.revision > editor.getSnapshot().board.revision ? board : undefined;
    return known;
  }

  /** Asks the host for `path`, giving up after a silence before the answer, after its headers or anywhere in its body. */
  async function ask(path: string): Promise<Response> {
    const quiet = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => { clearTimeout(timer); }, alive = () => { done(); timer = setTimeout(() => { quiet.abort(); }, silence); };
    alive();
    try {
      const response = await request(path, { signal: AbortSignal.any([signal, quiet.signal]) });
      if (response.status !== 200 || !response.body) { done(); return response; }
      alive();
      const body = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({ transform(piece, out) { alive(); out.enqueue(piece); }, flush: done }));
      return new Response(body, response);
    } catch (error) { done(); throw error; }
  }

  return async () => {
    const listening = arriving;
    try {
      if (kept) offer(kept);
      const held = editor.confirmed;
      // A board is only read in answer to the editor's own revision. Otherwise ask about the newest one, whose answer has no body.
      const reading = !listening && !kept && editor.takesBoards(), after = reading ? held.revision : Math.max(named, held.revision);
      // After a disconnect a board on its way comes first: reporting the host back now would save the draft on top of the old one.
      const coming = () => listening || (!kept && editor.takesBoards() && named > editor.confirmed.revision);
      const answer = (reachable: boolean) => { if (!reachable || editor.getSnapshot().connected || !coming()) report(reachable); };
      const response = await ask(`/api/board?${new URLSearchParams({ board: held.id, after: String(after), history: historyMark(held) })}`);
      heard(response.headers, response.status === 200 || response.status === 204);
      if (response.status === 204) named = after;
      if (response.status !== 200) { answer(response.status === 204); return; }
      named = revisionIn(response.headers);
      if (!reading || !editor.takesBoards()) {
        kept = undefined;
        void response.body?.cancel().catch(() => { /* It had already ended. */ });
        // The host sends a board that is not newer than the one it was asked about only when this address now serves another one.
        answer(named > after);
        return;
      }
      arriving = true;
      void readBoardAnswer(response, held, signal, ask).then(offer).catch(() => false).then(reachable => { arriving = false; report(reachable); });
    } catch {
      // While a board is arriving, its own silence says whether the host is gone: this question may only be waiting behind it.
      if (!listening) report(false);
    }
  };
}
