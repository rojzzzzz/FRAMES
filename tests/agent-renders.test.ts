import { afterEach, expect, it } from 'vitest';
import { mkdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeScenarioBoards, openScenarioBoard, projectFiles, scenarioAgent } from './guide-scenario';
import { cleanup, project } from './helpers';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>';
const elsewhere: string[] = [];
afterEach(async () => { await closeScenarioBoards(); for (const folder of elsewhere.splice(0)) await cleanup(folder); });

async function setup() {
  const board = await openScenarioBoard();
  const renders = join(board.folder, '.frames', 'renders');
  await mkdir(renders, { recursive: true });
  return { board, agent: scenarioAgent(board), renders };
}

it('puts a PNG from the renders folder on the board as an image card, by relative or absolute path', async () => {
  const { agent, renders } = await setup();
  await writeFile(join(renders, 'chart.png'), png);
  const relative = await agent.call('attach_asset', { basedOn: 0, path: '.frames/renders/chart.png' });
  expect(relative).toMatchObject({ status: 200, body: { mediaType: 'image/png' } });
  const absolute = await agent.call('attach_asset', { basedOn: relative.body.revision, path: join(renders, 'chart.png') });
  expect(absolute).toMatchObject({ status: 200, body: { mediaType: 'image/png' } });
});

it('accepts an SVG from the renders folder as an image card and for a Markdown document', async () => {
  const { agent, renders } = await setup();
  await writeFile(join(renders, 'flow.svg'), svg);
  const card = await agent.call('attach_asset', { basedOn: 0, path: '.frames/renders/flow.svg' });
  expect(card).toMatchObject({ status: 200, body: { mediaType: 'image/svg+xml' } });
  const doc = await agent.call('attach_asset', { basedOn: card.body.revision, name: 'notes.md', text: '# Notes' });
  const attached = await agent.call('attach_asset', { basedOn: doc.body.revision, objectId: doc.body.objectId, path: '.frames/renders/flow.svg', as: 'flow.svg' });
  expect(attached).toMatchObject({ status: 200, body: { reference: 'flow.svg', mediaType: 'image/svg+xml' } });
});

it('keeps everything else in .frames refused, with the board unchanged', async () => {
  const { board, agent, renders } = await setup();
  const other = await project('Elsewhere ');
  elsewhere.push(other);
  await writeFile(join(other, 'stolen.png'), png);
  await writeFile(join(renders, 'chart.png'), png);
  await writeFile(join(renders, 'notes.md'), '# not an image');
  await writeFile(join(renders, 'page.html'), '<p>x</p>');
  await mkdir(join(board.folder, '.frames', 'renders-extra'), { recursive: true });
  await writeFile(join(board.folder, '.frames', 'renders-extra', 'chart.png'), png);
  await symlink(other, join(renders, 'link'), 'junction');
  const paths = [
    '.frames/agent-secret',
    '.frames/board.json',
    join(board.folder, '.frames', 'agent-secret'),
    '.frames/renders/../agent-secret',
    '.frames/renders/../board.json',
    '.frames/renders-extra/chart.png',
    '.frames/renders/notes.md',
    '.frames/renders/page.html',
    '.frames/renders/link/stolen.png',
    '.frames/renders',
  ];
  for (const path of paths) {
    const result = await agent.call('attach_asset', { basedOn: 0, path });
    expect([403, 404, 415], path).toContain(result.status);
    expect(result.body.error.code, path).toMatch(/path_refused|file_not_found|unsupported_file/);
  }
  expect((await (await fetch(board.url + 'api/board')).json()).revision).toBe(0);
});

it('refuses a renders folder that is itself a link out of .frames', async () => {
  const board = await openScenarioBoard();
  const other = await project('Elsewhere ');
  elsewhere.push(other);
  await writeFile(join(other, 'stolen.png'), png);
  await rm(join(board.folder, '.frames', 'renders'), { recursive: true });
  await symlink(other, join(board.folder, '.frames', 'renders'), 'junction');
  const result = await scenarioAgent(board).call('attach_asset', { basedOn: 0, path: '.frames/renders/stolen.png' });
  expect(result).toMatchObject({ status: 403, body: { error: { code: 'path_refused' } } });
});

it('refuses a renders file that is not the image its name says', async () => {
  const { agent, renders } = await setup();
  await writeFile(join(renders, 'fake.png'), 'not a png');
  await writeFile(join(renders, 'fake.svg'), 'not an svg');
  for (const name of ['fake.png', 'fake.svg']) {
    expect(await agent.call('attach_asset', { basedOn: 0, path: '.frames/renders/' + name }), name).toMatchObject({ status: 415, body: { error: { code: 'unsupported_file' } } });
  }
});

it('adds SVG written as text as an image card without any file, but not other image types', async () => {
  const { board, agent } = await setup();
  const before = await projectFiles(board.folder);
  const card = await agent.call('attach_asset', { basedOn: 0, name: 'chart.svg', text: svg });
  expect(card).toMatchObject({ status: 200, body: { mediaType: 'image/svg+xml' } });
  expect(await agent.call('attach_asset', { basedOn: card.body.revision, name: 'chart.png', text: 'x' })).toMatchObject({ status: 415 });
  expect(await agent.call('attach_asset', { basedOn: card.body.revision, name: 'bad.svg', text: 'not an svg' })).toMatchObject({ status: 415 });
  expect(await projectFiles(board.folder)).toEqual(before);
});

it('tells an agent that an HTML document takes its SVG written inline', async () => {
  const { agent, renders } = await setup();
  await writeFile(join(renders, 'chart.svg'), svg);
  const page = await agent.call('attach_asset', { basedOn: 0, name: 'page.html', text: '<p>x</p>' });
  const result = await agent.call('attach_asset', { basedOn: page.body.revision, objectId: page.body.objectId, path: '.frames/renders/chart.svg', as: 'chart.svg' });
  expect(result).toMatchObject({ status: 415, body: { error: { code: 'unsupported_file', message: 'An HTML document shows PNG, JPEG, GIF or WebP images. Write an SVG straight into its source with edit_document.' } } });
});

it('has the renders folder ready on a fresh project, so a tool can save into it', async () => {
  const board = await openScenarioBoard();
  expect((await stat(join(board.folder, '.frames', 'renders'))).isDirectory()).toBe(true);
});

it('refuses a symbolic link in renders that points at .frames/agent-secret', async () => {
  const { board, agent, renders } = await setup();
  try { await symlink(join(board.folder, '.frames', 'agent-secret'), join(renders, 'secret.png'), 'file'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') return; throw error; }
  const result = await agent.call('attach_asset', { basedOn: 0, path: '.frames/renders/secret.png' });
  expect([403, 404, 415]).toContain(result.status);
  expect(result.body.error.code).toMatch(/path_refused|file_not_found|unsupported_file/);
});

it.skipIf(process.platform !== 'win32')('treats a path in another letter case as the same folder, still inside renders only', async () => {
  const { agent, renders } = await setup();
  await writeFile(join(renders, 'x.png'), png);
  expect(await agent.call('attach_asset', { basedOn: 0, path: '.FRAMES/Renders/x.png' })).toMatchObject({ status: 200 });
  const refused = await agent.call('attach_asset', { basedOn: 1, path: '.FRAMES/Agent-Secret' });
  expect([403, 404, 415]).toContain(refused.status);
});

it('refuses renders when .frames itself is a link out of the project', async () => {
  const board = await openScenarioBoard();
  const other = await project('Elsewhere ');
  elsewhere.push(other);
  await mkdir(join(other, 'renders'), { recursive: true });
  await writeFile(join(other, 'renders', 'stolen.png'), png);
  await rename(join(board.folder, '.frames'), join(other, 'moved'));
  await symlink(other, join(board.folder, '.frames'), 'junction');
  const result = await scenarioAgent(board).call('attach_asset', { basedOn: 0, path: '.frames/renders/stolen.png' });
  expect(result).toMatchObject({ status: 403, body: { error: { code: 'path_refused' } } });
});

it('accepts an SVG that starts with an XML declaration, a doctype or a comment, and refuses one that only mentions <svg later', async () => {
  const { agent } = await setup();
  const framed = '<?xml version="1.0"?>\n<!-- chart -->\n<!DOCTYPE svg>\n' + svg;
  expect(await agent.call('attach_asset', { basedOn: 0, name: 'a.svg', text: framed })).toMatchObject({ status: 200 });
  expect(await agent.call('attach_asset', { basedOn: 1, name: 'b.svg', text: '<html><body><svg></svg></body></html>' })).toMatchObject({ status: 415 });
});
