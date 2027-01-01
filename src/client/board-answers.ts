import { parseBoard, type Board } from '../domain/board';
import { joinUpdate } from '../domain/board-update';

/** The board in the host's answer to someone who holds `held`. Reads the whole board, through `ask`, when the changes sent do not continue the ones held. */
export async function readBoardAnswer(answer: Response, held: Board, signal: AbortSignal, ask: (path: string) => Promise<Response> = path => fetch(path, { signal })): Promise<Board> {
  const joined = joinUpdate(await answer.text(), held);
  if (joined) return joined;
  const response = await ask('/api/board');
  if (!response.ok) throw new Error('The host could not send the board.');
  const board = parseBoard(await response.text());
  if (board.id !== held.id) throw new Error('This address now serves a different board.');
  return board;
}
