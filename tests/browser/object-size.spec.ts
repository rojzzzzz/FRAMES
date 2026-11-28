import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { cleanup, object, project, startHost } from '../helpers';

test('resizes a saved 64 by 48 object from its actual dimensions', async ({ page }) => {
  const folder = await project('Minimum-size object ');
  try {
    const actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const };
    const note = object('small-note');
    note.geometry = { ...note.geometry, width: 64, height: 48 };
    const seed = applyRequest(createBoard('Minimum-size object', actor), {
      id: 'seed', commands: [{ type: 'create', object: note }],
    }, actor.id);
    await mkdir(join(folder, '.frames'));
    await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));

    const host = await startHost(folder);
    try {
      const savedGeometry = async () => {
        const board: Board = await (await page.request.get(host.url + 'api/board')).json();
        return board.objects[0].geometry;
      };
      await page.goto(host.url);
      const canvasObject = page.locator(`.react-flow__node[data-id="${note.id}"]`);
      await canvasObject.locator('.object-grip').click();
      const width = page.getByRole('spinbutton', { name: 'Width', exact: true });
      const height = page.getByRole('spinbutton', { name: 'Height', exact: true });
      await expect(width).toHaveValue('64');
      await expect(height).toHaveValue('48');

      // A single small object is fitted at the editor's maximum zoom of 2.5.
      await expect.poll(async () => (await canvasObject.boundingBox())?.width).toBe(160);
      const handle = canvasObject.getByRole('button', { name: 'Resize right bottom' });
      const box = (await handle.boundingBox())!;
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 5, y + 5);
      await expect(width).toHaveValue('66');
      await expect(height).toHaveValue('50');
      await page.mouse.move(x + 15, y + 10);
      await page.mouse.up();

      await expect(page.getByRole('status')).toHaveText('Saved');
      expect(await savedGeometry()).toEqual({ ...note.geometry, width: 70, height: 52 });

      await width.fill('64');
      await height.fill('48');
      await expect.poll(savedGeometry).toEqual(note.geometry);
      await expect(page.getByRole('status')).toHaveText('Saved');
    } finally {
      await host.stop();
    }
  } finally {
    await cleanup(folder);
  }
});
