// Raw inline text constructs (docs/M2-DESIGN.md Section 7.7): TeX commands, inline notes,
// superscript, subscript, strikeout, bracketed spans and attribute blocks. Also the escapes of
// rule I7 and of Pandoc `all_symbols_escapable`.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import type { Code, Construct, Point, State, TokenizeContext } from 'micromark-util-types';
import type { RawInlineReason } from '../types.js';
import { isMathLabel, scanAttributes, type AttributeBlock } from './attributes.js';
import { attributesAt, bracketScanner, isNoteMarkerAt, type OpaqueConstructs } from './brackets.js';
import { charAt, isLetter, isLetterOrDigit } from './chars.js';
import type { ParseState } from './state.js';
import { inlineAttributes, inlineEndAt, referenceFormStart } from './state.js';
import { DataWriter, markdownLineEnding, markdownSpace } from './stream.js';

const BACKSLASH = 92;
const CARET = 94;
const TILDE = 126;
const BACKTICK = 96;
const LEFT_BRACKET = 91;
const RIGHT_BRACKET = 93;
const LEFT_BRACE = 123;
const RIGHT_BRACE = 125;
const LEFT_PAREN = 40;

/** The end of a valid attribute block at `offset` on one line, or -1. */
export function attributesEndOnLine(state: ParseState, offset: number): number {
  const scan = scanAttributes(state.source, offset);
  if (!scan) return -1;
  if (scan.end > inlineEndAt(state, offset)) return -1;
  return scan.end;
}

/** Start a raw inline token and record its reason. */
function enterRaw(
  context: TokenizeContext,
  effects: Parameters<Construct['tokenize']>[0],
  state: ParseState,
  reason: RawInlineReason,
): void {
  state.rawInlineReasons.set(context.now().offset, reason);
  effects.enter('pandocRawInline');
}

/** The code of a virtual space: a tab is one tab code and zero or more virtual space codes. */
const VIRTUAL_SPACE = -1;

/**
 * Consume the codes up to the offset `end` into a data token. The codes must be on one line. The
 * offset counts characters, not codes: the virtual spaces of a tab have no offset of their own.
 */
function consumeTo(
  context: TokenizeContext,
  effects: Parameters<Construct['tokenize']>[0],
  end: number,
  next: State,
): State {
  const data = new DataWriter(effects);
  return function step(code: Code): State | undefined {
    if (code === null || (context.now().offset >= end && code !== VIRTUAL_SPACE)) {
      data.close();
      return next(code);
    }
    data.consume(code);
    return step;
  };
}

/**
 * Scan the content of "^x^" or "~x~" on the line (Pandoc `litBetweenNoSpace`). Returns the index
 * after the closing character, or -1.
 */
export function scanLiteralBetween(
  text: string,
  index: number,
  limit: number,
  delimiter: string,
): number {
  let at = index + 1;
  while (at < limit) {
    const char = text[at];
    if (char === delimiter) return at + 1;
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') return -1;
    if (char === '\\') {
      if (at + 1 >= limit) return -1;
      const next = text[at + 1];
      // Pandoc changes a tab to spaces first. Thus a tab after "\" gives unescaped spaces.
      if (next === '\n' || next === '\r' || next === '\t') return -1;
      at += 2;
      continue;
    }
    at += 1;
  }
  return -1;
}

/** The end of a code span that starts at `index` on the line, or -1. */
function codeSpanEnd(text: string, index: number, limit: number): number {
  let run = 0;
  while (text[index + run] === '`') run += 1;
  const close = text.indexOf('`'.repeat(run), index + run);
  return close >= 0 && close < limit ? close + run : -1;
}

export interface RawInlineConstructs {
  tex: Construct;
  escape: Construct;
  caret: Construct[];
  tilde: Construct[];
  span: Construct;
  attributes: Construct;
}

export function createRawInlines(
  state: ParseState,
  opaque: () => OpaqueConstructs,
): RawInlineConstructs {
  /** TeX: "\" and letters, an optional "*", then groups (Section 7.7). */
  const tex: Construct = {
    name: 'pandocTexInline',
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects);
      let nameLength = 0;
      let environment: string | null = null;
      let depth = 0;
      let beginAt = 0;
      let afterOptions = false;
      return start;

      function start(code: Code): State | undefined {
        if (code !== BACKSLASH) return nok(code);
        const offset = self.now().offset;
        const end = inlineEndAt(state, offset);
        let at = offset + 1;
        while (at < end) {
          const char = charAt(state.source, at);
          if (!isLetter(char)) break;
          at += char?.length ?? 1;
        }
        if (at === offset + 1) return nok(code);
        const name = state.source.slice(offset + 1, at);
        if (name === 'end') return nok(code);
        if (name === 'begin') {
          const match = /^\{([A-Za-z]+\*?)\}/.exec(state.source.slice(at, end));
          if (!match?.[1]) return nok(code);
          environment = match[1];
          beginAt = offset;
          if (state.rawFail.has(offset * 8 + 1)) return nok(code);
          if (lastEnvironmentEnd(state, environment) < offset) return nok(code);
        }
        if (state.source[at] === '*') at += 1;
        nameLength = at - offset;
        enterRaw(self, effects, state, 'tex-inline');
        return name_(code);
      }

      function name_(code: Code): State | undefined {
        if (nameLength === 0) return afterName(code);
        nameLength -= 1;
        data.consume(code);
        return name_;
      }

      function afterName(code: Code): State | undefined {
        if (environment !== null) return environmentBody(code);
        return options(code);
      }

      /**
       * The groups of a command (Pandoc `getRawCommand`): options "[...]", then arguments
       * "{...}". White space with line ends can come before an option. Spaces and tabs can come
       * before the first argument. After an option, line ends can also come before it. No white
       * space can come before the next arguments.
       */
      function options(code: Code): State | undefined {
        if (!couldStartGroup(code)) return done(code);
        return effects.attempt(texOption, afterOption, firstArgument)(code);
      }

      function afterOption(code: Code): State | undefined {
        afterOptions = true;
        return options(code);
      }

      function firstArgument(code: Code): State | undefined {
        if (!couldStartGroup(code)) return done(code);
        return effects.attempt(
          afterOptions ? texArgumentAfterOption : texFirstArgument,
          nextArgument,
          done,
        )(code);
      }

      function nextArgument(code: Code): State | undefined {
        if (code !== LEFT_BRACE) return done(code);
        return effects.attempt(texNextArgument, nextArgument, done)(code);
      }

      function done(code: Code): State | undefined {
        data.close();
        effects.exit('pandocRawInline');
        return ok(code);
      }

      // An environment: read to the matching "\end{name}" in the paragraph.
      function environmentBody(code: Code): State | undefined {
        if (code === null) {
          state.rawFail.add(beginAt * 8 + 1);
          return nok(code);
        }
        if (code === BACKSLASH) {
          const offset = self.now().offset;
          const name = environment ?? '';
          if (state.source.startsWith(`\\begin{${name}}`, offset)) depth += 1;
          const end = `\\end{${name}}`;
          if (state.source.startsWith(end, offset)) {
            if (depth === 0) {
              data.close();
              return consumeTo(self, effects, offset + end.length, done)(code);
            }
            depth -= 1;
          }
          data.consume(code);
          return environmentEscape;
        }
        data.consume(code);
        return environmentBody;
      }

      function environmentEscape(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) return environmentBody(code);
        data.consume(code);
        return environmentBody;
      }
    },
  };

  /**
   * A TeX group with balanced braces: "[...]" (`open` is "[") or "{...}" (`open` is "{"). Before
   * the group can come spaces and tabs (`spaces`), and also line ends (`lineEnds`).
   */
  function texGroup(open: '[' | '{', spaces: boolean, lineEnds: boolean): Construct {
    return {
      partial: true,
      tokenize(effects, ok, nok) {
        const self = this;
        const data = new DataWriter(effects);
        const braces: number[] = [];
        const bracket = open === '[';
        let start = 0;
        return before;

        function before(code: Code): State | undefined {
          if ((spaces && markdownSpace(code)) || (lineEnds && markdownLineEnding(code))) {
            data.consume(code);
            return before;
          }
          start = self.now().offset;
          if (state.rawFail.has(start * 8 + 2)) return nok(code);
          if (bracket && code === LEFT_BRACKET) {
            data.consume(code);
            return inside;
          }
          if (!bracket && code === LEFT_BRACE) return inside(code);
          return nok(code);
        }

        function fail(code: Code): State | undefined {
          state.rawFail.add(start * 8 + 2);
          for (const offset of braces) state.rawFail.add(offset * 8 + 2);
          return nok(code);
        }

        function inside(code: Code): State | undefined {
          if (code === null) return fail(code);
          if (code === BACKSLASH) {
            data.consume(code);
            return escaped;
          }
          if (code === LEFT_BRACE) {
            braces.push(self.now().offset);
            data.consume(code);
            return inside;
          }
          if (code === RIGHT_BRACE) {
            data.consume(code);
            braces.pop();
            if (braces.length === 0 && !bracket) return close;
            return inside;
          }
          if (code === RIGHT_BRACKET && bracket && braces.length === 0) {
            data.consume(code);
            return close;
          }
          data.consume(code);
          return inside;
        }

        function escaped(code: Code): State | undefined {
          if (code === null) return fail(code);
          data.consume(code);
          return inside;
        }

        function close(code: Code): State | undefined {
          data.close();
          return ok(code);
        }
      },
    };
  }

  const texOption = texGroup('[', true, true);
  const texFirstArgument = texGroup('{', true, false);
  const texArgumentAfterOption = texGroup('{', true, true);
  const texNextArgument = texGroup('{', false, false);

  /** True if a code can start the white space before a group, or the group. */
  function couldStartGroup(code: Code): boolean {
    return (
      code === LEFT_BRACE ||
      code === LEFT_BRACKET ||
      markdownSpace(code) ||
      markdownLineEnding(code)
    );
  }

  /** "\ " gives U+00A0 (rule I7). "\" and a symbol that is not ASCII gives the symbol. */
  const escape: Construct = {
    name: 'pandocEscape',
    tokenize(effects, ok, nok) {
      const self = this;
      let type: 'pandocNonBreakingSpace' | 'pandocEscape' = 'pandocEscape';
      return start;

      function start(code: Code): State | undefined {
        if (code !== BACKSLASH) return nok(code);
        const offset = self.now().offset;
        // Rule T6: in a table cell, the text stops at the end of the cell, before the padding.
        if (offset + 1 >= inlineEndAt(state, offset)) return nok(code);
        const next = charAt(state.source, offset + 1);
        if (next === undefined) return nok(code);
        if (next === ' ') type = 'pandocNonBreakingSpace';
        else if (next.charCodeAt(0) < 128 || isLetterOrDigit(next) || /\s/u.test(next)) {
          return nok(code);
        }
        effects.enter(type);
        effects.consume(code);
        return second(next.length);
      }

      function second(count: number): State {
        let remaining = count;
        return function step(code: Code): State | undefined {
          effects.consume(code);
          remaining -= 1;
          if (remaining > 0) return step;
          effects.exit(type);
          return ok;
        };
      }
    },
  };

  /** "^[text]" (rule F8). */
  const inlineNote: Construct = {
    name: 'pandocInlineNote',
    tokenize(effects, ok, nok) {
      const self = this;
      let start = 0;
      return begin;

      function begin(code: Code): State | undefined {
        if (code !== CARET) return nok(code);
        start = self.now().offset;
        if (state.source.charCodeAt(start + 1) !== LEFT_BRACKET) return nok(code);
        if (state.rawFail.has(start * 8 + 3) || state.bracketEnd.get(start + 1) === -1) {
          return nok(code);
        }
        enterRaw(self, effects, state, 'inline-note');
        effects.enter('pandocData');
        effects.consume(code);
        effects.exit('pandocData');
        return bracketScanner(self, effects, state, opaque(), close, fail);
      }

      function fail(code: Code): State | undefined {
        state.rawFail.add(start * 8 + 3);
        return nok(code);
      }

      function close(code: Code): State | undefined {
        if (code === LEFT_PAREN || code === LEFT_BRACKET) return fail(code);
        if (code === LEFT_BRACE && attributesAt(state, self.now().offset)) return fail(code);
        effects.exit('pandocRawInline');
        return ok(code);
      }
    },
  };

  /** "^x^" and "~x~", on one line. */
  function literalBetween(delimiter: '^' | '~', reason: RawInlineReason): Construct {
    return {
      name: reason === 'superscript' ? 'pandocSuperscript' : 'pandocSubscript',
      tokenize(effects, ok, nok) {
        const self = this;
        return function start(code: Code): State | undefined {
          const offset = self.now().offset;
          if (state.source[offset] !== delimiter) return nok(code);
          const end = scanLiteralBetween(
            state.source,
            offset,
            inlineEndAt(state, offset),
            delimiter,
          );
          if (end < 0) return nok(code);
          enterRaw(self, effects, state, reason);
          return consumeTo(self, effects, end, close)(code);
        };
        function close(code: Code): State | undefined {
          effects.exit('pandocRawInline');
          return ok(code);
        }
      },
    };
  }

  /**
   * "~~x~~" (Pandoc `strikeout`). The content can continue on the next lines of the paragraph. The
   * closer must not follow white space or a hard line break with spaces. A code span on one line
   * hides a closer.
   */
  const strikeout: Construct = {
    name: 'pandocStrikeout',
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects);
      let start = 0;
      // The content before the current code: a character, white space, a line end, or a hard
      // line break with two or more spaces.
      let last: 'char' | 'white' | 'line' | 'hard' = 'char';
      let spaces = 0;
      return begin;

      function begin(code: Code): State | undefined {
        if (code !== TILDE) return nok(code);
        start = self.now().offset;
        const first = state.source[start + 2];
        if (
          state.source[start + 1] !== '~' ||
          first === undefined ||
          first === '~' ||
          /\s/u.test(first)
        ) {
          return nok(code);
        }
        const fail = state.strikeoutFail;
        if (start > fail.start && start < fail.end) return nok(code);
        enterRaw(self, effects, state, 'strikeout');
        effects.enter('pandocData');
        effects.consume(code);
        return second;
      }

      function second(code: Code): State | undefined {
        effects.consume(code);
        effects.exit('pandocData');
        return content;
      }

      function content(code: Code): State | undefined {
        if (code === null) {
          state.strikeoutFail = { start, end: self.now().offset };
          data.close();
          return nok(code);
        }
        if (markdownLineEnding(code)) {
          last = spaces >= 2 ? 'hard' : 'line';
          spaces = 0;
          data.consume(code);
          return content;
        }
        if (markdownSpace(code) || code === VIRTUAL_SPACE) {
          if (last === 'char' || last === 'white') {
            last = 'white';
            if (code !== VIRTUAL_SPACE) spaces += 1;
          }
          data.consume(code);
          return content;
        }
        const offset = self.now().offset;
        if (code === TILDE && state.source[offset + 1] === '~') {
          if (last === 'white' || last === 'hard') return nok(code);
          data.close();
          effects.enter('pandocData');
          effects.consume(code);
          return closeSecond;
        }
        last = 'char';
        spaces = 0;
        if (code === BACKSLASH) {
          data.consume(code);
          return escaped;
        }
        if (code === BACKTICK) {
          const end = codeSpanEnd(state.source, offset, inlineEndAt(state, offset));
          if (end >= 0) {
            data.close();
            return consumeTo(self, effects, end, content)(code);
          }
        }
        data.consume(code);
        return content;
      }

      /** The character after "\". A line end after "\" is a hard line break. */
      function escaped(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) return content(code);
        data.consume(code);
        return content;
      }

      function closeSecond(code: Code): State | undefined {
        effects.consume(code);
        effects.exit('pandocData');
        effects.exit('pandocRawInline');
        return ok;
      }
    },
  };

  /**
   * "[text]{attributes}" with an attribute block of rule AT10 (two or more ID items) or a raw
   * format (`{=html}`). These keep the M2a raw node `bracketed-span` (step P18). The construct
   * `span.ts` reads the other spans.
   */
  const span: Construct = {
    name: 'pandocBracketedSpan',
    tokenize(effects, ok, nok) {
      const self = this;
      let start: Point;
      let blockEnd = 0;
      return begin;

      function begin(code: Code): State | undefined {
        if (code !== LEFT_BRACKET) return nok(code);
        start = self.now();
        const end = state.bracketEnd.get(start.offset);
        if (end === -1 || state.rawFail.has(start.offset * 8 + 4)) return nok(code);
        if (isNoteMarkerAt(state.source, start.offset)) return nok(code);
        // Rule SP7: the second label of a reference link form. The construct of span.ts reads it.
        if (referenceFormStart(state, start.offset)) return nok(code);
        // With a known match, the character after the "]" decides at once.
        if (end !== undefined && !rawSpanAttributes(end)) return fail(code);
        enterRaw(self, effects, state, 'bracketed-span');
        return bracketScanner(self, effects, state, opaque(), close, fail)(code);
      }

      function fail(code: Code): State | undefined {
        state.rawFail.add(start.offset * 8 + 4);
        return nok(code);
      }

      function close(code: Code): State | undefined {
        if (code !== LEFT_BRACE) return fail(code);
        const block = rawSpanAttributes(self.now().offset);
        if (!block) return fail(code);
        blockEnd = block.end;
        return consumeTo(self, effects, block.end, done)(code);
      }

      function done(code: Code): State | undefined {
        // The next line of the attribute block can be outside the inline text.
        if (self.now().offset < blockEnd) return fail(code);
        effects.exit('pandocRawInline');
        return ok(code);
      }

      /** The attribute block at `offset` if it keeps the raw node, else null. */
      function rawSpanAttributes(offset: number): AttributeBlock | null {
        if (state.source.charCodeAt(offset) !== LEFT_BRACE) return null;
        const block = inlineAttributes(state, offset);
        if (!block || (block.rawFormat === null && block.idItems < 2)) return null;
        return block;
      }
    },
  };

  /**
   * An attribute block after a code span, a link, an image, an autolink or display math, or at
   * the end of a heading. The post-pass decides the raw node.
   */
  const attributes: Construct = {
    name: 'pandocAttributes',
    tokenize(effects, ok, nok) {
      const self = this;
      return function start(code: Code): State | undefined {
        if (code !== LEFT_BRACE) return nok(code);
        const offset = self.now().offset;
        const end = attributesEndOnLine(state, offset);
        if (end < 0) return nok(code);
        if (
          !afterMergeable(self) &&
          !atHeadingEnd(state, self, end) &&
          !(isMathLabel(state.source.slice(offset, end)) && afterMathLineEnd(self))
        )
          return nok(code);
        effects.enter('pandocAttributes');
        return consumeTo(self, effects, end, close)(code);
      };
      function close(code: Code): State | undefined {
        effects.exit('pandocAttributes');
        return ok(code);
      }
    },
  };

  return {
    tex,
    escape,
    caret: [inlineNote, literalBetween('^', 'superscript')],
    tilde: [strikeout, literalBetween('~', 'subscript')],
    span,
    attributes,
  };
}

const MERGEABLE = new Set(['codeText', 'link', 'image', 'autolink', 'pandocDisplayMath']);

function afterMergeable(context: TokenizeContext): boolean {
  const events = context.events;
  const last = events[events.length - 1];
  if (!last || last[0] !== 'exit') return false;
  if (MERGEABLE.has(last[1].type)) return true;
  // Display math, then spaces.
  if (last[1].type === 'data' && /^[ \t]+$/.test(context.sliceSerialize(last[1]))) {
    const before = events[events.length - 3];
    return before !== undefined && before[0] === 'exit' && before[1].type === 'pandocDisplayMath';
  }
  return false;
}

/**
 * Rule MA1 (docs/M2B-DESIGN.md): display math, then white space with one line end. Step P16 makes
 * the label. A hard break before the line end makes text in step P16.
 */
function afterMathLineEnd(context: TokenizeContext): boolean {
  const events = context.events;
  let lineEnds = 0;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event) return false;
    const type = event[1].type;
    if (type === 'pandocDisplayMath') return event[0] === 'exit' && lineEnds === 1;
    if (type === 'lineEnding') {
      if (event[0] === 'exit') lineEnds += 1;
      if (lineEnds > 1) return false;
      continue;
    }
    if (type === 'linePrefix' || type === 'lineSuffix') continue;
    if (type === 'data' && /^[ \t]+$/.test(context.sliceSerialize(event[1]))) continue;
    return false;
  }
  return false;
}

/** The offset of the last "\end{name}" in the text, or -1 (a memo for each name). */
function lastEnvironmentEnd(state: ParseState, name: string): number {
  let value = state.environmentEnds.get(name);
  if (value === undefined) {
    value = state.source.lastIndexOf(`\\end{${name}}`);
    state.environmentEnds.set(name, value);
  }
  return value;
}

/**
 * True if the attribute block ends a heading line. Only spaces and tabs can follow it. Pandoc reads
 * a closing `#` run only before the attribute block: `## a {#b} ##` is text.
 */
function atHeadingEnd(state: ParseState, context: TokenizeContext, end: number): boolean {
  if (!state.headingLines.has(context.now().line)) return false;
  const rest = state.source.slice(end, inlineEndAt(state, end));
  return /^[ \t]*$/.test(rest);
}
