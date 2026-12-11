/**
 * A table shape keeps its cells in its text as a Markdown table, so people and agents read it as-is.
 * The first row is the header. A line break inside a cell is saved as `<br>`; `|` and `\` are escaped.
 */
export type Cells = string[][];
export type TableEdit =
  | { type: 'set'; row: number; column: number; text: string }
  | { type: 'insert-row' | 'delete-row' | 'insert-column' | 'delete-column'; at: number };

/** Larger tables are cut to this size when read, so a damaged or hand-made table cannot freeze the board. */
export const TABLE_LIMITS = { rows: 200, columns: 30 };
const separator = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
const blank = (rows: number, columns: number): Cells => Array.from({ length: rows }, () => Array<string>(columns).fill(''));

function splitRow(line: string): string[] {
  const cells: string[] = []; let cell = '';
  const body = line.trim().replace(/^\|/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\' && (body[i + 1] === '\\' || body[i + 1] === '|')) cell += body[++i];
    else if (c === '|') { cells.push(cell); cell = ''; }
    else cell += c;
  }
  if (cell.trim()) cells.push(cell);
  // Only one space of padding on each side is formatting; any other space was typed.
  return cells.map(c => c.replace(/^ /, '').replace(/ $/, '').replace(/<br\s*\/?>/gi, '\n'));
}
/** The cells of a table's text. Text that is not a Markdown table becomes the first cell of a small table. */
export function readTable(text: string): Cells {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const [first = '', second = ''] = lines;
  if (lines.length >= 2 && first.trim().startsWith('|') && separator.test(second.trim())) {
    const header = splitRow(first).slice(0, TABLE_LIMITS.columns), columns = header.length;
    return [header, ...lines.slice(2, TABLE_LIMITS.rows + 1).map(splitRow)].map(row => Array.from({ length: columns }, (_, i) => row[i] ?? ''));
  }
  if (!text.trim()) return blank(3, 3);
  return [[text, ''], ['', '']];
}
const escape = (cell: string) => cell.replace(/[\\|]/g, c => '\\' + c).replace(/\r?\n/g, '<br>');
export function writeTable(cells: Cells): string {
  const row = (r: string[]) => `| ${r.map(escape).join(' | ')} |`;
  const header = cells.at(0);
  if (!header) return '';
  return [row(header), row(header.map(() => '---')), ...cells.slice(1).map(row)].join('\n');
}
/** A copy of `cells` with one edit applied. A table always keeps at least one row and one column. */
export function editTable(cells: Cells, edit: TableEdit): Cells {
  const next = cells.map(r => [...r]), columns = cells[0]?.length ?? 0;
  switch (edit.type) {
    case 'set': {
      const row = next.at(edit.row);
      if (row && edit.row >= 0) row[edit.column] = edit.text;
      break;
    }
    case 'insert-row': next.splice(edit.at, 0, Array<string>(columns).fill('')); break;
    case 'delete-row': if (next.length > 1) next.splice(edit.at, 1); break;
    case 'insert-column': for (const r of next) r.splice(edit.at, 0, ''); break;
    case 'delete-column': if (columns > 1) for (const r of next) r.splice(edit.at, 1); break;
  }
  return next;
}
