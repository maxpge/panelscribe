// The state of one parse (docs/M2-DESIGN.md rules M2, M5, M6).
//
// Each parse makes a new state. The constructs read it from a closure. There is no module-level
// state.

import type { MdAlign, RawBlockReason, RawInlineReason } from '../types.js';
import { scanAttributeBlock, type AttributeBlock, type TextView } from './attributes.js';
import { createMathMemo, type MathMemo } from './math-grammar.js';
import type { Token, TokenizeContext } from 'micromark-util-types';

/** The list containers that a line continues or opens (rule M5). */
export interface ListLineRecord {
  continued: boolean;
  opened: number[];
}

/** The layout of a pipe table (rules T9 and T10). */
export interface TableInfo {
  align: MdAlign[];
  columnWidths: number[] | null;
}

export interface ParseState {
  /** The normalized text. */
  source: string;
  /** The start offset of each line (line 1 is index 0). */
  lineStarts: number[];
  /** Flow construct start offsets that must give `nok` in this parse (rule B12 and others). */
  disabled: Set<number>;
  /** Start offsets that this parse found to have no closing line in their container. */
  unclosed: Set<number>;
  /** Memo: the offset after the "]" that matches the "[" at an offset, or -1 (rule M6). */
  bracketEnd: Map<number, number>;
  /** Memo: as `bracketEnd`, for the bracket scanner of a citation list (keys are opaque). */
  citeBracketEnd: Map<number, number>;
  /** Memo of rule M6: the end of the braced key at each "{", or -1. */
  bracedKeyEnd: Map<number, number>;
  /** Memo: the offset after the ")" that matches the "(" at an offset, or -1. */
  parenEnd: Map<number, number>;
  /** Memo: the offset after the "}" that closes a math group at an offset, or -1. */
  braceEnd: Map<number, number>;
  /** Memo: lines where a TeX comment in math has no line end in its paragraph. */
  commentFailLine: Set<number>;
  /** Memo: "[" offsets that do not start a citation group. */
  citeFail: Set<number>;
  /** Memo: "$" offsets that do not start math. The key is offset * 2 + (display ? 1 : 0). */
  mathFail: Set<number>;
  /** Memo: offsets of "[" that do not start a bracket with a construct. Key: offset * 8 + kind. */
  rawFail: Set<number>;
  /** Memo: the start and the end offsets of the last strikeout scan that did not find a closer. */
  strikeoutFail: { start: number; end: number };
  /**
   * Memo of rule B1a: the scan of the open paragraph for math and code spans. `start` is the
   * paragraph start, `at` the scan position and `last` the line start of the last question.
   * `codeStart` and `codeRun` give the last code span that the scan passed.
   */
  inlineScan: { start: number; at: number; last: number; codeStart: number; codeRun: number };
  /** Memo of the search for the open paragraph in the events of a flow (rule M6). */
  paragraphScan: { events: unknown[] | null; length: number; last: unknown; line: number };
  /** Memo of the search for the last `chunkFlow` event of the document (rule M6). */
  chunkFlowScan: {
    events: unknown[] | null;
    length: number;
    last: unknown;
    index: number;
    chunk: TokenizeContext['events'][number] | undefined;
  };
  /** Memo of rule B1a: for each backtick run length, the offset up to which no closing run follows. */
  codeSpanFail: Map<number, number>;
  /** Memo of rule B1a: math scans. */
  paragraphMath: MathMemo;
  /** Rule M7: the list depth of each list container (its container state), and the greatest depth of each line. */
  listDepths: WeakMap<object, number>;
  lineListDepth: Map<number, number>;
  /** Memo of the thematic break test of a list marker. `other` is the last character of the line that is not the marker character, a space or a tab. */
  ruleScan: { lineStart: number; lineEnd: number; marker: string | undefined; other: number };
  /** Rule M5: the list containers of each line. */
  listLines: Map<number, ListLineRecord>;
  /** Rule F3: the lines that open or continue a footnote definition. */
  footnoteLines: Set<number>;
  /** The flow tokenizers that received the end of the input. */
  closedFlows: WeakSet<object>;
  /** The parser that the state changed (see `syntax/wrap.ts`). */
  patchedParser: object | null;
  /** Raw block reasons by token start offset. */
  rawBlockReasons: Map<number, RawBlockReason>;
  /** Raw inline reasons by token start offset. */
  rawInlineReasons: Map<number, RawInlineReason>;
  /** The lines (1-based) of ATX headings, for heading attributes. */
  headingLines: Set<number>;
  /** Memo: the offset of the last "\end{name}" for each environment name, or -1. */
  environmentEnds: Map<string, number>;
  /** Memo: the start offset of the last line that passes a line test, by test name, or -1. */
  lastLines: Map<string, number>;
  /** Memo: the matching "\end{name}" of each "\begin{name}", by environment name. */
  environmentPairs: Map<string, Map<number, number>>;
  /** Pipe tables by start offset. */
  tables: Map<number, TableInfo>;
  /** The column index of each table cell, by the start offset of the cell text. */
  tableCells: Map<number, number>;
  /** The cells of each table row, by the line index: the start and the end offsets, in order. */
  tableCellRanges: Map<number, number[]>;
  /** The longest backtick and tilde runs of a fence-only line after each line (rule B12). */
  fenceAfter: { backtick: Int32Array; tilde: Int32Array };
  /** Memo of `indexAfter`: the last search for each text, as the start offset and the result. */
  searches: Map<string, { from: number; at: number }>;
  /** For each line index, the index of the next line with only spaces, tabs and ">", or -1. */
  nextBlankLine: Int32Array | null;
  /** Rule B14: the indentation before markup that is not an HTML block, by the markup offset. */
  indentedMarkup: Map<number, string>;
  /** The offsets of the reference definitions that only Pandoc reads (rule B22). */
  lenientDefinitions: Set<number>;
  /** The offset of the text of each line (1-based) after its container prefixes. */
  lineContent: Map<number, number>;
  /** The view of the inline text for attribute blocks (docs/M2B-DESIGN.md Section 6). */
  inlineView: TextView | null;
  /** Memo of rule AT9: the attribute block at each "{" of the inline text, or null. */
  attributeScans: Map<number, AttributeBlock | null>;
  /** The attribute block of each span, by the offset of its "[" (rule SP1). */
  spans: Map<number, AttributeBlock>;
  /** The label start that each "]" can end, by the offset of the "]" (rule SP7). */
  labelCloses: Map<number, LabelClose>;
  /**
   * The source text of each span with exactly the class `comment-end` and with content, as a
   * function. Step P17 calls it only for the exception of rule CA3.
   */
  commentEndSources: WeakMap<object, () => string>;
  /** The fenced divs (rules D6 and D7). */
  divs: DivState;
  /** The attribute block or the name of each opening fence, by its start offset (rule D1). */
  divOpeners: Map<number, AttributeBlock>;
}

/** A "]" and the label start that it can end (rule SP7). */
export interface LabelClose {
  label: Token;
  /** True if the label is the second label of a reference link form (`[a][b]`). */
  referencePart: boolean;
}

/**
 * Rule SP7: if the "[" at `offset` starts the second label of a reference link form (`[a][b]` or
 * `[a][]`), give the label start of the first label. The "]" directly before the "[" must end the
 * first label, the first label must not be a link or a span, and it must not be the second label
 * of an earlier form. Thus in `[a][b][c]{.d}`, `[c]` does not start a second label (Pandoc).
 */
export function referenceFormStart(state: ParseState, offset: number): Token | undefined {
  if (state.source[offset - 1] !== ']') return undefined;
  const close = state.labelCloses.get(offset - 1);
  if (!close || close.referencePart || close.label._balanced !== true) return undefined;
  return close.label;
}

/** The containers of a line (rule D6). */
export interface ContainerLine {
  /** The number of containers that continue on the line. */
  continued: number;
  /** The start offsets of the new containers of the line, and their kinds. */
  opened: { offset: number; kind: 'quote' | 'list' | 'footnote' }[];
  /** The depths of the list items that a new list item replaces on the line. */
  replaced: number[];
}

/** Rules D6 and D7: the open divs and the containers of each line. */
export interface DivState {
  /** The open divs, innermost last: the container depth and the generation of that container. */
  open: { depth: number; generation: number }[];
  /** The generation of each open container, by depth (index 0 is depth 1). */
  generations: number[];
  /** The next generation number. Each new container gets a new number. */
  nextGeneration: number;
  /** The last line (1-based) that the state has applied. */
  line: number;
  /** The containers of each line. */
  lines: Map<number, ContainerLine>;
}

/** Make the line start table of a text. */
export function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

/**
 * For each line, the longest run of fence characters on a later line that has only the run
 * (after spaces, tabs and ">"). A fence needs such a line to close (rule B12).
 */
function fenceCandidates(
  source: string,
  lineStarts: number[],
): { backtick: Int32Array; tilde: Int32Array } {
  const count = lineStarts.length;
  const backtick = new Int32Array(count + 1);
  const tilde = new Int32Array(count + 1);
  for (let line = count - 1; line >= 0; line -= 1) {
    backtick[line] = backtick[line + 1] ?? 0;
    tilde[line] = tilde[line + 1] ?? 0;
    const start = lineStarts[line] ?? 0;
    const end = line + 1 < count ? (lineStarts[line + 1] ?? source.length) - 1 : source.length;
    let at = start;
    while (at < end && /[ \t>]/.test(source[at] ?? '')) at += 1;
    const char = source[at];
    if (char !== '`' && char !== '~') continue;
    let run = 0;
    while (source[at + run] === char) run += 1;
    let rest = at + run;
    while (rest < end && (source[rest] === ' ' || source[rest] === '\t')) rest += 1;
    if (rest !== end) continue;
    // The value at index `line` is for the lines after line `line - 1`.
    if (char === '`') backtick[line] = Math.max(backtick[line] ?? 0, run);
    else tilde[line] = Math.max(tilde[line] ?? 0, run);
  }
  return { backtick, tilde };
}

export function createParseState(source: string, disabled: Set<number>): ParseState {
  const lineStarts = lineStartsOf(source);
  return {
    source,
    lineStarts,
    disabled,
    unclosed: new Set(),
    bracketEnd: new Map(),
    citeBracketEnd: new Map(),
    bracedKeyEnd: new Map(),
    parenEnd: new Map(),
    braceEnd: new Map(),
    commentFailLine: new Set(),
    citeFail: new Set(),
    mathFail: new Set(),
    rawFail: new Set(),
    strikeoutFail: { start: -1, end: -1 },
    inlineScan: { start: -1, at: -1, last: -1, codeStart: -1, codeRun: 0 },
    chunkFlowScan: { events: null, length: 0, last: undefined, index: -1, chunk: undefined },
    paragraphScan: { events: null, length: 0, last: undefined, line: 0 },
    codeSpanFail: new Map(),
    paragraphMath: createMathMemo(),
    listLines: new Map(),
    listDepths: new WeakMap(),
    lineListDepth: new Map(),
    ruleScan: { lineStart: -1, lineEnd: -1, marker: undefined, other: -1 },
    footnoteLines: new Set(),
    closedFlows: new WeakSet(),
    patchedParser: null,
    rawBlockReasons: new Map(),
    rawInlineReasons: new Map(),
    headingLines: new Set(),
    environmentEnds: new Map(),
    lastLines: new Map(),
    environmentPairs: new Map(),
    tables: new Map(),
    tableCells: new Map(),
    tableCellRanges: new Map(),
    fenceAfter: fenceCandidates(source, lineStarts),
    searches: new Map(),
    nextBlankLine: null,
    indentedMarkup: new Map(),
    lenientDefinitions: new Set(),
    lineContent: new Map(),
    inlineView: null,
    attributeScans: new Map(),
    spans: new Map(),
    labelCloses: new Map(),
    commentEndSources: new WeakMap(),
    divs: { open: [], generations: [], nextGeneration: 1, line: 0, lines: new Map() },
    divOpeners: new Map(),
  };
}

/**
 * True if a line between the lines of `start` and `end` has only spaces, tabs and ">". In a
 * container, such a line is a blank line. The state makes the line table once.
 */
export function hasBlankLineBetween(state: ParseState, start: number, end: number): boolean {
  let table = state.nextBlankLine;
  if (table === null) {
    const count = state.lineStarts.length;
    table = new Int32Array(count + 1).fill(-1);
    for (let line = count - 1; line >= 0; line -= 1) {
      const from = state.lineStarts[line] ?? 0;
      const to = lineEndAt(state, from);
      table[line] = /^[ \t>]*$/.test(state.source.slice(from, to)) ? line : (table[line + 1] ?? -1);
    }
    state.nextBlankLine = table;
  }
  const next = table[lineIndexAt(state, start) + 1] ?? -1;
  return next !== -1 && next <= lineIndexAt(state, end);
}

/**
 * The offset of the next `text` at or after `from` in the source, or -1. The state keeps the last
 * result for each text. A later search from an offset between the last start and the last result
 * uses it (rule M6). Thus searches from increasing offsets read each character once.
 */
export function indexAfter(state: ParseState, text: string, from: number): number {
  const last = state.searches.get(text);
  if (last !== undefined && last.from <= from && (last.at === -1 || last.at >= from)) {
    return last.at;
  }
  const at = state.source.indexOf(text, from);
  state.searches.set(text, { from, at });
  return at;
}

/** The offset of the end of the line that contains `offset` (the LF or the end of the text). */
export function lineEndAt(state: ParseState, offset: number): number {
  const next = state.lineStarts[lineIndexAt(state, offset) + 1];
  return next === undefined ? state.source.length : next - 1;
}

/** Record a table cell. The cells of a row come in order. A cell that is known stays the same. */
export function addTableCell(state: ParseState, start: number, end: number, column: number): void {
  if (state.tableCells.has(start)) return;
  state.tableCells.set(start, column);
  const line = lineIndexAt(state, start);
  let cells = state.tableCellRanges.get(line);
  if (cells === undefined) {
    cells = [];
    state.tableCellRanges.set(line, cells);
  }
  cells.push(start, end);
}

/**
 * The end of the inline text at `offset`: the end of its table cell, or else the end of its line.
 * The inline constructs that read the source must not read past this point. The text tokenizer of
 * a table cell stops at the end of the cell.
 */
export function inlineEndAt(state: ParseState, offset: number): number {
  const lineEnd = lineEndAt(state, offset);
  const cells = state.tableCellRanges.get(lineIndexAt(state, offset));
  if (cells === undefined) return lineEnd;
  let low = 0;
  let high = cells.length / 2 - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((cells[middle * 2] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  const start = cells[low * 2] ?? 0;
  const end = cells[low * 2 + 1] ?? 0;
  return start <= offset && offset < end ? end : lineEnd;
}

/** The text from `offset` to the end of its line. */
export function restOfLineAt(state: ParseState, offset: number): string {
  return state.source.slice(offset, lineEndAt(state, offset));
}

/** True if a later line (after `line`, 1-based) can close a fence of `size` characters. */
export function hasFenceCandidate(
  state: ParseState,
  line: number,
  char: '`' | '~',
  size: number,
): boolean {
  const table = char === '`' ? state.fenceAfter.backtick : state.fenceAfter.tilde;
  // Lines are 1-based. Index `line` is the next line (0-based).
  return (table[line] ?? 0) >= size;
}

/**
 * True if a line after the line of `offset` passes the test. The test gets the line after the
 * characters "[ \t>]". The result for each test name is calculated one time.
 */
export function hasLaterLine(
  state: ParseState,
  name: string,
  offset: number,
  test: (line: string) => boolean,
): boolean {
  let last = state.lastLines.get(name);
  if (last === undefined) {
    last = -1;
    for (let index = state.lineStarts.length - 1; index >= 0; index -= 1) {
      const start = state.lineStarts[index] ?? 0;
      const next = state.lineStarts[index + 1];
      const end = next === undefined ? state.source.length : next - 1;
      let at = start;
      while (at < end && /[ \t>]/.test(state.source[at] ?? '')) at += 1;
      if (test(state.source.slice(at, end))) {
        last = start;
        break;
      }
    }
    state.lastLines.set(name, last);
  }
  return last > offset;
}

/** Match each "\begin{name}" to its "\end{name}". Gives the offset after the end for each start. */
function matchEnvironments(source: string, name: string): Map<number, number> {
  const open = `\\begin{${name}}`;
  const close = `\\end{${name}}`;
  const result = new Map<number, number>();
  const stack: number[] = [];
  let begin = source.indexOf(open);
  let end = source.indexOf(close);
  while (begin >= 0 || end >= 0) {
    if (begin >= 0 && (end < 0 || begin < end)) {
      stack.push(begin);
      begin = source.indexOf(open, begin + open.length);
    } else {
      const start = stack.pop();
      if (start !== undefined) result.set(start, end + close.length);
      end = source.indexOf(close, end + close.length);
    }
  }
  return result;
}

/**
 * The offset after the "\end{name}" that matches the "\begin{name}" at `begin`, or -1. Nested
 * environments with the same name count.
 */
export function environmentMatch(state: ParseState, name: string, begin: number): number {
  let pairs = state.environmentPairs.get(name);
  if (!pairs) {
    pairs = matchEnvironments(state.source, name);
    state.environmentPairs.set(name, pairs);
  }
  return pairs.get(begin) ?? -1;
}

/** The index (0-based) of the line that contains an offset. */
export function lineIndexAt(state: ParseState, offset: number): number {
  let low = 0;
  let high = state.lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((state.lineStarts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The text of the next lines after the line of `containerEnd`, from the source. `containerEnd` is
 * the offset after the container prefix of the current line. A next line must have a prefix of
 * the same length with only spaces, tabs and ">". The number of ">" must be the same as on the
 * current line.
 * At the first line with a different prefix (a lazy line, the end of a block quote or a new
 * container), the list ends.
 *
 * The flow constructs use this function to look at the next lines before they start. An
 * `effects.check` over more lines would make the document tokenizer see the construct as the
 * current construct, and it would not find lazy lines.
 */
export function followingLines(state: ParseState, containerEnd: number, count: number): string[] {
  const result: string[] = [];
  eachFollowingLine(state, containerEnd, (text) => {
    result.push(text);
    return result.length < count;
  });
  return result;
}

/**
 * The text of one line (0-based index) after a container prefix of the same length as the prefix
 * of the line of `containerEnd`. Undefined if the line does not exist or has a different prefix.
 */
export function lineWithPrefix(
  state: ParseState,
  containerEnd: number,
  line: number,
): string | undefined {
  const prefix = prefixOf(state, containerEnd);
  return textAfterPrefix(state, line, prefix.length, prefix.quotes);
}

/** The length of the container prefix of the line of `containerEnd`, and the number of ">". */
function prefixOf(state: ParseState, containerEnd: number): { length: number; quotes: number } {
  const lineStart = state.lineStarts[lineIndexAt(state, containerEnd)] ?? 0;
  let quotes = 0;
  for (let at = lineStart; at < containerEnd; at += 1) if (state.source[at] === '>') quotes += 1;
  return { length: containerEnd - lineStart, quotes };
}

/**
 * The text of a line after a prefix of `length` characters: only spaces, tabs and `quotes` times
 * ">". Undefined if the line does not exist or has a different prefix.
 */
function textAfterPrefix(
  state: ParseState,
  line: number,
  length: number,
  quotes: number,
): string | undefined {
  const source = state.source;
  const start = state.lineStarts[line];
  if (start === undefined) return undefined;
  const next = state.lineStarts[line + 1];
  const end = next === undefined ? source.length : next - 1;
  let at = start;
  let count = 0;
  while (at < end && at - start < length) {
    const char = source[at];
    if (char === '>') count += 1;
    else if (char !== ' ' && char !== '\t') return undefined;
    if (count > quotes) return undefined;
    at += 1;
  }
  if (count < quotes) return undefined;
  return source.slice(at, end);
}

/**
 * The source of a container block from `start` to `end` (rule R1). Each line after the first
 * loses the container prefix of the first line: the characters before `start` on its line. A
 * lazy line with a different prefix stays as it is. Line ends at the end are removed.
 */
export function containerBlockSource(state: ParseState, start: number, end: number): string {
  const firstLine = lineIndexAt(state, start);
  const prefix = prefixOf(state, start);
  const lines = [state.source.slice(start, Math.min(end, lineEndAt(state, start)))];
  for (let line = firstLine + 1; line < state.lineStarts.length; line += 1) {
    const lineStart = state.lineStarts[line] ?? 0;
    if (lineStart >= end) break;
    const fullEnd = lineEndAt(state, lineStart);
    const cut = fullEnd - Math.min(end, fullEnd);
    const text =
      textAfterPrefix(state, line, prefix.length, prefix.quotes) ??
      state.source.slice(lineStart, fullEnd);
    lines.push(text.slice(0, text.length - cut));
  }
  while (lines.length > 1 && /^[ \t>]*$/.test(lines[lines.length - 1] ?? '')) lines.pop();
  return lines.join('\n');
}

/** Give each next line to `visit` (see `followingLines`) while `visit` gives true. */
export function eachFollowingLine(
  state: ParseState,
  containerEnd: number,
  visit: (text: string) => boolean,
): void {
  const prefix = prefixOf(state, containerEnd);
  for (let line = lineIndexAt(state, containerEnd) + 1; line < state.lineStarts.length; line += 1) {
    const text = textAfterPrefix(state, line, prefix.length, prefix.quotes);
    if (text === undefined || !visit(text)) return;
  }
}

/** The offset after the container prefix of the current line of a flow construct. */
export function containerEndOf(
  events: readonly [string, { type: string; start: { offset: number } }, unknown][],
  offset: number,
): number {
  const last = events[events.length - 1];
  if (last && last[0] === 'exit' && last[1].type === 'linePrefix') return last[1].start.offset;
  return offset;
}

const BLANK_REST = /[ \t]*(?:\n|$)/y;

/**
 * The view of the inline text for attribute blocks (docs/M2B-DESIGN.md Section 6). A line ends at
 * its line end or at the end of its table cell. The next line starts after its container prefixes.
 * A blank line and a table row end the text. The construct must then consume the codes up to the
 * end of the block: the text of a paragraph can end before a next line that is not blank.
 */
export function inlineView(state: ParseState): TextView {
  if (state.inlineView) return state.inlineView;
  const source = state.source;
  const view: TextView = {
    source,
    end: (offset) => inlineEndAt(state, offset),
    next(end) {
      const index = lineIndexAt(state, end);
      if (source[end] !== '\n' || state.tableCellRanges.has(index)) return -1;
      const start = state.lineContent.get(index + 2);
      if (start === undefined || start <= end) return -1;
      BLANK_REST.lastIndex = start;
      return BLANK_REST.test(source) ? -1 : start;
    },
    entities: new Map(),
    references: { from: -1, end: -1 },
  };
  state.inlineView = view;
  return view;
}

/** The attribute block at the "{" at `offset` in the inline text, or null (rule AT9: a memo). */
export function inlineAttributes(state: ParseState, offset: number): AttributeBlock | null {
  let block = state.attributeScans.get(offset);
  if (block === undefined) {
    block = scanAttributeBlock(inlineView(state), offset);
    state.attributeScans.set(offset, block);
  }
  return block;
}

/** Rule D6: the record of the containers of a line (1-based). */
export function containerLine(state: ParseState, line: number): ContainerLine {
  let record = state.divs.lines.get(line);
  if (!record) {
    record = { continued: 0, opened: [], replaced: [] };
    state.divs.lines.set(line, record);
  }
  return record;
}
