import { objectName, type Board } from '../domain/board.ts';
import { isRecord } from '../domain/validation.ts';

/** Describe board work from its tool and board names, never native commands or file paths. */
export function boardActivity(board: Board, call: unknown): string {
  if (!isRecord(call)) return 'Working…';
  const args = isRecord(call['arguments']) ? call['arguments'] : {};
  const ids = args['ids'];
  const id = typeof args['id'] === 'string' ? args['id'] : Array.isArray(ids) && ids.length === 1 ? ids[0] : undefined;
  const object = board.objects.find(item => item.id === id);
  const title = object ? [...objectName(board, object).replace(/\s+/g, ' ').trim()].slice(0, 80).join('') : 'the board';
  switch (call['tool']) {
    case 'board_info': case 'board_outline': case 'read_objects': case 'read_document':
      return `Reading ${title}…`;
    case 'search_board': case 'search_document': return `Searching ${title}…`;
    case 'view_object':
      return board.discussions.some(d => d.messages.some(message => message.id === id && message.area)) ? 'Looking at the circled area…' : `Looking at ${title}…`;
    case 'read_guide': return 'Reading a guide…';
    case 'start_debate': return 'Starting a debate…';
    case 'create_diagram': return 'Drawing a diagram…';
    case 'edit_document': return `Editing ${title}…`;
    case 'attach_asset': return 'Adding a file…';
    case 'add_objects': case 'update_objects': case 'apply_changes': return 'Updating the board…';
    default: return 'Working…';
  }
}
