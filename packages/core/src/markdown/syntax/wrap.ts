// Wrapped CommonMark constructs (docs/M2-DESIGN.md Section 7.3, rules B1 to B14, B22, F3, M4
// and M5).
//
// A wrapped construct has a new name and a guard. The extension disables the original construct
// by name. The list construct and the block quote continuation are copies of the micromark code,
// because the originals refer to the disabled constructs directly.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import {
  blankLine,
  blockQuote,
  codeFenced,
  content,
  definition,
  headingAtx,
  htmlFlow,
  setextUnderline,
  thematicBreak,
} from 'micromark-core-commonmark';
import { gfmFootnote } from 'micromark-extension-gfm-footnote';
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';
import { factorySpace } from 'micromark-factory-space';
import { asciiDigit, markdownLineEnding, markdownSpace } from 'micromark-util-character';
import type {
  Code,
  Construct,
  Effects,
  ParseContext,
  State,
  TokenizeContext,
} from 'micromark-util-types';
import { scanAttributes } from './attributes.js';
import { isBlankLine, trimChars } from './chars.js';
import { canStartCitationAt, parseBracketedGroup, scanCiteKey } from './citation-grammar.js';
import { divCloseLine, recordContinued, recordOpened, recordReplaced } from './div.js';
import { hasPandocScheme, htmlTagAt, isPandocBlockTag } from './raw.js';
import { scanMath } from './math-grammar.js';
import {
  hasBlankLineBetween,
  hasFenceCandidate,
  indexAfter,
  lineEndAt,
  lineIndexAt,
  restOfLineAt,
  type ParseState,
} from './state.js';

/** The names of the CommonMark constructs that the extension replaces. */
export const DISABLED_CONSTRUCTS = [
  'attention',
  'blockQuote',
  'codeFenced',
  'definition',
  'headingAtx',
  'htmlFlow',
  'list',
  'setextUnderline',
  'thematicBreak',
];

type Tokenize = Construct['tokenize'];

/** A copy of a construct with a new name and a guard before its first state. */
function guarded(
  construct: Construct,
  name: string,
  guard: (context: TokenizeContext, code: Code) => boolean,
  tokenize: Tokenize = construct.tokenize,
): Construct {
  return {
    ...construct,
    name,
    tokenize(effects, ok, nok) {
      const self = this;
      const start = tokenize.call(self, effects, ok, nok);
      return function guard_(code: Code): State | undefined {
        return guard(self, code) ? nok(code) : start(code);
      };
    },
  };
}

/**
 * True if the flow construct starts after white space on its line. The container prefixes are not
 * in the events of the flow. Thus this white space is indentation in the container content.
 */
function afterLinePrefix(context: TokenizeContext): boolean {
  const last = context.events[context.events.length - 1];
  return (
    last !== undefined &&
    last[0] === 'exit' &&
    last[1].type === 'linePrefix' &&
    last[1].end.offset === context.now().offset
  );
}

/** The end text of a comment, `<?`, CDATA and `<!` (HTML block types 2 to 5), by start text. */
const MARKUP_ENDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^<!--/, '-->'],
  [/^<\?/, '?>'],
  [/^<!\[CDATA\[/, ']]>'],
  [/^<![A-Za-z]/, '>'],
];

/**
 * Rule B14. Pandoc reads a comment, `<?`, CDATA and `<!` as a block only at the start of the
 * container content. The block ends at the end text. Then Pandoc reads the rest of the line as
 * the start of a new block. CommonMark ends the block at the end of the line. Thus the HTML block
 * construct gives `nok` in two cases, and the line is a paragraph:
 *
 * - White space is before the markup. Pandoc reads a paragraph with raw HTML. The state records
 *   the white space, because the post-pass keeps the paragraph as a raw block (step P13).
 * - Text that is not white space follows the end text on its line. The post-pass divides the
 *   paragraph (step P13).
 *
 * The construct does not give `nok` if a blank line is in the markup, because a paragraph ends at a
 * blank line. The post-pass then joins the next paragraph to the raw block (step P13).
 */
function markupNotBlock(context: TokenizeContext, state: ParseState): boolean {
  const offset = context.now().offset;
  const line = restOfLineAt(state, offset);
  const kind = MARKUP_ENDS.find(([start]) => start.test(line));
  if (kind === undefined) return false;
  const [start, endText] = kind;
  const open = (start.exec(line)?.[0].length ?? 0) - (endText === '>' ? 1 : 0);
  const end = indexAfter(state, endText, offset + open);
  if (end < 0 || hasBlankLineBetween(state, offset, end)) return false;
  if (afterLinePrefix(context)) {
    const prefix = context.events[context.events.length - 1]?.[1].start.offset ?? offset;
    state.indentedMarkup.set(offset, state.source.slice(prefix, offset));
    return true;
  }
  return !isBlankLine(restOfLineAt(state, end + endText.length));
}

/**
 * True if an HTML block that starts with `text` ends before a blank line: the CommonMark types 6
 * and 7. The types 1 to 5 start with `<script`, `<pre`, `<style`, `<textarea`, `<!` or `<?`.
 */
function endsBeforeBlankLine(text: string): boolean {
  return !/^<(?:[!?]|(?:script|pre|style|textarea)(?:[\t >]|$))/i.test(text);
}

/** Change `parser.flow` so that the state knows which flow tokenizers are closed. */
function patchParser(parser: ParseContext, state: ParseState): void {
  if (state.patchedParser === parser) return;
  state.patchedParser = parser;
  const create = parser.flow;
  parser.flow = (from) => {
    const tokenizer = create(from);
    const write = tokenizer.write;
    tokenizer.write = (slice) => {
      if (slice[slice.length - 1] === null) state.closedFlows.add(tokenizer);
      return write(slice);
    };
    const defineSkip = tokenizer.defineSkip;
    tokenizer.defineSkip = (point) => {
      state.lineContent.set(point.line, point.offset);
      defineSkip(point);
    };
    return tokenizer;
  };
}

/**
 * True if the flow of the document has an open paragraph. Use this in a container construct when
 * `this.interrupt` is not set. Then the line can be a lazy line of the paragraph.
 */
/**
 * True if a container construct interrupts a paragraph. The document sets `this.interrupt` if the
 * flow has a current construct. After indented code, the flow has a construct but no paragraph.
 */
function interruptsParagraph(context: TokenizeContext, state: ParseState): boolean {
  return Boolean(context.interrupt) && flowHasOpenParagraph(context, state);
}

type DocumentEvent = TokenizeContext['events'][number];

/** The event types of an open paragraph in the events of a flow. */
const PARAGRAPH_PARTS: ReadonlySet<string> = new Set([
  'content',
  'chunkContent',
  'paragraph',
  'chunkText',
  'lineEnding',
  'linePrefix',
]);

/**
 * The start line of the open paragraph in the events of a flow, or 0. The search stops at an event
 * that is not a part of a paragraph. The state keeps the result of the last search. If the events
 * before the old end did not change, the search reads only the new events (rule M6).
 */
function paragraphStartLine(context: TokenizeContext, state: ParseState): number {
  const events = context.events;
  const cache = state.paragraphScan;
  let floor = -1;
  let line = 0;
  if (
    cache.events === events &&
    cache.length > 0 &&
    events.length >= cache.length &&
    events[cache.length - 1] === cache.last
  ) {
    floor = cache.length - 1;
    line = cache.line;
  }
  for (let at = events.length - 1; at > floor; at -= 1) {
    const event = events[at];
    if (!event) continue;
    if (event[0] === 'enter' && event[1].type === 'content') {
      line = event[1].start.line;
      break;
    }
    if (!PARAGRAPH_PARTS.has(event[1].type)) {
      line = 0;
      break;
    }
  }
  state.paragraphScan = { events, length: events.length, last: events[events.length - 1], line };
  return line;
}

/**
 * The last `chunkFlow` event of the document, or undefined. The state keeps the result of the last
 * search. If the events before the old end did not change, the search reads only the new events.
 * Thus a line with many container markers (`> > > ...`) takes linear time (rule M6).
 */
function lastChunkFlow(context: TokenizeContext, state: ParseState): DocumentEvent | undefined {
  const events = context.events;
  const cache = state.chunkFlowScan;
  let floor = -1;
  let found: DocumentEvent | undefined;
  if (
    cache.events === events &&
    cache.length > 0 &&
    events.length >= cache.length &&
    events[cache.length - 1] === cache.last &&
    (cache.index < 0 || events[cache.index] === cache.chunk)
  ) {
    floor = cache.length - 1;
    found = cache.chunk;
  }
  let index = cache.index;
  if (floor < 0) index = -1;
  for (let at = events.length - 1; at > floor; at -= 1) {
    if (events[at]?.[1].type === 'chunkFlow') {
      index = at;
      found = events[at];
      break;
    }
  }
  state.chunkFlowScan = {
    events,
    length: events.length,
    last: events[events.length - 1],
    index,
    chunk: found,
  };
  return found;
}

function flowHasOpenParagraph(context: TokenizeContext, state: ParseState): boolean {
  const event = lastChunkFlow(context, state);
  if (!event) return false;
  const tokenizer = event[1]._tokenizer;
  if (!tokenizer || state.closedFlows.has(tokenizer)) return false;
  return tokenizer.currentConstruct === content;
}

/**
 * The greatest list depth (rule M7). A list marker at a greater depth is text. The time of
 * mdast-util-from-markdown 2.1.0 for lists is the depth multiplied by the number of events.
 */
export const MAX_LIST_DEPTH = 100;

/**
 * False if the line from `offset` has a character other than the marker at `offset`, a space or a
 * tab. Then it is not a thematic break. The state keeps the last such character of the line, thus a
 * line with many markers takes linear time (rule M6).
 */
function mayBeRule(state: ParseState, offset: number): boolean {
  const marker = state.source[offset];
  const memo = state.ruleScan;
  if (memo.lineEnd < offset || memo.marker !== marker || memo.lineStart > offset) {
    const lineEnd = lineEndAt(state, offset);
    let other = lineEnd - 1;
    while (other >= offset) {
      const char = state.source[other];
      if (char !== marker && char !== ' ' && char !== '\t') break;
      other -= 1;
    }
    state.ruleScan = { lineStart: offset, lineEnd, marker, other };
    return other < offset;
  }
  return memo.other < offset;
}

/** Rule M7: record that a list container of `depth` is open on `line`. */
function recordListDepth(state: ParseState, line: number, depth: number | undefined): void {
  if (depth === undefined) return;
  if ((state.lineListDepth.get(line) ?? 0) < depth) state.lineListDepth.set(line, depth);
}

function recordList(state: ParseState, line: number, opened: number | null): void {
  let record = state.listLines.get(line);
  if (!record) {
    record = { continued: false, opened: [] };
    state.listLines.set(line, record);
  }
  if (opened === null) record.continued = true;
  else if (!record.opened.includes(opened)) record.opened.push(opened);
}

/** Rule M5: true if the point is in a list item. */
export function inListItem(state: ParseState, line: number, offset: number): boolean {
  const record = state.listLines.get(line);
  return record !== undefined && (record.continued || record.opened.some((at) => at < offset));
}

/**
 * The line (1-based) where the open paragraph of the flow starts, or 0. The paragraph can have
 * lazy lines, which are not in the list item.
 */
function openParagraphStartLine(context: TokenizeContext, state: ParseState): number {
  const event = lastChunkFlow(context, state);
  if (!event) return 0;
  const flowEvents = event[1]._tokenizer?.events ?? [];
  for (let at = flowEvents.length - 1; at >= 0; at -= 1) {
    const flowEvent = flowEvents[at];
    if (flowEvent?.[0] === 'enter' && flowEvent[1].type === 'content')
      return flowEvent[1].start.line;
  }
  return 0;
}

/** True if the tag at `offset` has its ">" before the next blank line (Pandoc `htmlTag`). */
function tagCloses(state: ParseState, offset: number): boolean {
  const close = state.source.indexOf('>', offset);
  if (close < 0) return false;
  const blank = /\n[ \t]*\n/g;
  blank.lastIndex = offset;
  const match = blank.exec(state.source);
  return match === null || close < match.index;
}

/**
 * The start offset of the open paragraph, or -1. In a container construct, the context is the
 * document, and the paragraph is in the flow of the document. In a flow construct, the context is
 * the flow, and the paragraph is its open content.
 */
function openParagraphStart(context: TokenizeContext, state: ParseState): number {
  const events = context.events;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.[1].type === 'content') return event[0] === 'enter' ? event[1].start.offset : -1;
    if (event?.[1].type === 'chunkFlow') {
      if (!flowHasOpenParagraph(context, state)) return -1;
      const flowEvents = event[1]._tokenizer?.events ?? [];
      for (let at = flowEvents.length - 1; at >= 0; at -= 1) {
        const flowEvent = flowEvents[at];
        if (flowEvent?.[0] === 'enter' && flowEvent[1].type === 'content')
          return flowEvent[1].start.offset;
      }
      return -1;
    }
  }
  return -1;
}

/**
 * Rule B1a: true if a construct that can interrupt a paragraph starts in math or in a code span of
 * the open paragraph. Pandoc reads the inline content first, and checks for a block only at a line
 * end between two inline items. Thus `\begin{aligned}` on its own line in display math stays math.
 * For a list marker in a list item (`listMarker`), a code span is not opaque. In a list, a Pandoc
 * code span cannot have a line that starts with a list marker. Math can have it.
 */
export function insideOpenInline(
  context: TokenizeContext,
  state: ParseState,
  listMarker = false,
): boolean {
  if (!context.interrupt) return false;
  const start = openParagraphStart(context, state);
  if (start < 0) return false;
  const lineStart = state.lineStarts[lineIndexAt(state, context.now().offset)] ?? 0;
  let scan = state.inlineScan;
  if (scan.start !== start || lineStart < scan.last) {
    scan = { start, at: start, last: lineStart, codeStart: -1, codeRun: 0 };
    state.inlineScan = scan;
  }
  scan.last = lineStart;
  if (listMarker && scan.at > lineStart && scan.codeStart >= 0 && scan.codeStart < lineStart) {
    // The last code span has this line in it. It is not a code span: read its backticks as text.
    scan.at = scan.codeStart + scan.codeRun;
    scan.codeStart = -1;
  }
  const source = state.source;
  while (scan.at < lineStart) {
    const char = source[scan.at];
    scan.codeStart = -1;
    if (char === '\\') {
      scan.at += 2;
      continue;
    }
    if (char === '`') {
      let run = 0;
      while (source[scan.at + run] === '`') run += 1;
      const end = codeSpanEnd(state, scan.at);
      if (listMarker && end > lineStart) {
        scan.at += run;
        continue;
      }
      if (end > scan.at + run) {
        scan.codeStart = scan.at;
        scan.codeRun = run;
      }
      scan.at = end;
      continue;
    }
    if (char === '$') {
      const math = scanMath(source, scan.at, source.length, state.paragraphMath);
      scan.at = math ? math.end : scan.at + 1;
      continue;
    }
    scan.at = opaqueEnd(state, scan.at);
  }
  return scan.at > lineStart;
}

const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]*:)[^\s<>]*>/y;

/**
 * The end of a citation key or an autolink at `offset`, or `offset + 1`. Pandoc reads these as
 * one item, thus a "$" or a "`" in them does not start math or a code span (rule B1a).
 */
function opaqueEnd(state: ParseState, offset: number): number {
  const source = state.source;
  const char = source[offset];
  if (char === '@' && canStartCitationAt(source, offset)) {
    const key = scanCiteKey(source, offset, state.bracedKeyEnd);
    if (key) return key.end;
  }
  if (char === '<') {
    AUTOLINK.lastIndex = offset;
    const match = AUTOLINK.exec(source);
    if (match && hasPandocScheme(match[1] ?? '')) return AUTOLINK.lastIndex;
  }
  return offset + 1;
}

/**
 * The end of a code span at `offset`, or the end of the backtick run if no closing run follows in
 * the paragraph. A blank line ends the search.
 */
function codeSpanEnd(state: ParseState, offset: number): number {
  const source = state.source;
  let run = 0;
  while (source[offset + run] === '`') run += 1;
  const after = offset + run;
  if ((state.codeSpanFail.get(run) ?? -1) > after) return after;
  let at = after;
  while (at < source.length) {
    const char = source[at];
    if (char === '\n' && isBlankLine(restOfLineAt(state, at + 1))) break;
    if (char !== '`') {
      at += 1;
      continue;
    }
    let close = 0;
    while (source[at + close] === '`') close += 1;
    if (close === run) return at + close;
    at += close;
  }
  state.codeSpanFail.set(run, at);
  return after;
}

function lineHadList(state: ParseState, line: number): boolean {
  const record = state.listLines.get(line);
  return record !== undefined && (record.continued || record.opened.length > 0);
}

/**
 * Rule B9: true if a line with a list marker ends the open paragraph. Pandoc ends a paragraph that
 * starts in a list item at each line that starts with a list marker, also at a lazy line. A list
 * marker in math does not end the paragraph. Use this in a flow construct.
 */
export function endsListParagraph(context: TokenizeContext, state: ParseState): boolean {
  if (!context.interrupt) return false;
  const line = paragraphStartLine(context, state);
  if (line === 0 || !lineHadList(state, line)) return false;
  return !insideOpenInline(context, state, true);
}

export function createWrappedConstructs(state: ParseState): {
  document: Record<number, Construct[]> & { null: Construct[] };
  flow: Record<number, Construct[]>;
  contentInitial: Record<number, Construct[]>;
} {
  const patch: Construct = {
    name: 'pandocParserPatch',
    tokenize(_effects, _ok, nok) {
      patchParser(this.parser, state);
      return nok;
    },
  };

  // Block quote (rule B5): it does not interrupt a paragraph, and a lazy line continues the
  // paragraph.
  const quote: Construct = {
    name: 'pandocBlockQuote',
    tokenize(effects, ok, nok) {
      const self = this;
      const point = self.now();
      const start = blockQuote.tokenize.call(self, effects, opened, nok);
      return function guard(code: Code): State | undefined {
        if (flowHasOpenParagraph(self, state)) return nok(code);
        return start(code);
      };
      function opened(code: Code): State | undefined {
        recordOpened(state, point, 'quote');
        return ok(code);
      }
    },
    continuation: {
      tokenize(effects, ok, nok) {
        const line = this.now().line;
        return function contStart(code: Code): State | undefined {
          if (markdownSpace(code)) {
            return factorySpace(effects, contBefore, 'linePrefix', 4)(code);
          }
          return contBefore(code);
        };
        function contBefore(code: Code): State | undefined {
          return effects.attempt(quoteItem, continued, nok)(code);
        }
        function continued(code: Code): State | undefined {
          recordContinued(state, line);
          return ok(code);
        }
      },
    },
    ...(blockQuote.exit ? { exit: blockQuote.exit } : {}),
  };
  const quoteItem: Construct = { name: 'pandocBlockQuoteItem', tokenize: blockQuote.tokenize };

  const list = createList(state);

  // ATX heading (rule B2): it does not interrupt a paragraph.
  const heading: Construct = {
    ...headingAtx,
    name: 'pandocHeadingAtx',
    tokenize(effects, ok, nok) {
      const self = this;
      const line = self.now().line;
      const start = headingAtx.tokenize.call(self, effects, done, nok);
      return function guard(code: Code): State | undefined {
        if (self.interrupt) return nok(code);
        return start(code);
      };
      function done(code: Code): State | undefined {
        state.headingLines.add(line);
        return ok(code);
      }
    },
  };

  // Thematic break (rule B4).
  const rule = guarded(thematicBreak, 'pandocThematicBreak', (context) =>
    Boolean(context.interrupt),
  );
  // The list construct checks for a thematic break with no guard, as micromark does.
  const ruleCheck: Construct = {
    name: 'pandocThematicBreakCheck',
    tokenize: thematicBreak.tokenize,
  };

  // Setext heading (rule B3): only after a paragraph of one line. The underline starts at the
  // start of the container content: Pandoc reads an indented underline as paragraph text. The
  // heading line is a heading line for the attribute block of the heading (Section 7.7).
  const setext: Construct = {
    ...setextUnderline,
    name: 'pandocSetextUnderline',
    tokenize(effects, ok, nok) {
      const self = this;
      let line = 0;
      const start = setextUnderline.tokenize.call(self, effects, done, nok);
      return function guard(code: Code): State | undefined {
        line = paragraphStartLine(self, state);
        if (line > 0 && self.now().line - line > 1) return nok(code);
        if (afterLinePrefix(self)) return nok(code);
        return start(code);
      };
      function done(code: Code): State | undefined {
        if (line > 0) state.headingLines.add(line);
        return ok(code);
      }
    },
  };

  // Fenced code (rules B10, B11 and B12).
  const fenced: Construct = {
    ...codeFenced,
    name: 'pandocCodeFenced',
    tokenize(effects, ok, nok) {
      const self = this;
      const startIndex = self.events.length;
      const point = self.now();
      const start = codeFenced.tokenize.call(self, effects, done, nok);
      return function guard(code: Code): State | undefined {
        if (state.disabled.has(point.offset)) return nok(code);
        const line = restOfLineAt(state, point.offset);
        const char = line[0];
        if (char !== '`' && char !== '~') return nok(code);
        let size = 0;
        while (line[size] === char) size += 1;
        if (size < 3) return nok(code);
        const kind = fenceInfoKind(line.slice(size));
        if (kind === 'none') return nok(code);
        if (char === '~' && self.interrupt) return nok(code);
        if (insideOpenInline(self, state)) return nok(code);
        if (!hasFenceCandidate(state, point.line, char, size)) return nok(code);
        if (kind === 'attributes')
          state.rawBlockReasons.set(point.offset, 'fenced-code-attributes');
        return start(code);
      };
      function done(code: Code): State | undefined {
        if (!self.interrupt) {
          let fences = 0;
          for (let index = startIndex; index < self.events.length; index += 1) {
            const event = self.events[index];
            if (event && event[0] === 'enter' && event[1].type === 'codeFencedFence') fences += 1;
          }
          if (fences < 2) state.unclosed.add(point.offset);
        }
        return ok(code);
      }
    },
  };

  // HTML block (rules B1 and B14): it interrupts a paragraph only with a Pandoc block tag. For a
  // comment, `<?`, `<!` and CDATA at a block start, see `markupNotBlock`.
  //
  // Rule D8 (docs/M2B-DESIGN.md): a closing fence line ends an HTML block of the CommonMark types 6
  // and 7 if a div is open. These blocks end before a blank line: the construct checks for a blank
  // line first at each line end. The proxy of `effects` adds the check of the closing fence.
  const closeLine = divCloseLine(state);
  const html = guarded(
    htmlFlow,
    'pandocHtmlFlow',
    (context) => {
      if (!context.interrupt) return markupNotBlock(context, state);
      const offset = context.now().offset;
      const tag = htmlTagAt(restOfLineAt(state, offset));
      return (
        !tag ||
        !isPandocBlockTag(tag) ||
        !tagCloses(state, offset) ||
        insideOpenInline(context, state)
      );
    },
    function (this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      const self = this;
      if (!endsBeforeBlankLine(restOfLineAt(state, self.now().offset))) {
        return htmlFlow.tokenize.call(self, effects, ok, nok);
      }
      let checked = -1;
      const proxy: Effects = {
        ...effects,
        check(construct, returnOk, returnNok) {
          const offset = self.now().offset;
          if (checked === offset || !('tokenize' in construct)) {
            return effects.check(construct, returnOk, returnNok);
          }
          // The first check at a line end is the check for a blank line.
          checked = offset;
          return effects.check(construct, returnOk, effects.check(closeLine, returnOk, returnNok));
        },
      };
      return htmlFlow.tokenize.call(self, proxy, ok, nok);
    },
  );

  // Reference definition (rule B22): a citation group label is not a definition.
  const reference = guarded(definition, 'pandocDefinition', (context) => {
    const offset = context.now().offset;
    const line = restOfLineAt(state, offset);
    const close = line.indexOf(']:');
    if (close < 0) return false;
    return parseBracketedGroup(line.slice(0, close + 1)) !== null;
  });

  // Rule B22: a Pandoc reference definition that CommonMark does not know. The construct comes
  // after the CommonMark definition, thus it runs only if that construct gives `nok`.
  const lenientReference: Construct = {
    name: 'pandocLenientDefinition',
    tokenize(effects, ok, nok) {
      const self = this;
      let end = 0;
      return function start(code: Code): State | undefined {
        const offset = self.now().offset;
        const line = restOfLineAt(state, offset);
        const scan = scanLenientDefinition(line);
        if (scan === null) return nok(code);
        end = offset + line.length;
        state.lenientDefinitions.add(offset);
        self.parser.defined.push(normalizeIdentifier(scan.label));
        effects.enter('pandocLenientDefinition');
        return inside(code);
      };
      function inside(code: Code): State | undefined {
        // A tab gives one code and then virtual spaces (code -1) at the same offset. The token
        // must not end between them: the line chunk then has no correct start.
        if (
          (self.now().offset >= end && code !== -1) ||
          code === null ||
          markdownLineEnding(code)
        ) {
          effects.exit('pandocLenientDefinition');
          return ok(code);
        }
        effects.consume(code);
        return inside;
      }
    },
  };

  // Footnote definition (rule F3): it does not interrupt a paragraph. In a footnote definition,
  // a new definition ends the paragraph and the definition.
  const gfm = gfmFootnote().document?.[91];
  const original = Array.isArray(gfm) ? gfm[0] : gfm;
  if (!original?.continuation) throw new Error('The GFM footnote construct is missing.');
  const originalContinuation = original.continuation;
  const footnote: Construct = {
    ...original,
    name: 'pandocFootnoteDefinition',
    tokenize(effects, ok, nok) {
      const self = this;
      const point = self.now();
      const line = point.line;
      const start = original.tokenize.call(self, effects, done, nok);
      return function guard(code: Code): State | undefined {
        if (interruptsParagraph(self, state)) return nok(code);
        if (flowHasOpenParagraph(self, state) && !state.footnoteLines.has(line - 1)) {
          return nok(code);
        }
        return start(code);
      };
      function done(code: Code): State | undefined {
        state.footnoteLines.add(line);
        recordOpened(state, point, 'footnote');
        return ok(code);
      }
    },
    continuation: {
      ...originalContinuation,
      tokenize(effects, ok, nok) {
        const line = this.now().line;
        return originalContinuation.tokenize.call(
          this,
          effects,
          (code: Code) => {
            state.footnoteLines.add(line);
            recordContinued(state, line);
            return ok(code);
          },
          nok,
        );
      },
    },
  };

  // Rule B9: in a list item, a line that starts with an ordered list marker that cannot start a
  // list ends the open paragraph. The line is then the start of a new paragraph.
  const listParagraphEnd: Construct = {
    name: 'pandocListParagraphEnd',
    tokenize(_effects, ok, nok) {
      const self = this;
      return function start(code: Code): State | undefined {
        const point = self.now();
        if (!endsListParagraph(self, state) || !inListItem(state, point.line, point.offset))
          return nok(code);
        const match = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(restOfLineAt(state, point.offset));
        return match && !/^0*1$/.test(match[1] ?? '') ? ok(code) : nok(code);
      };
    },
  };
  const digits: Record<number, Construct[]> = {};
  for (let code = 48; code <= 57; code += 1) digits[code] = [listParagraphEnd];

  return {
    document: {
      42: [list],
      43: [list],
      45: [list],
      48: [list],
      49: [list],
      50: [list],
      51: [list],
      52: [list],
      53: [list],
      54: [list],
      55: [list],
      56: [list],
      57: [list],
      62: [quote],
      91: [footnote],
      null: [patch],
    },
    flow: {
      ...digits,
      35: [heading],
      42: [rule],
      45: [setext, rule],
      60: [html],
      61: [setext],
      95: [rule],
      96: [fenced],
      126: [fenced],
    },
    contentInitial: { 91: [reference, lenientReference] },
  };

  /** The list construct (rules B6, B7, B9 and M5). A copy of the micromark list construct. */
  function createList(state: ParseState): Construct {
    const listStart: Construct = { name: 'pandocListItem', tokenize: tokenizeStart(false) };
    const construct: Construct = {
      name: 'pandocList',
      tokenize: tokenizeStart(true),
      continuation: { tokenize: tokenizeContinuation },
      exit(effects) {
        const type = this.containerState?.type;
        if (type === 'listOrdered' || type === 'listUnordered') effects.exit(type);
      },
    };
    const indent: Construct = { partial: true, tokenize: tokenizeIndent };
    const prefixWhitespace: Construct = { partial: true, tokenize: tokenizePrefixWhitespace };
    return construct;

    function tokenizeStart(isNew: boolean): Tokenize {
      return function (this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
        const self = this;
        const containerState = self.containerState ?? {};
        const tail = self.events[self.events.length - 1];
        let initialSize =
          tail && tail[1].type === 'linePrefix' ? tail[2].sliceSerialize(tail[1], true).length : 0;
        let size = 0;
        const point = self.now();
        const interrupting = interruptsParagraph(self, state);
        let oneInList = false;
        return start;

        function refuse(kind: string): boolean {
          const inList = inListItem(state, point.line, point.offset);
          if (kind === 'listOrdered') {
            const match = /^\d{1,9}/.exec(restOfLineAt(state, point.offset));
            const number = match ? Number(match[0]) : 1;
            // Rule B9: in a list item, an ordered list starts at 1. Pandoc also reads "01.".
            if (inList && number !== 1) return true;
            oneInList = inList;
          }
          if (interrupting) return !inList || insideOpenInline(self, state, true);
          // A lazy line: a list marker ends the paragraph if the paragraph starts in a list item.
          if (flowHasOpenParagraph(self, state))
            return !lineHadList(state, openParagraphStartLine(self, state));
          return false;
        }

        function start(code: Code): State | undefined {
          const kind =
            containerState.type ||
            (code === 42 || code === 43 || code === 45 ? 'listUnordered' : 'listOrdered');
          if (
            kind === 'listUnordered'
              ? !containerState.marker || code === containerState.marker
              : asciiDigit(code)
          ) {
            if (isNew && refuse(kind)) return nok(code);
            if (!containerState.type) {
              const depth = (state.lineListDepth.get(point.line) ?? 0) + 1;
              if (depth > MAX_LIST_DEPTH) return nok(code);
              state.listDepths.set(containerState, depth);
              containerState.type = kind;
              effects.enter(kind, { _container: true });
            }
            if (kind === 'listUnordered') {
              effects.enter('listItemPrefix');
              return code === 42 || code === 45
                ? mayBeRule(state, point.offset)
                  ? effects.check(ruleCheck, nok, atMarker)(code)
                  : atMarker(code)
                : atMarker(code);
            }
            if (!interrupting || code === 49 || (oneInList && code === 48)) {
              effects.enter('listItemPrefix');
              effects.enter('listItemValue');
              return inside(code);
            }
          }
          return nok(code);
        }

        function inside(code: Code): State | undefined {
          if (asciiDigit(code) && ++size < 10) {
            effects.consume(code);
            return inside;
          }
          if (
            (!interrupting || size < 2 || oneInList) &&
            (containerState.marker ? code === containerState.marker : code === 41 || code === 46)
          ) {
            effects.exit('listItemValue');
            return atMarker(code);
          }
          return nok(code);
        }

        function atMarker(code: Code): State | undefined {
          effects.enter('listItemMarker');
          effects.consume(code);
          effects.exit('listItemMarker');
          containerState.marker = containerState.marker || code;
          return effects.check(
            blankLine,
            interrupting ? nok : onBlank,
            effects.attempt(prefixWhitespace, endOfPrefix, otherPrefix),
          );
        }

        function onBlank(code: Code): State | undefined {
          containerState.initialBlankLine = true;
          initialSize += 1;
          return endOfPrefix(code);
        }

        function otherPrefix(code: Code): State | undefined {
          if (markdownSpace(code)) {
            effects.enter('listItemPrefixWhitespace');
            effects.consume(code);
            effects.exit('listItemPrefixWhitespace');
            return endOfPrefix;
          }
          return nok(code);
        }

        function endOfPrefix(code: Code): State | undefined {
          containerState.size =
            initialSize + self.sliceSerialize(effects.exit('listItemPrefix'), true).length;
          recordList(state, point.line, point.offset);
          recordListDepth(state, point.line, state.listDepths.get(containerState));
          if (isNew) recordOpened(state, point, 'list');
          return ok(code);
        }
      };
    }

    function tokenizeContinuation(
      this: TokenizeContext,
      effects: Effects,
      ok: State,
      nok: State,
    ): State {
      const self = this;
      const containerState = self.containerState ?? {};
      const line = self.now().line;
      containerState._closeFlow = undefined;
      return effects.check(blankLine, onBlank, notBlank);

      function continued(code: Code): State | undefined {
        recordList(state, line, null);
        recordListDepth(state, line, state.listDepths.get(containerState));
        recordContinued(state, line);
        return ok(code);
      }

      /** A new item of the same list. Rule D6: the divs of the item before it close. */
      function replaced(code: Code): State | undefined {
        recordReplaced(state, line);
        return ok(code);
      }

      function onBlank(code: Code): State | undefined {
        containerState.furtherBlankLines =
          containerState.furtherBlankLines || containerState.initialBlankLine;
        return factorySpace(
          effects,
          continued,
          'listItemIndent',
          (containerState.size ?? 0) + 1,
        )(code);
      }

      function notBlank(code: Code): State | undefined {
        if (containerState.furtherBlankLines || !markdownSpace(code)) {
          containerState.furtherBlankLines = undefined;
          containerState.initialBlankLine = undefined;
          return notInCurrentItem(code);
        }
        containerState.furtherBlankLines = undefined;
        containerState.initialBlankLine = undefined;
        return effects.attempt(indent, continued, notInCurrentItem)(code);
      }

      function notInCurrentItem(code: Code): State | undefined {
        containerState._closeFlow = true;
        self.interrupt = undefined;
        return factorySpace(
          effects,
          effects.attempt(listStart, replaced, nok),
          'linePrefix',
          4,
        )(code);
      }
    }

    function tokenizeIndent(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
      const self = this;
      const size = self.containerState?.size ?? 0;
      return factorySpace(effects, afterPrefix, 'listItemIndent', size + 1);
      function afterPrefix(code: Code): State | undefined {
        const tail = self.events[self.events.length - 1];
        return tail &&
          tail[1].type === 'listItemIndent' &&
          tail[2].sliceSerialize(tail[1], true).length === size
          ? ok(code)
          : nok(code);
      }
    }

    function tokenizePrefixWhitespace(
      this: TokenizeContext,
      effects: Effects,
      ok: State,
      nok: State,
    ): State {
      const self = this;
      return factorySpace(effects, afterPrefix, 'listItemPrefixWhitespace', 4 + 1);
      function afterPrefix(code: Code): State | undefined {
        const tail = self.events[self.events.length - 1];
        return !markdownSpace(code) && tail && tail[1].type === 'listItemPrefixWhitespace'
          ? ok(code)
          : nok(code);
      }
    }
  }
}

/** The kind of the info text of a fence (rule B11). */
/** A title of a reference definition: in quotes, or in parentheses with no line end. */
const DEFINITION_TITLE = /^(?:"[^"\\\n]*"|'[^'\\\n]*'|\([^()\\\n]*\))/;

/**
 * Scan a Pandoc reference definition on one line (Pandoc `referenceKey`, rule B22). The line has a
 * label, ":", and a destination with spaces or with an attribute block. Gives null for other text,
 * and for text that the scan cannot read with certainty. Then the line stays text.
 */
export function scanLenientDefinition(line: string): { label: string } | null {
  const label = /^\[((?:[^[\]\\]|\\.){1,999})\]:/.exec(line);
  if (!label?.[1] || label[1].startsWith('^') || isBlankLine(label[1])) return null;
  if (parseBracketedGroup(`[${label[1]}]`) !== null) return null;
  let at = label[0].length;
  const skip = (): void => {
    while (line[at] === ' ' || line[at] === '\t') at += 1;
  };
  skip();
  let words = 0;
  if (line[at] === '<') {
    const close = /^<[^<>\\\n]*>/.exec(line.slice(at));
    if (!close) return null;
    at += close[0].length;
    words = 1;
  } else {
    for (;;) {
      skip();
      const char = line[at];
      if (char === undefined || char === '"' || char === "'" || char === '(' || char === '{') break;
      if (char === '[' || char === '\\' || char === '&' || char === '<') return null;
      while (line[at] !== undefined && line[at] !== ' ' && line[at] !== '\t') at += 1;
      words += 1;
    }
  }
  if (words === 0) return null;
  skip();
  const title = DEFINITION_TITLE.exec(line.slice(at));
  if (title) at += title[0].length;
  else if (line[at] === '"' || line[at] === "'" || line[at] === '(') return null;
  skip();
  let attributes = false;
  if (line[at] === '{') {
    const scan = scanAttributes(line, at);
    if (!scan?.attributes) return null;
    at = scan.end;
    attributes = true;
  }
  if (!isBlankLine(line.slice(at))) return null;
  // CommonMark reads a destination with no spaces and no attribute block.
  if (words === 1 && !attributes) return null;
  return { label: label[1] };
}

export function fenceInfoKind(info: string): 'code' | 'attributes' | 'none' {
  const text = trimChars(info, ' \t');
  if (text === '' || /^[^\s`{}]+$/.test(text)) return 'code';
  const brace = text.indexOf('{');
  if (brace < 0) return 'none';
  const word = trimChars(text.slice(0, brace), ' \t');
  if (word !== '' && !/^[^\s`{}]+$/.test(word)) return 'none';
  const scan = scanAttributes(text, brace);
  if (!scan || scan.end !== text.length) return 'none';
  return 'attributes';
}

/** The language of the info text of a fence of the kind `code`. */
export function fenceLanguage(info: string): string | null {
  const text = trimChars(info, ' \t');
  return text === '' ? null : text;
}
