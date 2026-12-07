import { afterEach, expect, it } from 'vitest';
import { closeScenarioBoards, documentText, largeHtmlApp, openScenarioBoard, projectFiles, scenarioAgent } from './guide-scenario';

afterEach(closeScenarioBoards);

/**
 * Scenario for the large-documents guide: "Leave more space under the logo" on a ~270 KB HTML app.
 * The agent follows the guide's loop with the real tools: search, read the lines around the match, edit with exact text.
 */
async function setup() {
  const board = await openScenarioBoard();
  const agent = scenarioAgent(board);
  const source = largeHtmlApp();
  const attached = await agent.call('attach_asset', { basedOn: 0, name: 'app.html', text: source });
  const id = attached.body.objectId as string;
  agent.charsRead = 0;
  agent.calls.length = 0;
  return { board, agent, source, id, revision: attached.body.revision as number };
}

it('changes one line of a 270 KB HTML app after reading under 5% of it and leaves the project files alone', async () => {
  const { board, agent, source, id, revision } = await setup();
  expect(source.length).toBeGreaterThan(260_000);
  expect(source.length).toBeLessThan(290_000);
  const filesBefore = await projectFiles(board.folder);

  const found = await agent.call('search_document', { id, query: '.logo {' });
  expect(found.body.count).toBe(1);
  const line: number = found.body.matches[0].line;

  const part = await agent.call('read_document', { id, startLine: Math.max(1, line - 3), endLine: line + 3 });
  const old = (part.body.source as string).split('\n').find(text => text.includes('.logo {'))!;
  const edited = await agent.call('edit_document', { id, basedOn: revision, edits: [{ old, new: '.logo { height: 40px; margin-bottom: 24px; }' }] });
  expect(edited.status).toBe(200);

  expect(await documentText(board, id)).toBe(source.replace('.logo { height: 40px; }', '.logo { height: 40px; margin-bottom: 24px; }'));
  expect(agent.charsRead).toBeLessThan(source.length * 0.05);
  expect(agent.calls.map(call => call.tool)).toEqual(['search_document', 'read_document', 'edit_document']);
  expect(await projectFiles(board.folder)).toEqual(filesBefore);
  console.info(`large-documents scenario: read ${agent.charsRead} of ${source.length} characters (${(agent.charsRead / source.length * 100).toFixed(2)}%) in ${agent.calls.length} calls`);
});

it('recovers from an ambiguous edit by reading around the first listed line, then chains the next edit from the returned revision', async () => {
  const { board, agent, source, id, revision } = await setup();
  const tooShort = await agent.call('edit_document', { id, basedOn: revision, edits: [{ old: 'height: 40px;', new: 'height: 44px;' }] });
  expect(tooShort).toMatchObject({ status: 422, body: { error: { code: 'edit_failed', details: { edit: 0, found: expect.any(Number), lines: expect.any(Array) } } } });
  expect(tooShort.body.error.details.found).toBeGreaterThan(1);
  const part = await agent.call('read_document', { id, startLine: tooShort.body.error.details.lines[0], endLine: tooShort.body.error.details.lines[0] });
  expect(part.body.source).toContain('.logo {');

  const first = await agent.call('edit_document', { id, basedOn: revision, edits: [{ old: '.logo { height: 40px;', new: '.logo { height: 44px;' }] });
  expect(first.status).toBe(200);
  const second = await agent.call('edit_document', { id, basedOn: first.body.revision, edits: [{ old: '<h2>Panel 7</h2>', new: '<h2>Panel Seven</h2>' }] });
  expect(second.status).toBe(200);
  expect(await documentText(board, id)).toBe(source.replace('.logo { height: 40px;', '.logo { height: 44px;').replace('<h2>Panel 7</h2>', '<h2>Panel Seven</h2>'));
});

it('answers a stale edit with 409 and succeeds after the agent retries from the current revision', async () => {
  const { board, agent, id, revision } = await setup();
  const person = scenarioAgent(board, 'Codex');
  expect((await person.call('edit_document', { id, basedOn: revision, edits: [{ old: '<h2>Panel 3</h2>', new: '<h2>Third</h2>' }] })).status).toBe(200);
  const stale = await agent.call('edit_document', { id, basedOn: revision, edits: [{ old: '<h2>Panel 4</h2>', new: '<h2>Fourth</h2>' }] });
  expect(stale).toMatchObject({ status: 409, body: { error: { code: 'stale' } } });
  const info = await agent.call('board_info', {});
  const retry = await agent.call('edit_document', { id, basedOn: info.body.revision, edits: [{ old: '<h2>Panel 4</h2>', new: '<h2>Fourth</h2>' }] });
  expect(retry.status).toBe(200);
  const text = await documentText(board, id);
  expect(text).toContain('<h2>Third</h2>');
  expect(text).toContain('<h2>Fourth</h2>');
});

it('reports a range past the end as invalid_arguments with the document size', async () => {
  const { agent, id, source } = await setup();
  const past = await agent.call('read_document', { id, startLine: 9000 });
  expect(past).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments', details: { totalChars: source.length, totalLines: expect.any(Number) } } } });
});

it('outlines the same document in a few kilobytes, so the map stays far smaller than the document', async () => {
  const { agent, id, source } = await setup();
  const outline = await agent.call('read_document', { id, outline: true });
  expect(outline.status).toBe(200);
  expect(agent.charsRead).toBeLessThan(source.length * 0.05);
});
