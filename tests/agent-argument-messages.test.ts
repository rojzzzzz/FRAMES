import { afterAll, expect, it } from 'vitest';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

const folder = await project('Argument messages ');
const store = await ProjectStore.open(folder);
afterAll(() => cleanup(folder));
let request = 0;
const call = (tool: string, args: unknown) => callAgentTool(store, 'Planner', { requestId: `argument-${++request}`, tool, arguments: args });

it.each([
  ['add_objects', { basedOn: 0 }, 'arguments/objects: send this required field'],
  ['add_objects', { basedOn: 0, objects: 'text' }, 'arguments/objects: send an array'],
  ['add_objects', { basedOn: 0, objects: [{ type: 'bogus', x: 0, y: 0 }] }, 'arguments/objects/0/type: use one of note, text, shape, sticker, section, group, link'],
  ['create_diagram', { basedOn: 0, nodes: [] }, 'arguments/nodes: send at least 1 item'],
  ['add_objects', { basedOn: 0, objects: [], stray: true }, 'arguments/stray: remove this unknown argument'],
  ['add_objects', { basedOn: 0, objects: [], arrows: [{ from: { x: 1, y: 2 }, to: { x: 3 } }] }, 'arguments/arrows/0/to/y: send this required field'],
  ['update_objects', { basedOn: 0, objects: [{ id: 'x', style: { textSize: 1 } }] }, 'arguments/objects/0/style/textSize: send an integer from 8 to 96'],
  ['add_objects', { basedOn: 0, objects: [{ type: 'text', x: 0, y: 0, rotation: 360 }] }, 'arguments/objects/0/rotation: send a number from 0 to less than 360'],
  ['add_objects', { basedOn: 0, objects: [{ type: 'text', x: 0, y: 0, style: { color: 'navy' } }] }, 'arguments/objects/0/style/color: send #RRGGBB or transparent'],
  ['read_objects', {}, 'arguments/ids: Send 1 to 50 object or connector IDs.'],
  ['board_outline', { bogus: 1 }, 'arguments/bogus: This tool does not accept that argument.'],
] as const)('names the invalid argument for %s', async (tool, args, message) => {
  expect((await call(tool, args)).body).toMatchObject({ error: { code: 'invalid_arguments', message } });
});
