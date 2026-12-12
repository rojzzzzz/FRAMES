import {
  applyRequest, createBoard, type Board, type Command, type NewConnection, type NewObject,
} from '../src/domain/board';
import { object } from './helpers';

export const time = '2026-01-01T00:00:00.000Z';
export const later = '2026-01-01T01:00:00.000Z';

export function room(): Board {
  const board = createBoard('Room', { id: 'host', kind: 'human', name: 'Host' }, time, 'room');
  board.participants['guest'] = { id: 'guest', kind: 'human', name: 'Ana', icon: 'faces/wink' };
  board.participants['bot'] = { id: 'bot', kind: 'agent', name: 'Bot' };
  return board;
}

export function save(board: Board, commands: Command[], actorId = 'host'): Board {
  return applyRequest(board, { id: `save-${board.revision + 1}`, commands }, actorId, board.revision ? later : time);
}

export function create(item: NewObject): Command {
  return { type: 'create', object: item };
}

export function link(id = 'ab', source = 'a', target = 'b'): NewConnection {
  return { id, ends: { source: { objectId: source, handle: 'right' }, target: { objectId: target, handle: 'left' } },
    label: id, style: { stroke: '#00bbFF', arrow: 'end' } };
}

/** Two links and three objects created together, all with revision and incarnation 1. */
export function diagram(): Board {
  return save(room(), [
    create(object('a', 'section')), create(object('b')), create(object('c', 'shape')),
    { type: 'connect', connection: link() }, { type: 'connect', connection: link('bc', 'b', 'c') },
  ]);
}
