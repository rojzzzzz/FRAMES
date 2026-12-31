import { test, expect } from './fixtures';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Board, ChangeRequest } from '../../src/domain/board';
import { cleanup, object, project, startHost } from '../helpers';

const status = (page: Page) => page.locator('.board-status');
const texts = (page: Page) => page.locator('.react-flow__node').getByRole('textbox', { name: 'Note text' });

test('an open board downloads only new changes, and the whole board once its file was restored to an earlier copy', async ({ page, request }) => {
  const folder = await project('Board update '), file = join(folder, '.frames', 'board.json');
  let host = await startHost(folder);
  const add = async (id: string) => {
    const note = object(id), data: ChangeRequest = { id: `add-${id}`, commands: [{ type: 'create', object: { ...note, content: { text: id } } }] };
    expect((await request.post(host.url + 'api/commands', { data })).status()).toBe(200);
  };
  try {
    await add('one');
    const copy = await readFile(file, 'utf8');
    await add('two');
    const received: string[][] = [];
    page.on('response', async response => {
      if (!response.url().includes('/api/board?') || response.status() !== 200) return;
      received.push((await response.json() as Board).history.map(entry => entry.id));
    });
    await page.goto(host.url);
    await expect(texts(page)).toHaveCount(2);
    await add('three');
    await expect(texts(page)).toHaveCount(3);
    await expect.poll(() => received).toEqual([['add-three']]);

    const port = new URL(host.url).port;
    await host.stop();
    await expect(status(page)).toHaveText('Disconnected');
    await writeFile(file, copy);
    host = await startHost(folder, ['--port', port]);
    received.length = 0;
    for (const id of ['four', 'five', 'six']) await add(id);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
    await expect(page.locator('.react-flow__node')).toHaveCount(4);
    expect(await texts(page).evaluateAll(all => all.map(input => (input as HTMLTextAreaElement).value).sort())).toEqual(['five', 'four', 'one', 'six']);
    expect(received.at(-1)).toContain('add-one');

    await add('seven');
    await expect(texts(page)).toHaveCount(5);
    await expect.poll(() => received.at(-1)).toEqual(['add-seven']);
  } finally { await host.stop(); await cleanup(folder); }
});
