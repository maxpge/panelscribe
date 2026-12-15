// Fenced divs (docs/M2B-DESIGN.md Section 7.1, rules D1 to D14).
//
// Two one-line flow constructs read the opening fence and the closing fence. Step P15 of the
// post-pass puts the blocks between them in a `div` node. Thus the content of a div is normal flow
// content, and the containers of micromark do not change.
//
// The parse state keeps a stack of open divs (rule D6). Each div has the container depth of its
// opening fence and the generation of that container. The container constructs record for each
// line the containers that continue and the new containers. The constructs of this file apply the
// records of each line before they use the stack.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import type { Code, Construct, State, TokenizeContext } from 'micromark-util-types';
import { scanAttributeBlock, type AttributeBlock, type TextView } from './attributes.js';
import { isBlankLine } from './chars.js';
import {
  containerLine,
  lineEndAt,
  lineIndexAt,
  lineWithPrefix,
  restOfLineAt,
  type DivState,
  type ParseState,
} from './state.js';
import { DataWriter, markdownLineEnding } from './stream.js';
import { insideOpenInline } from './wrap.js';

const COLON = 58;

/** A closing fence: three or more ":", then spaces and tabs (rule D5). */
export const DIV_CLOSE = /^:{3,}[ \t]*$/;

/** True if a line has the form of a closing fence (rule D5). */
export function isDivCloseLine(text: string): boolean {
  return DIV_CLOSE.test(text);
}

/** Record a container that opens on its line (rule D6). A check and an attempt can both open it. */
export function recordOpened(
  state: ParseState,
  point: { line: number; offset: number },
  kind: 'quote' | 'list' | 'footnote',
): void {
  const record = containerLine(state, point.line);
  // The containers of a line open from the left to the right. Thus a second record of the same
  // container is at the end, and the search stops at a smaller offset (Section 12.4).
  for (let index = record.opened.length - 1; index >= 0; index -= 1) {
    const entry = record.opened[index];
    if (entry === undefined || entry.offset < point.offset) break;
    if (entry.offset === point.offset) return;
  }
  record.opened.push({ offset: point.offset, kind });
}

/** Record a container that continues on a line (rule D6). */
export function recordContinued(state: ParseState, line: number): void {
  containerLine(state, line).continued += 1;
}

/** Record a list item that continues its list with a new item on a line (rule D6). */
export function recordReplaced(state: ParseState, line: number): void {
  const record = containerLine(state, line);
  record.replaced.push(record.continued + 1);
  record.continued += 1;
}

function prune(divs: DivState): void {
  const open = divs.open;
  for (;;) {
    const top = open[open.length - 1];
    if (top === undefined || top.depth === 0) return;
    if (top.depth <= divs.generations.length && divs.generations[top.depth - 1] === top.generation)
      return;
    open.pop();
  }
}

/**
 * Rule D6: apply the container records of the lines up to the line of the context. Gives the
 * container depth of the line: the number of containers of the line, or for a lazy line the
 * number of containers that continue on it.
 */
export function lineDepth(state: ParseState, context: TokenizeContext): number {
  const divs = state.divs;
  const line = context.now().line;
  const lazy = context.parser.lazy;
  while (divs.line < line) {
    divs.line += 1;
    if (lazy[divs.line]) continue;
    const record = divs.lines.get(divs.line);
    const continued = record?.continued ?? 0;
    if (divs.generations.length > continued) divs.generations.length = continued;
    for (const depth of record?.replaced ?? []) {
      divs.generations.length = depth - 1;
      divs.generations.push(divs.nextGeneration);
      divs.nextGeneration += 1;
    }
    for (let count = record?.opened.length ?? 0; count > 0; count -= 1) {
      divs.generations.push(divs.nextGeneration);
      divs.nextGeneration += 1;
    }
    prune(divs);
  }
  const record = divs.lines.get(line);
  return lazy[line] ? (record?.continued ?? 0) : divs.generations.length;
}

/** True if a div is open at the line of the context (rule D8). */
export function divIsOpen(state: ParseState, context: TokenizeContext): boolean {
  lineDepth(state, context);
  return state.divs.open.length > 0;
}

/** True if the flow construct starts after white space on its line (indentation). */
function afterLinePrefix(context: TokenizeContext): boolean {
  const last = context.events[context.events.length - 1];
  return (
    last !== undefined &&
    last[0] === 'exit' &&
    last[1].type === 'linePrefix' &&
    last[1].end.offset === context.now().offset
  );
}

/** The result of `scanOpener`. */
interface OpenerScan {
  block: AttributeBlock;
  /** The end of the last line of the fence. */
  end: number;
  /** The start offset of the text of each next line of the fence. */
  lines: number[];
}

/**
 * Scan an opening fence at `offset` (rules D1, D3, D12 and D13). The next lines of a multi-line
 * attribute block come after a container prefix of the same form (`lineWithPrefix`).
 */
function scanOpener(state: ParseState, offset: number, containerEnd: number): OpenerScan | null {
  const source = state.source;
  const lines: number[] = [];
  const view: TextView = {
    source,
    end: (at) => lineEndAt(state, at),
    next(end) {
      const index = lineIndexAt(state, end) + 1;
      const start = state.lineStarts[index];
      if (start === undefined) return -1;
      // A line with a different prefix can be a lazy line. Pandoc reads it as attribute text. The
      // construct then gives `nok` on the line (rule D3, K3).
      const lineEnd = lineEndAt(state, start);
      const text = lineWithPrefix(state, containerEnd, index) ?? source.slice(start, lineEnd);
      if (isBlankLine(text)) return -1;
      return lineEnd - text.length;
    },
    entities: new Map(),
    references: { from: -1, end: -1 },
  };
  let at = offset;
  while (source[at] === ':') at += 1;
  if (at - offset < 3) return null;
  while (source[at] === ' ' || source[at] === '\t') at += 1;
  let block: AttributeBlock | null = null;
  if (source[at] === '{') {
    const recording: TextView = {
      ...view,
      next(end) {
        const next = view.next(end);
        if (next >= 0 && !lines.includes(next)) lines.push(next);
        return next;
      },
    };
    block = scanAttributeBlock(recording, at);
    if (block?.rawFormat) block = null;
    if (block) {
      at = block.end;
    } else {
      lines.length = 0;
    }
  }
  if (!block) {
    const start = at;
    const lineEnd = lineEndAt(state, at);
    while (at < lineEnd && source[at] !== ' ' && source[at] !== '\t' && source[at] !== '\r')
      at += 1;
    if (at === start) return null;
    block = {
      end: at,
      attributes: { id: null, classes: [source.slice(start, at)], keyValues: [] },
      rawFormat: null,
      idItems: 0,
      multiline: false,
    };
  }
  while (source[at] === ' ' || source[at] === '\t') at += 1;
  while (source[at] === ':') at += 1;
  const end = lineEndAt(state, at);
  if (!isBlankLine(source.slice(at, end))) return null;
  // The scan can look at a line after the block. That line is not in the fence.
  return { block, end, lines: lines.filter((line) => line < end) };
}

/**
 * Rule D8: a check at a line end. Gives `ok` if the next line has the form of a closing fence
 * (rule D5) with no indentation, the line is not lazy, and a div is open.
 */
export function divCloseLine(state: ParseState): Construct {
  return {
    partial: true,
    tokenize(effects, ok, nok) {
      const self = this;
      return function start(code: Code): State | undefined {
        if (!markdownLineEnding(code)) return nok(code);
        effects.enter('lineEnding');
        effects.consume(code);
        effects.exit('lineEnding');
        return after;
      };
      function after(code: Code): State | undefined {
        if (code !== COLON || self.parser.lazy[self.now().line]) return nok(code);
        if (!DIV_CLOSE.test(restOfLineAt(state, self.now().offset))) return nok(code);
        return divIsOpen(state, self) ? ok(code) : nok(code);
      }
    },
  };
}

/** Make the opening fence and the closing fence constructs. */
export function createDivs(state: ParseState): { open: Construct; close: Construct } {
  // The construct is concrete on the next line of its attribute block. Then the document does not
  // start a container on that line (Pandoc reads the line as attribute text).
  let active = false;
  const open: Construct = {
    name: 'pandocDivOpen',
    get concrete(): boolean {
      return active;
    },
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects);
      let scan: OpenerScan;
      let depth = 0;
      let next = 0;
      return start;

      function start(code: Code): State | undefined {
        // Rule D2: the opening fence does not interrupt a paragraph.
        if (code !== COLON || self.interrupt || afterLinePrefix(self)) return nok(code);
        const point = self.now();
        depth = lineDepth(state, self);
        // Rule D4: not on the first line of a footnote definition.
        const record = state.divs.lines.get(point.line);
        const lastOpened = record?.opened[record.opened.length - 1];
        if (!self.parser.lazy[point.line] && lastOpened?.kind === 'footnote') return nok(code);
        const found = scanOpener(state, point.offset, point.offset);
        if (!found) return nok(code);
        scan = found;
        state.divOpeners.set(point.offset, scan.block);
        effects.enter('pandocDivOpen');
        return inside(code);
      }

      function inside(code: Code): State | undefined {
        const atEnd = self.now().offset >= scan.end;
        if (code === null || (markdownLineEnding(code) && atEnd)) {
          active = false;
          if (!atEnd) return nok(code);
          data.close();
          effects.exit('pandocDivOpen');
          return done(code);
        }
        if (markdownLineEnding(code)) {
          active = true;
          data.lineEnding(code);
          return nextLine;
        }
        data.consume(code);
        return inside;
      }

      /** Rule D3: the next line of the attribute block is not lazy, and it has the same prefix. */
      function nextLine(code: Code): State | undefined {
        const expected = scan.lines[next];
        next += 1;
        if (self.parser.lazy[self.now().line] || self.now().offset !== expected) {
          active = false;
          return nok(code);
        }
        return inside(code);
      }

      function done(code: Code): State | undefined {
        const divs = state.divs;
        // On a lazy line, the containers after the continued ones close after the line.
        while ((divs.open[divs.open.length - 1]?.depth ?? -1) > depth) divs.open.pop();
        divs.open.push({ depth, generation: depth === 0 ? 0 : (divs.generations[depth - 1] ?? 0) });
        return ok(code);
      }
    },
  };

  const close: Construct = {
    name: 'pandocDivClose',
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects);
      return function start(code: Code): State | undefined {
        if (code !== COLON || afterLinePrefix(self)) return nok(code);
        if (!DIV_CLOSE.test(restOfLineAt(state, self.now().offset))) return nok(code);
        const depth = lineDepth(state, self);
        const open = state.divs.open;
        // Rule D7, case 1: no div is open. The line is text.
        if (open.length === 0) return nok(code);
        // Rule D8: cases 2 and 3 end a paragraph, but not in open math or an open code span.
        if (self.interrupt) return insideOpenInline(self, state) ? nok(code) : ok(code);
        // A lazy line starts a block here. Thus the containers that do not continue close before
        // the line, and their divs close (rule D9). Step P15 then finds the fence in the block list
        // of the continued containers. If no div is open in that list, the fence closes the
        // innermost div, and step P15 makes a paragraph from it (K2).
        if (self.parser.lazy[self.now().line] && open.some((entry) => entry.depth <= depth)) {
          while ((open[open.length - 1]?.depth ?? 0) > depth) open.pop();
        }
        const top = open[open.length - 1];
        // Case 3: the line is in a container in the div. It starts a paragraph.
        if (top === undefined || top.depth < depth) return nok(code);
        open.pop();
        effects.enter('pandocDivClose');
        return inside(code);
      };

      function inside(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) {
          data.close();
          effects.exit('pandocDivClose');
          return ok(code);
        }
        data.consume(code);
        return inside;
      }
    },
  };

  return { open, close };
}
