// Wrapped CommonMark constructs (docs/M2-DESIGN.md Section 7.3, rules B1 to B14, B22, F3, M4
// and M5).
//
// A wrapped construct has a new name and a guard. The extension disables the original construct
// by name. The list construct and the block quote continuation are copies of the micromark code,
// because the originals refer to the disabled constructs directly.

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
import { factorySpace } from 'micromark-factory-space';
import { asciiDigit, markdownSpace } from 'micromark-util-character';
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
import { parseBracketedGroup } from './citation-grammar.js';
import { htmlTagAt, isPandocBlockTag } from './raw.js';
import { scanMath } from './math-grammar.js';
import { hasFenceCandidate, lineIndexAt, restOfLineAt, type ParseState } from './state.js';

/** The names of the CommonMark constructs that the extension replaces. */
export const DISABLED_CONSTRUCTS = [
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
    return tokenizer;
  };
}

/**
 * True if the flow of the document has an open paragraph. Use this in a container construct,
 * when `this.interrupt` is not set: then the line can be a lazy line of the paragraph.
 */
/**
 * True if a container construct interrupts a paragraph. The document sets `this.interrupt` if the
 * flow has a current construct. After indented code, the flow has a construct but no paragraph.
 */
function interruptsParagraph(context: TokenizeContext, state: ParseState): boolean {
  return Boolean(context.interrupt) && flowHasOpenParagraph(context, state);
}

function flowHasOpenParagraph(context: TokenizeContext, state: ParseState): boolean {
  const events = context.events;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event && event[1].type === 'chunkFlow') {
      const tokenizer = event[1]._tokenizer;
      if (!tokenizer || state.closedFlows.has(tokenizer)) return false;
      return tokenizer.currentConstruct === content;
    }
  }
  return false;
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
function inListItem(state: ParseState, line: number, offset: number): boolean {
  const record = state.listLines.get(line);
  return record !== undefined && (record.continued || record.opened.some((at) => at < offset));
}

/**
 * The line (1-based) where the open paragraph of the flow starts, or 0. The paragraph can have
 * lazy lines, which are not in the list item.
 */
function openParagraphStartLine(context: TokenizeContext): number {
  const events = context.events;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event && event[1].type === 'chunkFlow') {
      const flowEvents = event[1]._tokenizer?.events ?? [];
      for (let at = flowEvents.length - 1; at >= 0; at -= 1) {
        const flowEvent = flowEvents[at];
        if (flowEvent?.[0] === 'enter' && flowEvent[1].type === 'content') return flowEvent[1].start.line;
      }
      return 0;
    }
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
        if (flowEvent?.[0] === 'enter' && flowEvent[1].type === 'content') return flowEvent[1].start.offset;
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
 */
export function insideOpenInline(context: TokenizeContext, state: ParseState): boolean {
  if (!context.interrupt) return false;
  const start = openParagraphStart(context, state);
  if (start < 0) return false;
  const lineStart = state.lineStarts[lineIndexAt(state, context.now().offset)] ?? 0;
  let scan = state.inlineScan;
  if (scan.start !== start || lineStart < scan.last) {
    scan = { start, at: start, last: lineStart };
    state.inlineScan = scan;
  }
  scan.last = lineStart;
  const source = state.source;
  while (scan.at < lineStart) {
    const char = source[scan.at];
    if (char === '\\') {
      scan.at += 2;
      continue;
    }
    if (char === '`') {
      scan.at = codeSpanEnd(state, scan.at);
      continue;
    }
    if (char === '$') {
      const math = scanMath(source, scan.at, source.length, state.paragraphMath);
      scan.at = math ? math.end : scan.at + 1;
      continue;
    }
    scan.at += 1;
  }
  return scan.at > lineStart;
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
      const start = blockQuote.tokenize.call(self, effects, ok, nok);
      return function guard(code: Code): State | undefined {
        if (flowHasOpenParagraph(self, state)) return nok(code);
        return start(code);
      };
    },
    continuation: {
      tokenize(effects, ok, nok) {
        return function contStart(code: Code): State | undefined {
          if (markdownSpace(code)) {
            return factorySpace(effects, contBefore, 'linePrefix', 4)(code);
          }
          return contBefore(code);
        };
        function contBefore(code: Code): State | undefined {
          return effects.attempt(quoteItem, ok, nok)(code);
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
  const rule = guarded(thematicBreak, 'pandocThematicBreak', (context) => Boolean(context.interrupt));
  // The list construct checks for a thematic break with no guard, as micromark does.
  const ruleCheck: Construct = { name: 'pandocThematicBreakCheck', tokenize: thematicBreak.tokenize };

  // Setext heading (rule B3): only after a paragraph of one line.
  const setext = guarded(setextUnderline, 'pandocSetextUnderline', (context) => {
    const events = context.events;
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event && event[0] === 'enter' && event[1].type === 'content') {
        return context.now().line - event[1].start.line > 1;
      }
    }
    return false;
  });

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
        if (kind === 'attributes') state.rawBlockReasons.set(point.offset, 'fenced-code-attributes');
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

  // HTML block (rules B1 and B14): it interrupts a paragraph only with a Pandoc block tag.
  const html = guarded(htmlFlow, 'pandocHtmlFlow', (context) => {
    if (!context.interrupt) return false;
    const offset = context.now().offset;
    const tag = htmlTagAt(restOfLineAt(state, offset));
    return !tag || !isPandocBlockTag(tag) || !tagCloses(state, offset) || insideOpenInline(context, state);
  });

  // Reference definition (rule B22): a citation group label is not a definition.
  const reference = guarded(definition, 'pandocDefinition', (context) => {
    const offset = context.now().offset;
    const line = restOfLineAt(state, offset);
    const close = line.indexOf(']:');
    if (close < 0) return false;
    return parseBracketedGroup(line.slice(0, close + 1)) !== null;
  });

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
      const line = self.now().line;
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
            return ok(code);
          },
          nok,
        );
      },
    },
  };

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
      35: [heading],
      42: [rule],
      45: [setext, rule],
      60: [html],
      61: [setext],
      95: [rule],
      96: [fenced],
      126: [fenced],
    },
    contentInitial: { 91: [reference] },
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
        return start;

        function refuse(kind: string): boolean {
          const inList = inListItem(state, point.line, point.offset);
          if (kind === 'listOrdered') {
            const match = /^\d{1,9}/.exec(restOfLineAt(state, point.offset));
            const number = match ? Number(match[0]) : 1;
            // Rule B9: in a list item, an ordered list starts at 1.
            if (inList && number !== 1) return true;
          }
          if (interrupting) return !inList || insideOpenInline(self, state);
          // A lazy line: a list marker ends the paragraph if the paragraph starts in a list item.
          if (flowHasOpenParagraph(self, state)) return !lineHadList(state, openParagraphStartLine(self));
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
              containerState.type = kind;
              effects.enter(kind, { _container: true });
            }
            if (kind === 'listUnordered') {
              effects.enter('listItemPrefix');
              return code === 42 || code === 45
                ? effects.check(ruleCheck, nok, atMarker)(code)
                : atMarker(code);
            }
            if (!interrupting || code === 49) {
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
            (!interrupting || size < 2) &&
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
        return ok(code);
      }

      function onBlank(code: Code): State | undefined {
        containerState.furtherBlankLines =
          containerState.furtherBlankLines || containerState.initialBlankLine;
        return factorySpace(effects, continued, 'listItemIndent', (containerState.size ?? 0) + 1)(
          code,
        );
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
        return factorySpace(effects, effects.attempt(listStart, ok, nok), 'linePrefix', 4)(code);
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
