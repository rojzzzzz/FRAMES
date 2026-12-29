import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import type { Board, ChangeRequest } from '../../src/domain/board';
import { must, cleanup, project, startHost  } from '../helpers';
import { moveTo } from './canvas';
import { guestPage, joinGuest, startSharedHost } from './shared-host';

const status = (page: Page) => page.locator('.board-status');
const note = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const text = (page: Page, id: string) => note(page, id).getByRole('textbox', { name: 'Note text' });
async function write(page: Page, id: string, value: string) { await note(page, id).dblclick(); await text(page, id).fill(value); }
const save = (page: Page) => page.keyboard.press('Control+s');

async function addNote(page: Page, url: string, value: string, x: number) {
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const selected = page.locator('.react-flow__node.selected');
  await selected.getByRole('textbox', { name: 'Note text' }).fill(value);
  const id = (await selected.getAttribute('data-id'))!;
  await moveTo(page, url, id, { x });
  return id;
}

async function readBoard(page: Page, url: string): Promise<Board> {
  const response = await page.request.get(url + 'api/board');
  expect(response.ok()).toBe(true);
  return response.json();
}

test('two browsers edit immediately and converge with distinct attribution that survives restart', async ({ page: first, browser }) => {
  const folder = await project('Collaboration ');
  let host = await startSharedHost(folder);
  const second = await guestPage(browser);
  try {
    await Promise.all([first.goto(host.browserUrl), joinGuest(second, host.publicUrl)]);
    await Promise.all([expect(status(first)).toHaveAttribute('data-state', 'saved'), expect(status(second)).toHaveAttribute('data-state', 'saved')]);
    // One after the other: both notes start in the middle of the view, and each browser moves its own note out of the way.
    const firstId = await addNote(first, host.url, 'First browser', 130), secondId = await addNote(second, host.url, 'Second browser', 470);
    await Promise.all([expect(status(first)).toHaveAttribute('data-state', 'saved'), expect(status(second)).toHaveAttribute('data-state', 'saved')]);
    await expect(text(second, firstId)).toHaveValue('First browser');
    await expect(text(first, secondId)).toHaveValue('Second browser');
    const created = await readBoard(first, host.url);
    const firstNote = created.objects.find(object => object.id === firstId)!;
    const secondNote = created.objects.find(object => object.id === secondId)!;
    const firstActor = must(created.participants[firstNote.provenance.createdBy], 'created.participants[firstNote.provenance.createdBy]');
    const secondActor = must(created.participants[secondNote.provenance.createdBy], 'created.participants[secondNote.provenance.createdBy]');
    expect(firstActor.name).not.toBe(secondActor.name);

    await host.stop();
    host = await startSharedHost(folder);
    await Promise.all([first.goto(host.browserUrl), joinGuest(second, host.publicUrl)]);
    expect(await readBoard(first, host.url)).toEqual(created);
    await write(second, firstId, 'Edited after restart');
    await save(second);
    await expect(text(first, firstId)).toHaveValue('Edited after restart');
    await note(first, firstId).click({ button: 'right' });
    await first.getByRole('menuitem', { name: 'Info' }).click();
    await expect(first.getByRole('menu')).toContainText(`Created by ${firstActor.name}`);
    await expect(first.getByRole('menu')).toContainText(`Edited by ${secondActor.name}`);
    await first.getByRole('menuitem', { name: 'Back', exact: true }).click();
    await first.keyboard.press('Escape');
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
    await first.goto(host.browserUrl);
    const id = await addNote(first, host.url, 'Before interruption', 130);
    await expect(status(first)).toHaveAttribute('data-state', 'saved');
    await second.goto(host.browserUrl);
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
    const remote = await request.post(host.url + 'api/commands', { headers: host.headers, data: {
      id: 'synthetic-move', commands: [{
        type: 'set', objectId: id, field: 'geometry', value: { x: 330 },
        expected: current.versions.geometry, incarnation: current.incarnation,
      }],
    } satisfies ChangeRequest });
    expect(remote.status()).toBe(200);
    await expect(note(second, id)).toHaveCSS('transform', /, 330, /);
    const secondId = await addNote(second, host.url, 'Another collaborator kept working', 650);
    await expect(status(second)).toHaveAttribute('data-state', 'saved');

    disconnected = false;
    await expect(status(first)).toHaveAttribute('data-state', 'saved');
    await expect(text(second, id)).toHaveValue('Draft during interruption');
    await expect(text(first, secondId)).toHaveValue('Another collaborator kept working');
    await expect(note(first, id)).toHaveCSS('transform', /, 330, /);
    const board = await readBoard(first, host.url);
    expect(attempts).toHaveLength(3);
    expect(attempts[1]).toBe(attempts[0]);
    expect(board.history.filter(entry => entry.id === attempts[0])).toHaveLength(1);
    expect(board.history).toHaveLength(7);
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
    await first.goto(host.browserUrl);
    const id = await addNote(first, host.url, 'Shared baseline', 130);
    await expect(status(first)).toHaveAttribute('data-state', 'saved');
    await second.goto(host.browserUrl);
    await expect(text(second, id)).toHaveValue('Shared baseline');

    await first.route('**/api/commands', async route => { await held; await route.continue(); });
    await note(first, id).click();
    const corner = (await note(first, id).getByRole('button', { name: 'Resize right bottom', exact: true }).boundingBox())!;
    await first.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2); await first.mouse.down();
    await first.mouse.move(corner.x + corner.width / 2 + 40, corner.y + corner.height / 2, { steps: 8 }); await first.mouse.up();
    await save(first);
    await expect(status(first)).toHaveAttribute('data-state', 'saving');
    await write(first, id, 'Local text draft');
    await write(second, id, 'Newer remote text');
    await save(second);
    await expect(status(second)).toHaveAttribute('data-state', 'saved');
    release();

    await expect(first.getByRole('alert')).toContainText('newer changes');
    await expect(text(first, id)).toHaveValue('Local text draft');
    const board = await readBoard(second, host.url);
    expect(board.objects[0]).toMatchObject({ content: { text: 'Newer remote text' }, geometry: { width: 280 } });
    expect(board.history).toHaveLength(4);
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
    await page.goto(host.browserUrl);
    const id = await addNote(page, host.url, 'Before the interrupted save', 130);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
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
    await page.goto(host.browserUrl);
    await expect(status(page)).toHaveAttribute('data-state', 'saving');
    await page.waitForResponse(response => polling.test(response.url()) && response.ok());
    release();
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    expect(attempts).toBe(2);
    const board = await readBoard(page, host.url);
    expect(must(board.objects[0], 'board.objects[0]').content.text).toBe('Saved during the interruption');
    expect(board.history).toHaveLength(3);
  } finally {
    release();
    await host.stop();
    await cleanup(folder);
  }
});
