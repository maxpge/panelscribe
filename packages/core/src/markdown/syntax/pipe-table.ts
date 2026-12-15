// The pipe table flow construct (docs/M2-DESIGN.md Section 7.8, rules T1 to T11).
//
// Source: pandoc 3.14 `Readers/Markdown.hs`, functions `table`, `pipeTable`, `pipeTableRow`,
// `pipeBreak` and `tableCaption`. Each row is one line. The construct reads the text of each
// line from the source.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import type { Code, Construct, State } from 'micromark-util-types';
import type { MdAlign } from '../types.js';
import { displayWidth } from '../text.js';
import { charAt, isBlankLine, isLetter, isLetterOrDigit, isWhite } from './chars.js';
import { divIsOpen, isDivCloseLine } from './div.js';
import { createMathMemo, scanMath } from './math-grammar.js';
import {
  addTableCell,
  containerEndOf,
  eachFollowingLine,
  followingLines,
  lineWithPrefix,
  restOfLineAt,
  type ParseState,
} from './state.js';
import { DataWriter, markdownLineEnding } from './stream.js';

/** The number of columns that Pandoc uses for the table width (rule T10). */
export const TABLE_COLUMNS = 72;

/** A cell of a row: the raw text range in the line. */
export interface RowCell {
  start: number;
  end: number;
}

/** The backtick runs of a line, for code spans: the start offsets of each run length. */
function backtickRuns(text: string): Map<number, number[]> {
  const runs = new Map<number, number[]>();
  let at = 0;
  while (at < text.length) {
    if (text[at] !== '`') {
      at += 1;
      continue;
    }
    let run = 0;
    while (text[at + run] === '`') run += 1;
    const list = runs.get(run);
    if (list) list.push(at);
    else runs.set(run, [at]);
    at += run;
  }
  return runs;
}

/** The first value in a sorted list that is greater than `value`, or -1. */
function firstAfter(list: number[], value: number): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((list[middle] ?? 0) > value) high = middle;
    else low = middle + 1;
  }
  return list[low] ?? -1;
}

/**
 * The index after a balanced group at text[index] ("{" or "["), or -1. A backslash escapes the
 * next character. The memo has the result for each group start, thus the scans are linear.
 */
function balancedEnd(text: string, index: number, memo: Map<number, number>): number {
  const known = memo.get(index);
  if (known !== undefined) return known;
  const open = text[index];
  const close = open === '{' ? '}' : ']';
  const starts: number[] = [];
  let at = index;
  while (at < text.length) {
    const char = text[at];
    if (char === '\\') {
      at += 2;
      continue;
    }
    if (char === open) {
      const inner = starts.length > 0 ? memo.get(at) : undefined;
      if (inner !== undefined) {
        if (inner < 0) break;
        at = inner;
        continue;
      }
      starts.push(at);
    } else if (char === close) {
      const start = starts.pop();
      if (start !== undefined) memo.set(start, at + 1);
      if (starts.length === 0) return at + 1;
    }
    at += 1;
  }
  for (const start of starts) memo.set(start, -1);
  return -1;
}

/** The index after a TeX command with its groups at text[index] ("\" and a letter). */
function texEnd(text: string, index: number, memo: Map<number, number>): number {
  let at = index + 1;
  while (at < text.length && isLetter(text[at])) at += 1;
  if (text[at] === '*') at += 1;
  for (;;) {
    let next = at;
    while (text[next] === ' ' || text[next] === '\t') next += 1;
    if (text[next] !== '{' && text[next] !== '[') return at;
    const end = balancedEnd(text, next, memo);
    if (end < 0) return at;
    at = end;
  }
}

/** Finds the next index of a string, with a memo of the last result for each string. */
class NextIndex {
  private readonly last = new Map<string, { from: number; at: number }>();

  constructor(private readonly text: string) {}

  /** The index of `search` at or after `from`, or the text length. */
  find(search: string, from: number): number {
    const last = this.last.get(search);
    if (last && from >= last.from && from <= last.at) return last.at;
    const found = this.text.indexOf(search, from);
    const at = found < 0 ? this.text.length : found;
    this.last.set(search, { from, at });
    return at;
  }
}

/** The index after a Pandoc tag name at text[index]: a letter, then letters, digits, "_", ":" or "-". Else -1. */
function nameEnd(text: string, index: number): number {
  const first = charAt(text, index);
  if (!isLetter(first)) return -1;
  let at = index + (first?.length ?? 1);
  for (;;) {
    const char = charAt(text, at);
    if (
      char === undefined ||
      !(isLetterOrDigit(char) || char === '_' || char === ':' || char === '-')
    )
      return at;
    at += char.length;
  }
}

function skipWhite(text: string, index: number): number {
  let at = index;
  while (isWhite(text[at])) at += 1;
  return at;
}

/**
 * The index after an HTML tag or comment at text[index] ("<"), or index + 1. Pandoc reads a tag
 * with the tagsoup library, and then checks the names of the tag and of its attributes. An
 * attribute can follow a quoted value with no white space.
 */
function htmlEnd(text: string, index: number, nextIndex: NextIndex): number {
  if (text.startsWith('<!--', index)) {
    const close = nextIndex.find('-->', index + 4);
    return close === text.length ? index + 1 : close + 3;
  }
  if (text[index + 1] === '/') {
    const end = nameEnd(text, index + 2);
    if (end < 0) return index + 1;
    const close = Math.min(nextIndex.find('<', end), nextIndex.find('>', end));
    return text[close] === '>' ? close + 1 : index + 1;
  }
  let at = nameEnd(text, index + 1);
  if (at < 0) return index + 1;
  let afterQuote = false;
  for (;;) {
    const next = skipWhite(text, at);
    if (text[next] === '>') return next + 1;
    if (text[next] === '/' && text[next + 1] === '>') return next + 2;
    if (next === at && !afterQuote) return index + 1;
    at = nameEnd(text, next);
    if (at < 0) return index + 1;
    afterQuote = false;
    const equals = skipWhite(text, at);
    if (text[equals] !== '=') continue;
    const value = skipWhite(text, equals + 1);
    const quote = text[value];
    if (quote === '"' || quote === "'") {
      const close = nextIndex.find(quote, value + 1);
      if (close === text.length) return index + 1;
      at = close + 1;
      afterQuote = true;
    } else {
      at = value;
      while (at < text.length && !isWhite(text[at]) && text[at] !== '>') at += 1;
    }
  }
}

/**
 * Split a row into raw cells (Pandoc `pipeTableRow`, rule T5). Code spans, math, raw HTML, TeX
 * commands and escapes are opaque. Returns null if the line is not a row.
 */
export function splitPipeRow(text: string): { cells: RowCell[]; openPipe: boolean } | null {
  if (!text.includes('|')) return null;
  const mathMemo = createMathMemo();
  const groupMemo = new Map<number, number>();
  const nextIndex = new NextIndex(text);
  let runs: Map<number, number[]> | null = null;
  let at = 0;
  while (text[at] === ' ' || text[at] === '\t') at += 1;
  const openPipe = text[at] === '|';
  if (openPipe) at += 1;
  const cells: RowCell[] = [];
  let cellStart = at;
  while (at < text.length) {
    const char = text[at];
    if (char === '|') {
      cells.push({ start: cellStart, end: at });
      at += 1;
      cellStart = at;
    } else if (char === '`') {
      runs ??= backtickRuns(text);
      let run = 0;
      while (text[at + run] === '`') run += 1;
      const close = firstAfter(runs.get(run) ?? [], at);
      at = close < 0 ? at + run : close + run;
    } else if (char === '$') {
      const math = scanMath(text, at, text.length, mathMemo);
      at = math ? math.end : at + 1;
    } else if (char === '<') {
      at = htmlEnd(text, at, nextIndex);
    } else if (char === '\\') {
      at = isLetter(text[at + 1]) ? texEnd(text, at, groupMemo) : at + 2;
    } else {
      at += 1;
    }
  }
  cells.push({ start: cellStart, end: text.length });
  if (cells.length === 1 && !openPipe) return null;
  return { cells, openPipe };
}

/** Parse a delimiter row (Pandoc `pipeBreak`, rules T3 and T9). */
export function parseDelimiterRow(text: string): { align: MdAlign[]; lengths: number[] } | null {
  let at = 0;
  while (at < 3 && text[at] === ' ') at += 1;
  const openPipe = text[at] === '|';
  if (openPipe) at += 1;
  const align: MdAlign[] = [];
  const lengths: number[] = [];
  let closePipe = false;
  for (;;) {
    while (text[at] === ' ' || text[at] === '\t') at += 1;
    const left = text[at] === ':';
    if (left) at += 1;
    let dashes = 0;
    while (text[at] === '-') {
      dashes += 1;
      at += 1;
    }
    if (dashes === 0) return null;
    const right = text[at] === ':';
    if (right) at += 1;
    while (text[at] === ' ' || text[at] === '\t') at += 1;
    align.push(left && right ? 'center' : left ? 'left' : right ? 'right' : null);
    lengths.push(dashes + (left ? 1 : 0) + (right ? 1 : 0));
    const char = text[at];
    if (char !== '|' && char !== '+') break;
    // A separator is not at the end of the line (Pandoc `sepPipe`). A "|" there closes the row.
    if (isBlankLine(text.slice(at + 1))) {
      if (char === '+') return null;
      closePipe = true;
      at = text.length;
      break;
    }
    at += 1;
  }
  if (!isBlankLine(text.slice(at))) return null;
  if (align.length === 1 && !openPipe && !closePipe) return null;
  return { align, lengths };
}

/** True for the first line of a table caption (rule T11, Pandoc `tableCaption`). */
export function isCaptionLine(text: string): boolean {
  let at = 0;
  while (at < 3 && text[at] === ' ') at += 1;
  if (text[at] === ':') {
    const next = text[at + 1];
    return next === undefined || !/\p{P}/u.test(next);
  }
  return (text[at] === 'T' || text[at] === 't') && text.startsWith('able:', at + 1);
}

/** True for a line that ends a caption with no blank line: a backtick fence. */
function endsCaption(text: string): boolean {
  let at = 0;
  while (at < 3 && text[at] === ' ') at += 1;
  return text.startsWith('```', at);
}

/** True if a line is a row of a table. */
function isRow(text: string): boolean {
  return !isBlankLine(text) && splitPipeRow(text) !== null;
}

interface TableShape {
  captionFirst: boolean;
  align: MdAlign[];
  lengths: number[];
}

/**
 * Make the pipe table construct. With `pipeOnly`, the construct starts only at "|". Without it,
 * the construct does not start at "|". Thus the table can come before the line block construct
 * at "|", and before the paragraph at other characters.
 */
export function createPipeTable(state: ParseState, pipeOnly: boolean): Construct {
  // The construct is concrete while it continues to the next line. Then the document does not
  // start a container on that line. A body row can start with "- " or "> ".
  let continuing = false;
  return {
    name: 'pandocPipeTable',
    get concrete(): boolean {
      return continuing;
    },
    tokenize(effects, ok, nok) {
      const self = this;
      const point = self.now();
      const data = new DataWriter(effects);
      const shape: TableShape = { captionFirst: false, align: [], lengths: [] };

      let captionBlank = false;
      let maxRowWidth = 0;
      let shapeProblem = false;
      let captionAfterTable = false;
      let captionLinesLeft = 0;
      let rowsDone = 0;
      let containerEnd = point.offset;
      /** Rule D8 (docs/M2B-DESIGN.md): a closing fence line ends a caption if a div is open. */
      let divOpen = false;
      /** The cells of the current row that have text and a column, with source offsets. */
      let rowCells: { start: number; end: number }[] = [];

      return start;

      function start(code: Code): State | undefined {
        // Rule T1: a table does not interrupt a paragraph.
        if (self.interrupt || code === null || markdownLineEnding(code)) return nok(code);
        if ((code === 124) !== pipeOnly) return nok(code);
        if (state.disabled.has(point.offset)) return nok(code);
        // The check of the next lines reads the source (see `followingLines`).
        containerEnd = containerEndOf(self.events, point.offset);
        divOpen = divIsOpen(state, self);
        const text = restOfLineAt(state, point.offset);
        if (isCaptionLine(text) && captionThenTable(containerEnd)) {
          shape.captionFirst = true;
          return begin(code);
        }
        if (!tableHead(text, followingLines(state, containerEnd, 1)[0])) return nok(code);
        return begin(code);
      }

      /** A header row, then a delimiter row. */
      function tableHead(header: string, delimiter: string | undefined): boolean {
        if (!isRow(header) || delimiter === undefined) return false;
        const row = parseDelimiterRow(delimiter);
        if (!row) return false;
        shape.align = row.align;
        shape.lengths = row.lengths;
        return true;
      }

      /** Caption lines, one or more blank lines, then a table head. */
      function captionThenTable(containerEnd: number): boolean {
        let blank = false;
        let header: string | null = null;
        let found = false;
        eachFollowingLine(state, containerEnd, (text) => {
          if (header !== null) {
            found = tableHead(header, text);
            return false;
          }
          if (isBlankLine(text)) {
            blank = true;
            return true;
          }
          if (!blank) return !endsCaption(text) && !(divOpen && isDivCloseLine(text));
          header = text;
          return true;
        });
        return found;
      }

      /** The text of the line after the current line, from the source, or undefined. */
      function nextLineText(offset = 0): string | undefined {
        return lineWithPrefix(state, containerEnd, self.now().line + offset);
      }

      /** Consume a line end and continue on the next line. */
      function continueLine(code: Code, next: State): State | undefined {
        continuing = true;
        data.lineEnding(code);
        return next;
      }

      /**
       * The number of lines of a caption after the table: optional blank lines, then the caption
       * lines up to a blank line or the end. Zero if there is no caption.
       */
      function captionAfterLength(): number {
        let caption = false;
        let count = 0;
        for (;;) {
          const text = nextLineText(count);
          if (text === undefined) return caption ? count : 0;
          if (isBlankLine(text)) {
            if (caption) return count;
          } else if (caption) {
            if (endsCaption(text)) return 0;
            if (divOpen && isDivCloseLine(text)) return count;
          } else {
            if (!isCaptionLine(text)) return 0;
            caption = true;
          }
          count += 1;
        }
      }

      function begin(code: Code): State | undefined {
        effects.enter('pandocTable');
        if (shape.captionFirst) return captionLines(code);
        return rowStart(code);
      }

      // A caption before the table: caption lines, then blank lines.
      function captionLines(code: Code): State | undefined {
        if (code === null) return finish(code);
        if (markdownLineEnding(code)) return continueLine(code, captionLineStart);
        data.consume(code);
        return captionLines;
      }

      function captionLineStart(code: Code): State | undefined {
        const text = restOfLineAt(state, self.now().offset);
        if (isBlankLine(text)) {
          captionBlank = true;
          return captionLines(code);
        }
        if (captionBlank) return rowStart(code);
        return captionLines(code);
      }

      // A row: the header row or a body row.
      function rowStart(code: Code): State | undefined {
        data.close();
        const offset = self.now().offset;
        const text = restOfLineAt(state, offset);
        const split = splitPipeRow(text);
        rowCells = [];
        if (split) {
          let width = 0;
          split.cells.forEach((cell, column) => {
            const raw = text.slice(cell.start, cell.end);
            if (column >= shape.align.length) {
              // Rule T8: Pandoc drops the cell.
              if (!isBlankLine(raw)) shapeProblem = true;
              return;
            }
            width += displayWidth(raw);
            let first = cell.start;
            let last = cell.end;
            while (first < last && (text[first] === ' ' || text[first] === '\t')) first += 1;
            while (last > first && (text[last - 1] === ' ' || text[last - 1] === '\t')) last -= 1;
            if (last > first) {
              rowCells.push({ start: offset + first, end: offset + last });
              addTableCell(state, offset + first, offset + last, column);
            }
          });
          maxRowWidth = Math.max(maxRowWidth, width);
        }
        effects.enter('pandocTableRow');
        return rowContent(code);
      }

      function rowContent(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) {
          data.close();
          effects.exit('pandocTableRow');
          return afterRow(code);
        }
        const cell = rowCells[0];
        if (cell && self.now().offset === cell.start) {
          data.close();
          effects.enter('pandocTableCell');
          effects.enter('pandocTableCellText', { contentType: 'text' });
          return cellContent(code);
        }
        data.consume(code);
        return rowContent;
      }

      function cellContent(code: Code): State | undefined {
        const cell = rowCells[0];
        if (!cell || self.now().offset >= cell.end || code === null || markdownLineEnding(code)) {
          effects.exit('pandocTableCellText');
          effects.exit('pandocTableCell');
          rowCells.shift();
          return rowContent(code);
        }
        effects.consume(code);
        return cellContent;
      }

      function afterRow(code: Code): State | undefined {
        rowsDone += 1;
        if (code === null) return finish(code);
        // The delimiter row comes after the header row.
        if (rowsDone === 1) return continueLine(code, delimiterStart);
        return afterLine(code);
      }

      /** At the end of the delimiter row or a body row: a body row, a caption or the end. */
      function afterLine(code: Code): State | undefined {
        const next = nextLineText();
        if (next !== undefined && isRow(next)) return continueLine(code, rowStart);
        // A table with a caption before it has no caption after it (Pandoc `table`).
        if (shape.captionFirst) return finish(code);
        captionLinesLeft = captionAfterLength();
        if (captionLinesLeft === 0) return finish(code);
        captionAfterTable = true;
        return continueLine(code, captionAfterLines);
      }

      function delimiterStart(code: Code): State | undefined {
        // The source check did not see a lazy line. The next parse disables the table (rule M6).
        if (self.parser.lazy[self.now().line]) state.unclosed.add(point.offset);
        return delimiterRow(code);
      }

      function delimiterRow(code: Code): State | undefined {
        if (code === null) return finish(code);
        if (markdownLineEnding(code)) {
          data.close();
          return afterLine(code);
        }
        data.consume(code);
        return delimiterRow;
      }

      // Blank lines, then the caption lines (`captionAfterLength` found them).
      function captionAfterLines(code: Code): State | undefined {
        if (code === null) return finish(code);
        if (markdownLineEnding(code)) {
          captionLinesLeft -= 1;
          if (captionLinesLeft <= 0) return finish(code);
          return continueLine(code, captionAfterLines);
        }
        data.consume(code);
        return captionAfterLines;
      }

      function finish(code: Code): State | undefined {
        continuing = false;
        data.close();
        effects.exit('pandocTable');
        const lengthSum = shape.lengths.reduce((sum, value) => sum + value, 0);
        // Rule T10: Pandoc adds one column for each pipe.
        const wide = Math.max(lengthSum, maxRowWidth) + shape.align.length + 1 > TABLE_COLUMNS;
        state.tables.set(point.offset, {
          align: shape.align,
          columnWidths: wide ? shape.lengths : null,
        });
        if (shape.captionFirst || captionAfterTable) {
          state.rawBlockReasons.set(point.offset, 'table-caption');
        } else if (shapeProblem) {
          state.rawBlockReasons.set(point.offset, 'pipe-table-shape');
        }
        return ok(code);
      }
    },
  };
}
