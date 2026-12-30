import { expect, test } from './fixtures';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { must, cleanup, object, project, startHost  } from '../helpers';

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
        return must(board.objects[0], 'board.objects[0]').geometry;
      };
      await page.goto(host.browserUrl);
      const canvasObject = page.locator(`.react-flow__node[data-id="${note.id}"]`);
      await canvasObject.click();
      const drawn = async () => { const b = (await canvasObject.locator('.canvas-object').boundingBox())!; return [Math.round(b.width / 2.5), Math.round(b.height / 2.5)]; };

      // A single small object is fitted at the editor's maximum zoom of 2.5.
      await expect.poll(async () => (await canvasObject.boundingBox())?.width).toBe(160);
      const handle = canvasObject.getByRole('button', { name: 'Resize right bottom' });
      const box = (await handle.boundingBox())!;
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 5, y + 5);
      await expect.poll(drawn).toEqual([66, 50]);
      await page.mouse.move(x + 15, y + 10);
      await page.mouse.up();

      await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
      expect(await savedGeometry()).toEqual({ ...note.geometry, width: 70, height: 52 });

    } finally {
      await host.stop();
    }
  } finally {
    await cleanup(folder);
  }
});
