import { must } from './helpers';
import { it, expect } from 'vitest';
import { editTable, readTable, TABLE_LIMITS, writeTable } from '../src/client/table';

it('saves a table as a Markdown table that reads back the same', () => {
  const cells = [['Name', 'Owner'], ['Host', 'Ana'], ['Agent', '']];
  const text = writeTable(cells);
  expect(text).toBe('| Name | Owner |\n| --- | --- |\n| Host | Ana |\n| Agent |  |');
  expect(readTable(text)).toEqual(cells);
});
it('keeps pipes, backslashes and line breaks inside a cell', () => {
  const cells = [['a | b', 'C:\\path\\'], ['two\nlines', '\\|']];
  expect(writeTable(cells).split('\n')[2]).toBe('| two<br>lines | \\\\\\| |');
  expect(readTable(writeTable(cells))).toEqual(cells);
});
it('keeps spaces at the ends of a cell, so typing a space is not lost', () => {
  const cells = [['C3 ', ' x'], ['', '  ']];
  expect(readTable(writeTable(cells))).toEqual(cells);
});
it('reads a Markdown table written by hand or by an agent', () => {
  expect(readTable('|A|B|\n|:-|-:|\n|1|2|\n')).toEqual([['A', 'B'], ['1', '2']]);
  expect(readTable('| A | B |\n|---|---|\n| only one |')).toEqual([['A', 'B'], ['only one', '']]);
});
it('starts empty tables with three columns and three rows, and keeps older text in the first cell', () => {
  expect(readTable('')).toEqual([['', '', ''], ['', '', ''], ['', '', '']]);
  expect(readTable('Hello Bro. How are you')).toEqual([['Hello Bro. How are you', ''], ['', '']]);
});
it('inserts and deletes rows and columns, always keeping one of each', () => {
  const cells = [['A', 'B'], ['1', '2']];
  expect(editTable(cells, { type: 'set', row: 1, column: 0, text: 'x' })).toEqual([['A', 'B'], ['x', '2']]);
  expect(editTable(cells, { type: 'insert-row', at: 1 })).toEqual([['A', 'B'], ['', ''], ['1', '2']]);
  expect(editTable(cells, { type: 'insert-row', at: 2 })).toEqual([['A', 'B'], ['1', '2'], ['', '']]);
  expect(editTable(cells, { type: 'insert-column', at: 0 })).toEqual([['', 'A', 'B'], ['', '1', '2']]);
  expect(editTable(cells, { type: 'delete-row', at: 0 })).toEqual([['1', '2']]);
  expect(editTable(cells, { type: 'delete-column', at: 1 })).toEqual([['A'], ['1']]);
  expect(editTable([['A']], { type: 'delete-row', at: 0 })).toEqual([['A']]);
  expect(editTable([['A']], { type: 'delete-column', at: 0 })).toEqual([['A']]);
  expect(cells).toEqual([['A', 'B'], ['1', '2']]);
});
it('cuts tables larger than the limits when reading them', () => {
  const wide = Array.from({ length: 100 }, (_, i) => `c${i}`), cells = [wide, ...Array.from({ length: 500 }, () => wide)];
  const read = readTable(writeTable(cells));
  expect([read.length, must(read[0], 'read[0]').length]).toEqual([TABLE_LIMITS.rows, TABLE_LIMITS.columns]);
});

it('writes no Markdown when a table has no rows', () => {
  expect(writeTable([])).toBe('');
});

it('ignores a cell edit after its row disappears', () => {
  expect(editTable([['Title'], ['Body']], { type: 'set', row: 2, column: 0, text: 'Gone' })).toEqual([['Title'], ['Body']]);
});
