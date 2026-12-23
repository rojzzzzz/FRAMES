import { test, expect, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fresh, type Snapshot } from '../../src/collaboration';
import { parseBoard } from '../../src/document';

test.use({ baseURL: 'http://127.0.0.1:5184' });
test.setTimeout(60000);
const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function download(page: Page): Promise<Snapshot> {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  return JSON.parse(await readFile((await (await pending).path())!, 'utf8'));
}
async function reset(page: Page) {
  const response = await page.request.get('/api/state'), room = await response.json();
  const fixture = parseBoard(await readFile('public/fixtures/board.json', 'utf8'));
  const opened = await page.request.post('/api/open', { data: {
    generation: room.generation, expectedRevision: room.state.revision, id: crypto.randomUUID(),
    actor: { id: 'test-setup', name: 'Test setup', kind: 'human' }, snapshot: fresh(fixture)
  } });
  expect(opened.status()).toBe(200);
}
async function reopen(page: Page, snapshot: Snapshot) {
  await page.getByLabel('Open shared board', { exact: true }).setInputFiles({
    name: 'shared.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snapshot))
  });
}
async function commitText(page: Page, id: string, value: string) {
  const text = node(page, id).getByRole('textbox'); await text.fill(value); await text.press('Tab');
}
test('two browsers converge through agent work, stale delivery, selective undo and reopen', async ({ page: alice, browser }) => {
  await reset(alice);
  const bobContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const bob = await bobContext.newPage();
  const errors: string[] = [];
  for (const page of [alice, bob]) page.on('pageerror', e => errors.push(e.message));
  try {
    await alice.goto('/?shared&actor=Alice'); await bob.goto('http://127.0.0.1:5184/?shared&actor=Bob');
    await expect(alice.getByRole('status')).toContainText('Bob');
    await expect(bob.getByRole('status')).toContainText('Alice');
    await alice.getByRole('button', { name: 'Run agent', exact: true }).click();
    for (const page of [alice, bob]) {
      await expect(node(page, 'note-question').getByRole('textbox')).toHaveValue('Agent: preserve structured objects.');
      await expect(page.getByText('Running', { exact: true })).toBeVisible();
    }
    const running = await download(alice), task = running.tasks[0];
    await expect(node(bob, task.id + '-result')).toBeAttached();
    // Humans continue editing while the delayed phase is still pending.
    const humanNote = 'Human note retained · 日本語';
    await commitText(bob, 'note-question', humanNote);
    await expect(node(alice, 'note-question').getByRole('textbox')).toHaveValue(humanNote);
    await node(alice, 'document-findings').getByRole('button', { name: 'Edit', exact: true }).click();
    await alice.getByRole('textbox', { name: 'Markdown source' }).fill('# Human document\n\nUnrelated work survives.\n');
    await node(alice, 'document-findings').getByRole('button', { name: 'Read', exact: true }).click();
    await expect(bob.getByRole('heading', { name: 'Human document' })).toBeVisible();
    // A different field on an agent-touched object also belongs to the human.
    const header = node(bob, 'shape-answer').locator('.object-header');
    const box = (await header.boundingBox())!;
    await bob.mouse.move(box.x + 50, box.y + 20); await bob.mouse.down();
    await bob.mouse.move(box.x + 70, box.y + 40, { steps: 10 }); await bob.mouse.up();
    await expect.poll(async () => (await (await bob.request.get('/api/state')).json()).state.board.nodes[2].position).not.toEqual(running.board.nodes[2].position);
    const humanPosition = (await download(bob)).board.nodes[2].position;
    await alice.getByRole('button', { name: 'Apply delayed changes', exact: true }).click();
    for (const page of [alice, bob]) {
      await expect(node(page, 'note-question').getByRole('textbox')).toHaveValue(humanNote);
      await expect(node(page, 'shape-answer').locator('.object-header')).toContainText('Verified approach');
      await expect(page.locator('.conflicts li')).toHaveCount(1);
      await expect(page.locator('.conflicts')).toContainText('Delayed agent: replace the earlier note.');
    }
    const saved = await download(alice);
    await mkdir('evidence/collaboration', { recursive: true });
    await writeFile('evidence/collaboration/before-undo.json', JSON.stringify(saved, null, 2) + '\n');
    // Reopen the attributed history before undoing, including all revision guards.
    const beforeOpenGeneration = (await (await alice.request.get('/api/state')).json()).generation;
    await reopen(alice, saved);
    await expect.poll(async () => (await (await alice.request.get('/api/state')).json()).generation).not.toBe(beforeOpenGeneration);
    await alice.getByRole('button', { name: 'Undo task', exact: true }).click();
    for (const page of [alice, bob]) {
      await expect(page.getByText('Partially undone', { exact: true })).toBeVisible();
      await expect(node(page, 'note-question').getByRole('textbox')).toHaveValue(humanNote);
      await expect(page.getByRole('heading', { name: 'Human document' })).toBeVisible();
      await expect(node(page, 'shape-answer').getByRole('textbox')).toHaveValue(running.baseBoard.nodes[2].data.text as string);
      await expect(node(page, 'shape-answer').locator('.object-header')).toContainText('Approach');
      await expect(node(page, task.id + '-result')).toHaveCount(0);
      await expect(page.locator('.conflicts li')).toHaveCount(2);
    }
    const after = await download(alice);
    expect(await download(bob)).toEqual(after);
    expect(after.board.nodes[2].position).toEqual(humanPosition);
    expect(after.board.extensions).toEqual(running.baseBoard.extensions);
    expect(after.board.assets).toEqual(running.baseBoard.assets);
    expect(after.history.some(e => e.actor.name === 'Alice' && e.kind === 'edit')).toBe(true);
    expect(after.history.some(e => e.actor.name === 'Bob' && e.kind === 'edit')).toBe(true);
    expect(after.history.some(e => e.actor.kind === 'agent' && e.taskId === task.id)).toBe(true);
    expect(after.history.at(-1)).toMatchObject({ kind: 'undo', actor: { name: 'Alice' }, taskId: task.id });
    await writeFile('evidence/collaboration/after-undo.json', JSON.stringify(after, null, 2) + '\n');
    const secondGeneration = (await (await alice.request.get('/api/state')).json()).generation;
    await reopen(alice, after);
    await expect.poll(async () => (await (await alice.request.get('/api/state')).json()).generation).not.toBe(secondGeneration);
    await bob.reload();
    await expect(bob.getByText('Partially undone', { exact: true })).toBeVisible();
    expect(await download(bob)).toEqual(after);
    for (const [name, page] of [['alice', alice], ['bob', bob]] as const) {
      await page.getByRole('button', { name: 'Fit', exact: true }).click();
      await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
    }
    expect(errors).toEqual([]);
    await writeFile('evidence/collaboration/browser-result.json', JSON.stringify({
      verifiedAt: new Date().toISOString(), browser: browser.version(), platform: process.platform,
      browserContexts: 2, converged: true, saveReopenPreservedHistory: true,
      retainedHumanNote: humanNote, retainedHumanPosition: humanPosition,
      taskStatus: after.tasks[0].status, unresolvedChanges: 2, pageErrors: errors
    }, null, 2) + '\n');
  } finally { await bobContext.close(); }
});

test('concurrent human drafts reject the stale field instead of overwriting its winner', async ({ page: alice, browser }) => {
  await reset(alice);
  const bobContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const bob = await bobContext.newPage();
  try {
    await alice.goto('/?shared&actor=Alice'); await bob.goto('http://127.0.0.1:5184/?shared&actor=Bob');
    await expect(bob.getByRole('status')).toContainText('Alice');
    await node(alice, 'note-question').getByRole('textbox').fill('Alice committed first');
    await node(bob, 'note-question').getByRole('textbox').fill('Bob prepared concurrently');
    await node(alice, 'note-question').getByRole('textbox').press('Tab');
    await expect.poll(async () => (await (await alice.request.get('/api/state')).json()).state.board.nodes[1].data.text).toBe('Alice committed first');
    await expect(node(bob, 'note-question').getByRole('textbox')).toHaveValue('Bob prepared concurrently');
    await node(bob, 'note-question').getByRole('textbox').press('Tab');
    for (const page of [alice, bob]) {
      await expect(node(page, 'note-question').getByRole('textbox')).toHaveValue('Alice committed first');
      await expect(page.locator('.conflicts')).toContainText('Bob prepared concurrently');
    }
    expect(await download(alice)).toEqual(await download(bob));
  } finally { await bobContext.close(); }
});
