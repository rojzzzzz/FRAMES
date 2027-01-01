import { describe, expect, test } from 'vitest';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ProjectStore } from '../src/server/store';
import { must, cleanup, project  } from './helpers';
import { wholeLists } from './board-fixtures';

const fixtures = join(__dirname, 'fixtures', 'older-boards');
const shapes = (await readdir(fixtures)).filter(name => name.endsWith('.json')).sort();

async function place(text: string) {
  const folder = await project();
  await mkdir(join(folder, '.frames'));
  const file = join(folder, '.frames', 'board.json');
  await writeFile(file, text);
  return { folder, file };
}
const without = (json: any) => { // what an upgrade may add: participant icons, an empty discussions list, an empty folders list
  const copy = structuredClone(json);
  for (const actor of Object.values<any>(copy.participants)) delete actor.icon;
  if (Array.isArray(copy.discussions) && copy.discussions.length === 0) delete copy.discussions;
  if (Array.isArray(copy.folders) && copy.folders.length === 0) delete copy.folders;
  return copy;
};

describe('opening an older board', () => {
  test('there is a fixture of each older shape', () => {
    expect(shapes).toEqual(['discussions-no-icons.json', 'no-discussions-flat.json', 'no-discussions-nested.json']);
  });

  describe.each(shapes)('%s', name => {
    test('gives each participant an icon, in participant order, records order changes compactly and changes nothing else', async () => {
      const input = await readFile(join(fixtures, name), 'utf8');
      const { folder, file } = await place(input);
      try {
        await ProjectStore.open(folder);
        const saved = JSON.parse(await readFile(file, 'utf8')), original = JSON.parse(input);
        expect(without({ ...saved, history: [] })).toEqual(without({ ...original, version: 2, history: [] }));
        const effects = wholeLists(saved);
        expect(saved.history.map((entry: any, i: number) => ({ ...entry, effects: effects[i] }))).toEqual(original.history);
        expect(JSON.stringify(saved)).not.toContain('"target":"order"');
        expect(Object.values<any>(saved.participants).map(actor => actor.icon)).toEqual(['stamps/star', 'stamps/bolt']);
        expect(saved.discussions).toEqual(original.discussions ?? []);
        expect(saved.folders).toEqual([]);
      } finally { await cleanup(folder); }
    });

    test('opening twice is the same as opening once', async () => {
      const { folder, file } = await place(await readFile(join(fixtures, name), 'utf8'));
      try {
        await ProjectStore.open(folder);
        const once = await readFile(file);
        const store = await ProjectStore.open(folder);
        expect(await readFile(file)).toEqual(once);
        expect(JSON.parse(once.toString()).revision).toBe(store.revision);
      } finally { await cleanup(folder); }
    });

    test('keeps an icon this version does not know and gives the other participants theirs', async () => {
      const board = JSON.parse(await readFile(join(fixtures, name), 'utf8'));
      const [first, second] = Object.keys(board.participants);
      board.participants[must(first, 'first')].icon = 'stamps/from-a-newer-pack';
      const { folder, file } = await place(JSON.stringify(board, null, 2) + '\n');
      try {
        await ProjectStore.open(folder);
        const saved = JSON.parse(await readFile(file, 'utf8'));
        expect(saved.participants[must(first, 'first')].icon).toBe('stamps/from-a-newer-pack');
        expect(saved.participants[must(second, 'second')].icon).toBe('stamps/star');
      } finally { await cleanup(folder); }
    });

    test('leaves a board whose participants all hold icons byte for byte untouched', async () => {
      const board = JSON.parse(await readFile(join(fixtures, name), 'utf8'));
      Object.values<any>(board.participants).forEach((actor, index) => { actor.icon = ['stamps/comet', 'faces/wink'][index]; });
      const text = JSON.stringify(board, null, 2) + '\n';
      const { folder, file } = await place(text);
      try {
        await ProjectStore.open(folder);
        expect(await readFile(file, 'utf8')).toBe(text);
      } finally { await cleanup(folder); }
    });
  });
});
