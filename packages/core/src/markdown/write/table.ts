// The table writer (docs/M2-DESIGN.md Section 10.7).

import { TABLE_COLUMNS } from '../syntax/pipe-table.js';
import { displayWidth } from '../text.js';
import type { MdAlign, MdTable } from '../types.js';
import { writeInlines } from './inlines.js';

/** The smallest number of delimiter characters for each alignment. */
function minimumLength(align: MdAlign): number {
  if (align === 'center') return 3;
  if (align === 'left' || align === 'right') return 2;
  return 1;
}

/** The delimiter cell of an alignment with a length. */
export function delimiterCell(align: MdAlign, length: number): string {
  switch (align) {
    case 'left':
      return `:${'-'.repeat(length - 1)}`;
    case 'right':
      return `${'-'.repeat(length - 1)}:`;
    case 'center':
      return `:${'-'.repeat(length - 2)}:`;
    default:
      return '-'.repeat(length);
  }
}

/** The written text of each cell of each row. */
export function writeCells(table: MdTable): string[][] {
  return table.children.map((row) =>
    row.children.map((cell) => writeInlines(cell.children, { content: 'cell' })),
  );
}

/** The greatest width of a written row: the display width of the cell text between the pipes. */
function rowWidth(cells: readonly string[][], columns: number): number {
  let widest = 0;
  for (const row of cells) {
    let width = 0;
    row.forEach((text, column) => {
      if (column < columns) width += displayWidth(` ${text} `);
    });
    widest = Math.max(widest, width);
  }
  return widest;
}

/** True if Pandoc gives relative widths: the table is wide (Section 10.7). */
export function isWideTable(lengths: readonly number[], widestRow: number): boolean {
  const lengthSum = lengths.reduce((sum, length) => sum + length, 0);
  return Math.max(lengthSum, widestRow) + lengths.length + 1 > TABLE_COLUMNS;
}

/** True if the table is wide with the default delimiter cells (`---`, `:--`, `--:`, `:-:`). */
export function isWideWithDefaults(table: MdTable): boolean {
  const columns = table.align.length;
  return isWideTable(new Array<number>(columns).fill(3), rowWidth(writeCells(table), columns));
}

/** The lengths of the delimiter cells. */
function delimiterLengths(table: MdTable, widestRow: number): number[] {
  const widths = table.columnWidths;
  if (widths === null || widths.length !== table.align.length) return table.align.map(() => 3);
  let factor = 1;
  table.align.forEach((align, column) => {
    const width = widths[column] ?? 1;
    factor = Math.max(factor, Math.ceil(minimumLength(align) / width));
  });
  const sum = widths.reduce((total, width) => total + width, 0);
  if (
    !isWideTable(
      widths.map((width) => width * factor),
      widestRow,
    )
  ) {
    // The smallest factor that makes the sum more than the limit.
    factor = Math.max(factor, Math.floor((TABLE_COLUMNS - widths.length - 1) / sum) + 1);
  }
  return widths.map((width) => width * factor);
}

function rowLine(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

/** Write a table as lines. */
export function writeTable(table: MdTable): string[] {
  const columns = table.align.length;
  const cells = writeCells(table);
  const widest = rowWidth(cells, columns);
  const lengths = delimiterLengths(table, widest);
  const header = cells[0] ?? new Array<string>(columns).fill('');
  const delimiter = table.align.map((align, column) => delimiterCell(align, lengths[column] ?? 3));
  return [rowLine(header), rowLine(delimiter), ...cells.slice(1).map(rowLine)];
}
