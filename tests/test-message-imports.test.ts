import { expect, test } from 'vitest';
import { messageImports } from '../scripts/test-message-imports.ts';

test.each([
  ["import { ASSET_TYPES_MESSAGE } from '../src/domain/board.ts';", ['ASSET_TYPES_MESSAGE']],
  ["import { ASSET_TYPES_MESSAGE as expected } from '../src/domain/board.ts';", ['ASSET_TYPES_MESSAGE']],
  ["import * as board from '../src/domain/board.ts'; expect(text).toBe(board.ASSET_TYPES_MESSAGE);", ['ASSET_TYPES_MESSAGE']],
  ["const { ASSET_TYPES_MESSAGE: expected } = await import('../src/domain/board.ts');", ['ASSET_TYPES_MESSAGE']],
  ["const expected = (await import('../src/domain/board.ts'))['ASSET_TYPES_MESSAGE'];", ['ASSET_TYPES_MESSAGE']],
  ['const at = <T>(items: T[]) => items[0];', []],
  ["import * as icons from '../src/domain/participant-icons.ts'; icons.names();", []],
  ["import { MAX_MESSAGE_LENGTH, createBoard } from '../src/domain/board.ts';", []],
  ["import { ASSET_TYPES_MESSAGE } from './fixture.ts';", []],
  ["const text = 'ASSET_TYPES_MESSAGE';", []],
])('test message imports: %s', (source, expected) => {
  expect(messageImports(source)).toEqual(expected);
});
