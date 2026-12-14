// Raw block flow constructs (docs/M2-DESIGN.md Section 7.7).
//
// Each construct reads whole lines. At the start of each line, `now().offset` is the offset after
// the container prefix. Thus the text of the line comes from the source.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import type { Code, Construct, Point, State, TokenizeContext } from 'micromark-util-types';
import type { RawBlockReason } from '../types.js';
import { scanAttributes } from './attributes.js';
import { isBlankLine, isLetterOrDigit } from './chars.js';
import { isMathEnvironment } from './raw.js';
import {
  containerEndOf,
  environmentMatch,
  followingLines,
  hasLaterLine,
  lineIndexAt,
  lineWithPrefix,
  restOfLineAt,
  type ParseState,
} from './state.js';
import { DataWriter, markdownLineEnding } from './stream.js';
import { endsListParagraph, insideOpenInline } from './wrap.js';

type Decision = 'take' | 'last' | 'stop';

/** The rules of one raw block, from its first line. */
export interface LineSession {
  /** The first line can interrupt a paragraph (rule B1). */
  interrupt?: boolean;
  /** The block needs a closing line. Else the construct gives `nok` (rule M6). */
  needsClose?: boolean;
  /** The first line is the full block. */
  single?: boolean;
  /** The reason, if it is not the reason of the construct. */
  reason?: RawBlockReason;
  /** Decide a later line: the text after the container prefix, and the line number. */
  next(text: string, line: number): Decision;
  /** True if the block has its closing line. If absent, a `last` decision closes the block. */
  isClosed?(): boolean;
  /**
   * Decide a blank line with the next line that is not blank. If absent, `next` decides. A blank
   * line at the end of the block, or before a lazy line, always stops the block.
   */
  afterBlank?(text: string): 'take' | 'stop';
  /** True if more than one blank line can come before the next line (Pandoc list items). */
  manyBlanks?: boolean;
}

export interface LineBlockSpec {
  name: string;
  reason: RawBlockReason;
  /** Start the block, or give null. */
  begin(text: string, context: TokenizeContext, point: Point): LineSession | null;
  /** A check of the next lines before the start. Gets the text of each next line (Section 7.10). */
  lookahead?: (lines: string[]) => boolean;
  /** The block starts with a list marker: a code span does not hide the start (rule B1a). */
  listMarker?: boolean;
  /** The number of next lines that `lookahead` needs. */
  lookaheadLines?: number;
  /**
   * The least number of lines of the block. A block with fewer lines (for example at a lazy line
   * that the lookahead did not see) gives `nok` in the next parse (rule M6).
   */
  minLines?: number;
}

function isBlank(text: string): boolean {
  return isBlankLine(text);
}

/** Make a raw block construct from a spec. */
export function lineBlockConstruct(state: ParseState, spec: LineBlockSpec): Construct {
  // The construct is concrete only after its start: containers do not start in a raw block. During
  // the check of the next lines, the document must still look for containers.
  let active = false;
  return {
    name: spec.name,
    get concrete(): boolean {
      return active;
    },
    tokenize(effects, ok, nok) {
      const self = this;
      const point = self.now();
      const data = new DataWriter(effects);
      let session: LineSession;
      let decision: Decision = 'take';
      let pending: Decision = 'take';
      let closed = false;
      let lines = 1;
      let containerEnd = point.offset;
      /** The index of the first line after the blank lines that the block takes. */
      let blankRunEnd = 0;

      return start;

      function start(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) return nok(code);
        if (state.disabled.has(point.offset)) return nok(code);
        const text = restOfLineAt(state, point.offset);
        const begun = spec.begin(text, self, point);
        if (!begun) return nok(code);
        session = begun;
        if (
          self.interrupt &&
          (!session.interrupt || insideOpenInline(self, state, spec.listMarker))
        )
          return nok(code);
        containerEnd = containerEndOf(self.events, point.offset);
        if (spec.lookahead) {
          const lines = followingLines(state, containerEnd, spec.lookaheadLines ?? 1);
          if (!spec.lookahead(lines)) return nok(code);
        }
        return enter(code);
      }

      function enter(code: Code): State | undefined {
        active = true;
        state.rawBlockReasons.set(point.offset, session.reason ?? spec.reason);
        effects.enter('pandocRawBlock');
        return line(code);
      }

      function line(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) return lineEnd(code);
        data.consume(code);
        return line;
      }

      function lineEnd(code: Code): State | undefined {
        if (session.single || decision === 'last') {
          closed = true;
          return finish(code);
        }
        if (code === null || self.interrupt) return finish(code);
        return nextDecision() ? take(code) : finish(code);
      }

      /**
       * Decide the next line from the source. An `effects.check` over the line end would make the
       * document skip the container checks of the next line (Section 7.10).
       */
      function nextDecision(): boolean {
        const index = lineIndexAt(state, containerEnd) + lines;
        const text = lineWithPrefix(state, containerEnd, index);
        if (text === undefined) return false;
        if (isBlank(text) && session.afterBlank) {
          if (index < blankRunEnd) {
            pending = 'take';
            return true;
          }
          let next = index + 1;
          let after = lineWithPrefix(state, containerEnd, next);
          while (session.manyBlanks && after !== undefined && isBlank(after)) {
            next += 1;
            after = lineWithPrefix(state, containerEnd, next);
          }
          if (after === undefined || isBlank(after) || session.afterBlank(after) !== 'take')
            return false;
          blankRunEnd = next;
          pending = 'take';
          return true;
        }
        const result = session.next(text, point.line + lines);
        if (result === 'stop') return false;
        pending = result;
        return true;
      }

      function take(code: Code): State | undefined {
        decision = pending;
        lines += 1;
        data.lineEnding(code);
        return line;
      }

      function finish(code: Code): State | undefined {
        data.close();
        const isClosed = session.isClosed ? session.isClosed() : closed;
        if (session.needsClose && !isClosed && !self.interrupt) state.unclosed.add(point.offset);
        if (lines < (spec.minLines ?? 1)) state.unclosed.add(point.offset);
        effects.exit('pandocRawBlock');
        active = false;
        return ok(code);
      }
    },
  };
}

// The constructs.

const DIV_OPEN = /^ {0,3}:{3,}[ \t]*(\S.*)$/;
const DIV_CLOSE = /^ {0,3}:{3,}[ \t]*$/;

function isYamlClose(line: string): boolean {
  return /^(?:---|\.\.\.)[ \t]*$/.test(line);
}

/** True if a line opens a fenced div (Pandoc `divFenceStart`). */
export function isDivOpen(text: string): boolean {
  const match = DIV_OPEN.exec(text);
  if (!match?.[1]) return false;
  let restEnd = match[1].length;
  while (restEnd > 0 && /[ \t:]/.test(match[1][restEnd - 1] ?? '')) restEnd -= 1;
  const rest = match[1].slice(0, restEnd);
  if (rest.startsWith('{')) {
    const scan = scanAttributes(rest, 0);
    return scan !== null && scan.end === rest.length;
  }
  return /^\S+$/.test(rest);
}

const DEFINITION_LINE = /^ {0,3}[:~]([ \t]|$)/;

/**
 * The dash runs of a line with only dashes, spaces and tabs, after up to 3 spaces. Gives the
 * number of runs and the number of dashes. Gives null for other lines and for a run shorter than
 * `minRun`.
 */
function dashRuns(text: string, minRun: number): { runs: number; dashes: number } | null {
  let at = 0;
  while (at < 3 && text[at] === ' ') at += 1;
  if (text[at] !== '-') return null;
  let runs = 0;
  let dashes = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === '-') {
      let run = 0;
      while (text[at] === '-') {
        run += 1;
        at += 1;
      }
      if (run < minRun) return null;
      runs += 1;
      dashes += run;
      continue;
    }
    if (char !== ' ' && char !== '\t') return null;
    at += 1;
  }
  return { runs, dashes };
}

/** True if a line is only dashes and spaces, with runs of 2 or more dashes (a table border). */
function isDashLine(text: string): boolean {
  const runs = dashRuns(text, 2);
  return runs !== null && runs.dashes >= 3;
}

/** True for the dash line under the header of a simple table: two or more dash runs. */
function isDashGroups(text: string): boolean {
  return (dashRuns(text, 1)?.runs ?? 0) >= 2;
}

/** True for the last line of a simple table: only dashes and spaces. */
function isFooterLine(text: string): boolean {
  return dashRuns(text, 1) !== null;
}

/** The text of a source line (0-based index) after the characters "[ \t>]". */
function sourceLine(state: ParseState, index: number): string {
  const start = state.lineStarts[index] ?? state.source.length;
  const next = state.lineStarts[index + 1];
  const end = next === undefined ? state.source.length : next - 1;
  let at = start;
  while (at < end && /[ \t>]/.test(state.source[at] ?? '')) at += 1;
  return state.source.slice(at, end);
}

/**
 * The last line (1-based) of a table that starts with a dash line on line `first` (Pandoc
 * `multilineTable` and `simpleTable` with no header). Gives 0 if there is no table.
 */
export function dashTableEnd(state: ParseState, first: number): number {
  const count = state.lineStarts.length;
  const isBlankAt = (index: number): boolean => index >= count || isBlank(sourceLine(state, index));
  // A multiline table with a header: header lines, a dash line, rows, then a dash line with a
  // blank line or the end after it.
  let index = first;
  while (index < count && !isBlankAt(index) && !isDashLine(sourceLine(state, index))) index += 1;
  if (index < count && index > first && isDashLine(sourceLine(state, index))) {
    const separator = index;
    let blank = false;
    for (let row = separator + 1; row < count; row += 1) {
      if (isBlankAt(row)) {
        if (blank) break;
        blank = true;
        continue;
      }
      blank = false;
      if (row > separator + 1 && isDashLine(sourceLine(state, row)) && isBlankAt(row + 1)) {
        return row + 1;
      }
    }
    // No closing line: the first dash line closes a table with no header.
    return separator + 1;
  }
  // A table with no header: rows, with no two blank lines together, then a dash line.
  let blank = false;
  for (let row = first; row < count; row += 1) {
    if (isBlankAt(row)) {
      if (blank) return 0;
      blank = true;
      continue;
    }
    blank = false;
    if (isDashLine(sourceLine(state, row))) return row > first ? row + 1 : 0;
  }
  return 0;
}

/** The first line of a grid table, and a separator line of a grid table. */
const GRID_TOP = /^ {0,3}\+(?:[-:]+\+)+[ \t]*$/;
const GRID_SEPARATOR = /^ {0,3}\+(?:[-=:]+\+)+[ \t]*$/;

const ROMAN = /^M*(?:CM)?D?(?:CD)?C*(?:XC)?L?(?:XL)?X*(?:IX)?V?(?:IV)?I*$/;

/**
 * The length of a Pandoc ordered list marker that CommonMark does not know (rule B8), with the
 * space after it, or 0 (Pandoc `orderedListStart`).
 */
export function pandocMarkerLength(text: string): number {
  let at = 0;
  while (at < 3 && text[at] === ' ') at += 1;
  const markerStart = at;
  if (/^p\.[ \t]\d/.test(text.slice(at))) return 0;
  const paren = text[at] === '(';
  if (paren) at += 1;
  const rest = text.slice(at);
  let match: RegExpExecArray | null;
  let kind: 'example' | 'default' | 'decimal' | 'lower' | 'upper' | 'upperOne';
  let body: string;
  const example = exampleLabelLength(rest);
  if (example > 0) {
    kind = 'example';
    body = rest.slice(0, example);
  } else if (rest.startsWith('#')) {
    kind = 'default';
    body = '#';
  } else if ((match = /^\d+/.exec(rest))) {
    kind = 'decimal';
    body = match[0];
  } else if ((match = /^[a-z]+/.exec(rest))) {
    body = match[0];
    if (body.length > 1 && !ROMAN.test(body.toUpperCase())) return 0;
    kind = 'lower';
  } else if ((match = /^[A-Z]+/.exec(rest))) {
    body = match[0];
    if (body.length > 1 && !ROMAN.test(body)) return 0;
    kind = body.length === 1 ? 'upperOne' : 'upper';
  } else {
    return 0;
  }
  at += body.length;
  const delimiter = text[at];
  if (delimiter === '.') {
    if (paren) return 0;
  } else if (delimiter !== ')') {
    return 0;
  }
  at += 1;
  const after = text[at];
  if (after !== undefined && after !== ' ' && after !== '\t') return 0;
  // One uppercase letter with "." needs two spaces or the line end.
  if (kind === 'upperOne' && delimiter === '.' && after === ' ') {
    const next = text[at + 1];
    if (next !== undefined && next !== ' ' && next !== '\t') return 0;
  }
  // CommonMark knows "1." and "1)" with 1 to 9 digits.
  if (kind === 'decimal' && !paren && body.length <= 9) return 0;
  return at - markerStart + (after === undefined ? 0 : 1);
}

/** The width of the spaces and tabs at the start of a line. A tab goes to the next multiple of 4. */
function indentWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    if (char === ' ') width += 1;
    else if (char === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

/**
 * The indent that a line needs to continue a Pandoc list item after a blank line. Gives 0 if the
 * text does not start with a Pandoc list marker. The indent is the width of the marker and the spaces
 * after it. If no text follows the marker, the indent is the width of the marker (Pandoc
 * `rawListItem`).
 */
export function listContinuationIndent(text: string): number {
  const length = pandocMarkerLength(text);
  if (length === 0) return 0;
  let at = 0;
  while (text[at] === ' ') at += 1;
  let end = at;
  while (end < text.length && text[end] !== ' ' && text[end] !== '\t') end += 1;
  let width = end;
  let content = end;
  while (text[content] === ' ' || text[content] === '\t') {
    width = text[content] === '\t' ? width + 4 - (width % 4) : width + 1;
    content += 1;
  }
  return content === text.length ? end : width;
}

/**
 * The length of an example list label at the start of a text (Pandoc `exampleNum`). The label is
 * "@" and an optional name. The name has letters and digits, with "_" or "-" between them. Gives 0
 * if there is no "@".
 */
function exampleLabelLength(text: string): number {
  let at = 0;
  while (text[at] !== undefined && text[at]! >= '0' && text[at]! <= '9') at += 1;
  if (text[at] !== '@') return 0;
  at += 1;
  let end = at;
  while (at < text.length) {
    const char = text[at];
    if (isLetterOrDigit(char)) {
      at += 1;
      end = at;
    } else if ((char === '_' || char === '-') && isLetterOrDigit(text[at + 1]) && end === at) {
      at += 1;
    } else {
      break;
    }
  }
  return end;
}

export function createRawBlocks(state: ParseState): {
  atxLevel: Construct;
  lineBlock: Construct;
  definitionList: Construct;
  listMarker: Construct;
  fencedDiv: Construct;
  yaml: Construct;
  title: Construct;
  tex: Construct;
  gridTable: Construct;
  dashTable: Construct;
  simpleTable: Construct;
} {
  const atxLevel = lineBlockConstruct(state, {
    name: 'pandocAtxHeadingLevel',
    reason: 'atx-heading-level',
    begin(text) {
      return /^#{7,}(?:[ \t]|$)/.test(text) ? { single: true, next: () => 'stop' } : null;
    },
  });

  const lineBlock = lineBlockConstruct(state, {
    name: 'pandocLineBlock',
    reason: 'line-block',
    begin(text) {
      if (!/^\|(?:[ \t]|$)/.test(text)) return null;
      return {
        next: (line) => (isBlank(line) || !/^[| ]/.test(line) ? 'stop' : 'take'),
      };
    },
  });

  const definitionList = lineBlockConstruct(state, {
    name: 'pandocDefinitionList',
    minLines: 2,
    reason: 'definition-list',
    lookaheadLines: 2,
    lookahead(lines) {
      const [first, second] = lines;
      if (first === undefined) return false;
      if (DEFINITION_LINE.test(first)) return true;
      return isBlank(first) && second !== undefined && DEFINITION_LINE.test(second);
    },
    begin(text) {
      if (isBlank(text) || /^[ \t]/.test(text) || DEFINITION_LINE.test(text)) return null;
      return {
        next: () => 'take',
        afterBlank: (line) => (DEFINITION_LINE.test(line) || /^[ \t]/.test(line) ? 'take' : 'stop'),
      };
    },
  });

  const listMarker = lineBlockConstruct(state, {
    name: 'pandocListMarker',
    reason: 'list-marker',
    listMarker: true,
    begin(text, context) {
      const indent = listContinuationIndent(text);
      if (indent === 0) return null;
      return {
        // Rule B9: the marker ends a paragraph that starts in a list item.
        interrupt: endsListParagraph(context, state),
        next: () => 'take',
        manyBlanks: true,
        afterBlank: (line) =>
          indentWidth(line) >= indent || pandocMarkerLength(line) > 0 ? 'take' : 'stop',
      };
    },
  });

  const fencedDiv = lineBlockConstruct(state, {
    name: 'pandocFencedDiv',
    reason: 'fenced-div',
    begin(text, _context, point) {
      if (!isDivOpen(text)) return null;
      if (!hasLaterLine(state, 'div-close', point.offset, (line) => DIV_CLOSE.test(line))) {
        return null;
      }
      let depth = 1;
      return {
        needsClose: true,
        next(line) {
          if (DIV_CLOSE.test(line)) {
            depth -= 1;
            return depth === 0 ? 'last' : 'take';
          }
          if (isDivOpen(line)) depth += 1;
          return 'take';
        },
      };
    },
  });

  const yaml = lineBlockConstruct(state, {
    name: 'pandocYamlBlock',
    reason: 'yaml-block',
    lookaheadLines: 1,
    lookahead: (lines) => lines[0] !== undefined && !isBlank(lines[0]),
    begin(text, _context, point) {
      if (!/^---[ \t]*$/.test(text)) return null;
      if (!hasLaterLine(state, 'yaml-close', point.offset, isYamlClose)) return null;
      return {
        needsClose: true,
        next: (line) => (isYamlClose(line) ? 'last' : 'take'),
      };
    },
  });

  const title = lineBlockConstruct(state, {
    name: 'pandocTitleBlock',
    reason: 'title-block',
    begin(text, _context, point) {
      if (point.offset !== 0 || !text.startsWith('%')) return null;
      return { next: (line) => (isBlank(line) ? 'stop' : 'take') };
    },
  });

  const tex = lineBlockConstruct(state, {
    name: 'pandocTexBlock',
    reason: 'tex-block',
    begin(text, _context, point) {
      const match = /^\\begin\{([^{}\s]+)\}/.exec(text);
      const name = match?.[1];
      if (!name || isMathEnvironment(name)) return null;
      const at = state.source.indexOf(`\\begin{${name}}`, point.offset);
      if (environmentMatch(state, name, at) < 0) return null;
      const begin = `\\begin{${name}}`;
      const close = `\\end{${name}}`;
      let depth = 0;
      const count = (line: string): boolean => {
        let at = 0;
        for (;;) {
          const nextBegin = line.indexOf(begin, at);
          const nextEnd = line.indexOf(close, at);
          if (nextEnd < 0 && nextBegin < 0) return false;
          if (nextBegin >= 0 && (nextEnd < 0 || nextBegin < nextEnd)) {
            depth += 1;
            at = nextBegin + begin.length;
            continue;
          }
          depth -= 1;
          at = nextEnd + close.length;
          if (depth === 0) return true;
        }
      };
      const single = count(text);
      return {
        interrupt: true,
        needsClose: true,
        single,
        next: (line) => (count(line) ? 'last' : 'take'),
      };
    },
  });

  const gridTable = lineBlockConstruct(state, {
    name: 'pandocGridTable',
    reason: 'pandoc-table',
    begin(text) {
      if (!GRID_TOP.test(text)) return null;
      // Pandoc reads a grid table only if each line starts with "|" or "+", and the last line is
      // a separator line. Else the lines are a paragraph.
      let rows = true;
      let separator = true;
      let lines = 1;
      return {
        needsClose: true,
        next(line) {
          if (isBlank(line)) return 'stop';
          if (!/^ {0,3}[|+]/.test(line)) rows = false;
          separator = GRID_SEPARATOR.test(line);
          lines += 1;
          return 'take';
        },
        isClosed: () => rows && separator && lines >= 2,
      };
    },
  });

  const dashTable = lineBlockConstruct(state, {
    name: 'pandocDashTable',
    minLines: 3,
    reason: 'pandoc-table',
    lookaheadLines: 1,
    lookahead: (lines) => lines[0] !== undefined && !isBlank(lines[0]) && !isDashLine(lines[0]),
    begin(text, _context, point) {
      if (!isDashLine(text) || /^---[ \t]*$/.test(text)) return null;
      const last = dashTableEnd(state, point.line);
      if (last === 0) return null;
      let closed = false;
      return {
        needsClose: true,
        next(_line, line) {
          if (line !== last) return 'take';
          closed = true;
          return 'last';
        },
        afterBlank: () => 'take',
        isClosed: () => closed,
      };
    },
  });

  const simpleTable = lineBlockConstruct(state, {
    name: 'pandocSimpleTable',
    minLines: 3,
    reason: 'pandoc-table',
    lookaheadLines: 2,
    lookahead: ([second, third]) =>
      second !== undefined && isDashGroups(second) && third !== undefined && !isBlank(third),
    begin(text, _context, point) {
      if (isBlank(text) || /^[ \t]/.test(text)) return null;
      return {
        next: (line, number) =>
          isBlank(line) ? 'stop' : number > point.line + 1 && isFooterLine(line) ? 'last' : 'take',
      };
    },
  });

  return {
    atxLevel,
    lineBlock,
    definitionList,
    listMarker,
    fencedDiv,
    yaml,
    title,
    tex,
    gridTable,
    dashTable,
    simpleTable,
  };
}
