import { describe, expect, it } from 'vitest';
import { exportBoard } from '../src/server/archive';
import { createBoard } from '../src/domain/board';

const crowded = (files: number, size: number) => {
  const board = createBoard('Crowded', { id: 'host', name: 'Host', kind: 'human' });
  for (let index = 0; index < files; index++) {
    const id = index.toString(16).padStart(64, '0');
    board.assets[id] = { id, mediaType: 'image/png', size, name: 'a.png', path: `assets/${id}.png`, provenance: { createdBy: 'host', createdAt: board.createdAt } };
  }
  return board;
};

describe('exporting a board whose files together are more than an archive may hold', () => {
  it('is refused before any file is read, with the size and the limit', async () => {
    await expect(exportBoard(crowded(400, 25_000_000), asset => asset.path, 'unused')).rejects.toThrow("Cannot export: the board's files add up to 9.3 GB, more than the 8 GB an archive holds.");
  });

  it('is not refused just under the limit (the files are then checked as usual)', async () => {
    await expect(exportBoard(crowded(343, 25_000_000), () => 'missing-file', 'unused')).rejects.toThrow('Cannot export: the file a.png (assets/0000000000000000000000000000000000000000000000000000000000000000.png) is missing.');
  });
});
