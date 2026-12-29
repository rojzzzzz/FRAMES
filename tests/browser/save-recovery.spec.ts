import { test, expect } from './fixtures';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangeRequest } from '../../src/domain/board';
import { must, cleanup, project, startHost  } from '../helpers';

const invalidLength = 200_001;

test('recovers from a rejected save and a temporary failure without reloading or dropping later edits', async ({ page }) => {
  const folder = await project('Save recovery '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const note = page.locator('.react-flow__node.selected'), id = (await note.getAttribute('data-id'))!;
    const input = note.getByRole('textbox', { name: 'Note text' });
    await input.fill('Confirmed baseline'); await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    const baseline = JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'));
    let navigations = 0; page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
    const requests: ChangeRequest[] = [];
    page.on('request', request => {
      if (request.url() === host.url + 'api/commands' && request.method() === 'POST') {
        requests.push(request.postDataJSON());
      }
    });
    const refusal = page.waitForResponse(response => response.url() === host.url + 'api/commands' && response.status() === 400);
    await input.fill('x'.repeat(invalidLength)); await page.keyboard.press('Control+s'); await refusal;
    await expect(page.locator('.board-status')).toHaveText('Not saved'); await expect(page.getByRole('alert')).toContainText('200,000');
    expect((await input.inputValue()).length).toBe(invalidLength);
    expect(JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'))).toEqual(baseline);
    await note.dblclick(); await input.fill('Shortened and saved without reloading'); await page.keyboard.press('Control+s');
    await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); await expect(page.getByRole('alert')).toHaveCount(0);
    let disk = JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'));
    expect(disk.objects[0].id).toBe(id); expect(disk.objects[0].content.text).toBe('Shortened and saved without reloading');
    expect(disk.history.length).toBe(baseline.history.length + 1); expect(requests.at(-1)!.id).not.toBe(must(requests[0], 'requests[0]').id);

    let unreachable = true;
    await page.route('**/api/commands', async route => { if (unreachable) { unreachable = false; await route.abort('failed'); } else await route.continue(); });
    const beforeFailure = requests.length;
    await note.dblclick(); await input.fill('Prepared while unreachable'); await page.keyboard.press('Control+s');
    await expect(page.locator('.board-status')).toHaveText('Not saved');
    await note.dblclick(); await input.fill('Later edit retained when the host answers');
    await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    expect(requests[beforeFailure + 1]).toEqual(requests[beforeFailure]);
    expect(must(requests[beforeFailure + 2], 'requests[beforeFailure + 2]').id).not.toBe(must(requests[beforeFailure], 'requests[beforeFailure]').id);
    disk = JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'));
    expect(disk.objects[0].content.text).toBe('Later edit retained when the host answers');
    expect(disk.history.length).toBe(baseline.history.length + 3); expect(navigations).toBe(0);
  } finally { await host.stop(); await cleanup(folder); }
});
