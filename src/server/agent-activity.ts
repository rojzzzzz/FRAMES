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

/** The one object among `ids`, or null when there is none or there are several. */
const only = (ids: readonly unknown[]): string | null => {
  const found = [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
  return found.length === 1 ? found[0]! : null;
};
const records = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : [];

/**
 * The one board object a tool call is on, for the agent's badge: null when the step is on no one object, and
 * undefined when the call adds something whose ID only its reply will tell (`addedObject`).
 */
export function stepObject(board: Board, call: unknown): string | null | undefined {
  if (!isRecord(call)) return null;
  const args = isRecord(call['arguments']) ? call['arguments'] : {};
  const onBoard = (ids: readonly unknown[]) => only(ids.filter(id => board.objects.some(item => item.id === id)));
  switch (call['tool']) {
    case 'read_objects': return Array.isArray(args['ids']) && new Set(args['ids']).size === 1 ? onBoard(args['ids']) : null;
    case 'read_document': case 'search_document': case 'edit_document': case 'view_object': return onBoard([args['id']]);
    case 'update_objects': return onBoard([...records(args['objects']).map(item => item['id']), ...Array.isArray(args['remove']) ? args['remove'] : []]);
    // A new object's command holds its ID, so it is known before the board has it.
    case 'apply_changes': return only(records(args['commands']).map(command => command['objectId'] ?? (isRecord(command['object']) ? command['object']['id'] : undefined)));
    case 'attach_asset': return args['objectId'] === undefined ? undefined : onBoard([args['objectId']]);
    // Its reply lists only the objects given a `ref`, so whether it adds exactly one is read from the call.
    case 'add_objects': return records(args['objects']).length + records(args['arrows']).length === 1 ? undefined : null;
    default: return null;
  }
}

/** The one object a call added, from its reply; null when it added none or several. */
export function addedObject(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const { created, arrows, objectId } = body;
  return only([...isRecord(created) || Array.isArray(created) ? Object.values(created) : [], ...Array.isArray(arrows) ? arrows : [], objectId]);
}
