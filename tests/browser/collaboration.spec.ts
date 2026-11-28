import { expect, test, type Page } from '@playwright/test';
import type { Board, ChangeRequest } from '../../src/domain/board';
import { cleanup, project, startHost } from '../helpers';

const status = (page: Page) => page.getByRole('status');
const note = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const text = (page: Page, id: string) => note(page, id).getByRole('textbox', { name: 'Note text' });
async function write(page: Page, id: string, value: string) { await note(page, id).dblclick(); await text(page, id).fill(value); }
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();

async function addNote(page: Page, value: string, x: number) {
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const selected = page.locator('.react-flow__node.selected');
  await selected.getByRole('textbox', { name: 'Note text' }).fill(value);
  await page.getByRole('spinbutton', { name: 'X', exact: true }).fill(String(x));
  return (await selected.getAttribute('data-id'))!;
}

async function readBoard(page: Page, url: string): Promise<Board> {
  const response = await page.request.get(url + 'api/board');
  expect(response.ok()).toBe(true);
  return response.json();
}

test('two browsers edit immediately and converge with distinct attribution that survives restart', async ({ page: first, browser }) => {
  const folder = await project('Collaboration ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  try {
    await Promise.all([first.goto(host.url), second.goto(host.url)]);
    await Promise.all([expect(status(first)).toHaveText('Saved'), expect(status(second)).toHaveText('Saved')]);
    const [firstId, secondId] = await Promise.all([addNote(first, 'First browser', 130), addNote(second, 'Second browser', 470)]);
    await Promise.all([expect(status(first)).toHaveText('Saved'), expect(status(second)).toHaveText('Saved')]);
    await expect(text(second, firstId)).toHaveValue('First browser');
    await expect(text(first, secondId)).toHaveValue('Second browser');
    const created = await readBoard(first, host.url);
    const firstNote = created.objects.find(object => object.id === firstId)!;
    const secondNote = created.objects.find(object => object.id === secondId)!;
    const firstActor = created.participants[firstNote.provenance.createdBy];
    const secondActor = created.participants[secondNote.provenance.createdBy];
    expect(firstActor.name).not.toBe(secondActor.name);

    await host.stop();
    host = await startHost(folder);
    await Promise.all([first.goto(host.url), second.goto(host.url)]);
    expect(await readBoard(first, host.url)).toEqual(created);
    await write(second, firstId, 'Edited after restart');
    await save(second);
    await expect(text(first, firstId)).toHaveValue('Edited after restart');
    await note(first, firstId).click();
    await expect(first.getByRole('complementary', { name: 'Object properties' })).toContainText(firstActor.name);
    await expect(first.getByRole('complementary', { name: 'Object properties' })).toContainText(secondActor.name);
    const edited = await readBoard(first, host.url);
    const updated = edited.objects.find(object => object.id === firstId)!;
    expect(updated.provenance).toMatchObject({
      createdBy: firstActor.id, createdAt: firstNote.provenance.createdAt, updatedBy: secondActor.id,
    });
    expect(updated.provenance.updatedAt).toBe(edited.history.at(-1)!.timestamp);
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('a disconnected browser retries a lost acknowledgement once and converges with remote edits', async ({ page: first, browser, request }) => {
  const folder = await project('Collaboration reconnect ');
  const host = await startHost(folder);
  const second = await browser.newPage();
  let disconnected = false;
  const attempts: string[] = [];
  try {
    await first.goto(host.url);
    const id = await addNote(first, 'Before interruption', 130);
    await expect(status(first)).toHaveText('Saved');
    await second.goto(host.url);
    await expect(text(second, id)).toHaveValue('Before interruption');

    await first.route(/\/api\/board\?/, route => disconnected ? route.abort() : route.continue());
    await first.route('**/api/commands', async route => {
      attempts.push((route.request().postDataJSON() as ChangeRequest).id);
      if (attempts.length === 1) {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(200);
        disconnected = true;
      }
      if (disconnected) await route.abort();
      else await route.continue();
    });
    await write(first, id, 'Committed before the reply was lost');
    await save(first);
    await expect(status(first)).toHaveText('Disconnected');
    await expect(text(second, id)).toHaveValue('Committed before the reply was lost');
    await write(first, id, 'Draft during interruption');

    const current = (await readBoard(second, host.url)).objects.find(object => object.id === id)!;
    const remote = await request.post(host.url + 'api/commands', { data: {
      id: 'synthetic-move', commands: [{
        type: 'set', objectId: id, field: 'geometry', value: { x: 330 },
        expected: current.versions.geometry, incarnation: current.incarnation,
      }],
    } satisfies ChangeRequest });
    expect(remote.status()).toBe(200);
    await note(second, id).click();
    await expect(second.getByRole('spinbutton', { name: 'X', exact: true })).toHaveValue('330');
    const secondId = await addNote(second, 'Another collaborator kept working', 650);
    await expect(status(second)).toHaveText('Saved');

    disconnected = false;
    await expect(status(first)).toHaveText('Saved');
    await expect(text(second, id)).toHaveValue('Draft during interruption');
    await expect(text(first, secondId)).toHaveValue('Another collaborator kept working');
    await note(first, id).click();
    await expect(first.getByRole('spinbutton', { name: 'X', exact: true })).toHaveValue('330');
    const board = await readBoard(first, host.url);
    expect(attempts).toHaveLength(3);
    expect(attempts[1]).toBe(attempts[0]);
    expect(board.history.filter(entry => entry.id === attempts[0])).toHaveLength(1);
    expect(board.history).toHaveLength(5);
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('a newer remote edit survives a local draft made while another field is saving', async ({ page: first, browser }) => {
  const folder = await project('Collaboration conflict ');
  const host = await startHost(folder);
  const second = await browser.newPage();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await first.goto(host.url);
    const id = await addNote(first, 'Shared baseline', 130);
    await expect(status(first)).toHaveText('Saved');
    await second.goto(host.url);
    await expect(text(second, id)).toHaveValue('Shared baseline');

    await first.route('**/api/commands', async route => { await held; await route.continue(); });
    await first.getByRole('spinbutton', { name: 'Width', exact: true }).fill('280');
    await save(first);
    await expect(status(first)).toHaveText('Saving…');
    await write(first, id, 'Local text draft');
    await write(second, id, 'Newer remote text');
    await save(second);
    await expect(status(second)).toHaveText('Saved');
    release();

    await expect(first.getByRole('alert')).toContainText('newer changes');
    await expect(text(first, id)).toHaveValue('Local text draft');
    const board = await readBoard(second, host.url);
    expect(board.objects[0]).toMatchObject({ content: { text: 'Newer remote text' }, geometry: { width: 280 } });
    expect(board.history).toHaveLength(3);
  } finally {
    release();
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('a host restart retries a save whose acknowledgement fails after the connection returns', async ({ page }) => {
  const folder = await project('Reconnect during save ');
  let host = await startHost(folder);
  const port = new URL(host.url).port;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let markAccepted!: () => void;
  const committed = new Promise<void>(resolve => { markAccepted = resolve; });
  let attempts = 0;
  try {
    await page.goto(host.url);
    const id = await addNote(page, 'Before the interrupted save', 130);
    await expect(status(page)).toHaveText('Saved');
    const polling = /\/api\/board\?/;
    await page.route('**/api/commands', async route => {
      if (++attempts > 1) return route.continue();
      const accepted = await route.fetch();
      expect(accepted.status()).toBe(200);
      markAccepted();
      await held;
      await route.abort();
    });
    await write(page, id, 'Saved during the interruption');
    await save(page);
    await committed;
    await host.stop();
    await expect(status(page)).toHaveText('Disconnected');
    host = await startHost(folder, ['--port', port]);
    await expect(status(page)).toHaveText('Saving…');
    await page.waitForResponse(response => polling.test(response.url()) && response.ok());
    release();
    await expect(status(page)).toHaveText('Saved');
    expect(attempts).toBe(2);
    const board = await readBoard(page, host.url);
    expect(board.objects[0].content.text).toBe('Saved during the interruption');
    expect(board.history).toHaveLength(2);
  } finally {
    release();
    await host.stop();
    await cleanup(folder);
  }
});
