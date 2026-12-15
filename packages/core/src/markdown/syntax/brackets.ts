// The bracket scanner of Pandoc `inBalancedBrackets` on a stream (rules C6, M6 and M7).
//
// Escapes, code spans, math, raw HTML and raw TeX are opaque units. The scanner records the match
// of each "[" that it passes in the memo of the parse state.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import { codeText, htmlText } from 'micromark-core-commonmark';
import type { Code, Construct, Effects, State, TokenizeContext } from 'micromark-util-types';
import { canStartCitationAt, scanCiteKey } from './citation-grammar.js';
import { inlineAttributes, inlineEndAt, type ParseState } from './state.js';
import { DataWriter, markdownLineEnding } from './stream.js';

const LEFT_BRACKET = 91;
const EXCLAMATION = 33;
const RIGHT_BRACKET = 93;
const BACKSLASH = 92;
const GRAVE = 96;
const DOLLAR = 36;
const LESS_THAN = 60;
const LEFT_PAREN = 40;
const RIGHT_PAREN = 41;
const LEFT_BRACE = 123;
const AT = 64;
const HYPHEN = 45;

/** The greatest bracket depth of a citation group candidate (rule M7). */
export const MAX_CITATION_DEPTH = 32;

/**
 * A code span after an escaped backtick. In "\`" and then "`a`", the code span is "a". The scanner
 * keeps the escape as data, thus the code span construct of micromark sees a backtick before it.
 * This construct clears the previous character, because the backtick before is not a part of a run.
 */
const codeTextAfterEscape: Construct = {
  name: 'pandocCodeTextAfterEscape',
  partial: true,
  tokenize(effects, ok, nok) {
    const start = codeText.tokenize.call(this, effects, ok, nok);
    return (code: Code): State | undefined => {
      this.previous = null;
      return start(code);
    };
  },
};

/** The constructs that are opaque in a bracket. Set by `syntax/index.ts` for each parse. */
export interface OpaqueConstructs {
  math: Construct[];
  tex: Construct;
}

/**
 * Make a state machine that reads a balanced "[" ... "]" at the current "[". It calls `onClose`
 * with the code after the "]", or `onFail` if there is no "]" in the paragraph.
 */
export function bracketScanner(
  context: TokenizeContext,
  effects: Effects,
  state: ParseState,
  opaque: OpaqueConstructs,
  onClose: State,
  onFail: State,
  maxDepth = Number.POSITIVE_INFINITY,
  keys = false,
): State {
  const data = new DataWriter(effects, 'pandocBracketData');
  const open: number[] = [];
  let keyRemaining = 0;
  // A citation list has its own memo, because a key can hide "$", "<" or "[" (rule C1).
  const memo = keys ? state.citeBracketEnd : state.bracketEnd;

  function fail(code: Code): State | undefined {
    data.close();
    for (const offset of open) memo.set(offset, -1);
    return onFail(code);
  }

  function inside(code: Code): State | undefined {
    if (code === null) return fail(code);
    if (markdownLineEnding(code)) {
      data.lineEnding(code);
      return inside;
    }
    if (code === LEFT_BRACKET) {
      const offset = context.now().offset;
      if (memo.get(offset) === -1) return fail(code);
      open.push(offset);
      if (open.length > maxDepth) {
        // Too deep: this is not a candidate. The open brackets can still close.
        data.close();
        return onFail(code);
      }
      data.consume(code);
      return inside;
    }
    if (code === RIGHT_BRACKET) {
      data.consume(code);
      const start = open.pop();
      if (start !== undefined) memo.set(start, context.now().offset);
      if (open.length === 0) {
        data.close();
        return onClose;
      }
      return inside;
    }
    if (code === BACKSLASH) {
      data.close();
      return effects.attempt(opaque.tex, inside, escape)(code);
    }
    if (code === GRAVE) {
      data.close();
      // The scanner reads a backtick run as one unit. Thus a backtick before is an escaped one.
      const construct = context.previous === GRAVE ? codeTextAfterEscape : codeText;
      return effects.attempt(construct, inside, backtickRun)(code);
    }
    if (code === DOLLAR) {
      data.close();
      return effects.attempt(opaque.math, inside, literal)(code);
    }
    if (code === LESS_THAN) {
      data.close();
      return effects.attempt(htmlText, inside, literal)(code);
    }
    if (keys && (code === AT || code === HYPHEN)) {
      // In a citation list, a key is one unit: `[@{a$}; @b]` has no math (Pandoc `citeKey`).
      const offset = context.now().offset;
      const key = canStartCitationAt(state.source, offset)
        ? scanCiteKey(state.source, offset, state.bracedKeyEnd)
        : null;
      if (key && key.end <= inlineEndAt(state, offset)) {
        keyRemaining = key.end - offset;
        return keyChars(code);
      }
    }
    data.consume(code);
    return inside;
  }

  function keyChars(code: Code): State | undefined {
    if (keyRemaining === 0) return inside(code);
    keyRemaining -= 1;
    data.consume(code);
    return keyChars;
  }

  function literal(code: Code): State | undefined {
    data.consume(code);
    return inside;
  }

  function escape(code: Code): State | undefined {
    data.consume(code);
    return escaped;
  }

  function escaped(code: Code): State | undefined {
    if (code === null || markdownLineEnding(code)) return inside(code);
    data.consume(code);
    return inside;
  }

  function backtickRun(code: Code): State | undefined {
    if (code === GRAVE) {
      data.consume(code);
      return backtickRun;
    }
    return inside(code);
  }

  return inside;
}

/** A partial construct: a balanced bracket "[" ... "]" (Pandoc `reference`, not a note marker). */
export function createReferenceCheck(state: ParseState, opaque: OpaqueConstructs): Construct {
  return {
    partial: true,
    tokenize(effects, ok, nok) {
      const self = this;
      return function start(code: Code): State | undefined {
        if (code !== LEFT_BRACKET) return nok(code);
        const offset = self.now().offset;
        if (isNoteMarkerAt(state.source, offset)) return nok(code);
        const end = state.bracketEnd.get(offset);
        if (end === -1) return nok(code);
        effects.enter('pandocData');
        return bracketScanner(self, effects, state, opaque, close, nok)(code);
      };
      function close(code: Code): State | undefined {
        effects.exit('pandocData');
        return ok(code);
      }
    },
  };
}

/** A partial construct: a link source "(" ... ")" with balanced parentheses (Pandoc `source`). */
export function createSourceCheck(state: ParseState): Construct {
  return {
    partial: true,
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects);
      const open: number[] = [];
      return start;

      function start(code: Code): State | undefined {
        if (code !== LEFT_PAREN) return nok(code);
        return inside(code);
      }

      function fail(code: Code): State | undefined {
        data.close();
        for (const offset of open) state.parenEnd.set(offset, -1);
        return nok(code);
      }

      function inside(code: Code): State | undefined {
        if (code === null) return fail(code);
        if (code === LEFT_PAREN) {
          const offset = self.now().offset;
          if (state.parenEnd.get(offset) === -1) return fail(code);
          open.push(offset);
          data.consume(code);
          return inside;
        }
        if (code === RIGHT_PAREN) {
          data.consume(code);
          const begin = open.pop();
          if (begin !== undefined) state.parenEnd.set(begin, self.now().offset);
          if (open.length === 0) {
            data.close();
            return ok;
          }
          return inside;
        }
        if (code === BACKSLASH) {
          data.consume(code);
          return escaped;
        }
        data.consume(code);
        return inside;
      }

      function escaped(code: Code): State | undefined {
        if (code === null || markdownLineEnding(code)) return inside(code);
        data.consume(code);
        return inside;
      }
    },
  };
}

/**
 * Rule I9: a note marker "[^label]" with no footnote definition is text. Pandoc never reads it as
 * the text of a link or an image. The construct at "[" makes the marker one data token. The
 * construct at "!" makes "!" text before a note marker. The footnote call construct comes first.
 */
export function createNoteMarkerText(state: ParseState): { bracket: Construct; bang: Construct } {
  const bracket: Construct = {
    name: 'pandocNoteMarkerText',
    tokenize(effects, ok, nok) {
      const self = this;
      let end = 0;
      return function start(code: Code): State | undefined {
        if (code !== LEFT_BRACKET) return nok(code);
        const offset = self.now().offset;
        if (!isNoteMarkerAt(state.source, offset)) return nok(code);
        end = state.source.indexOf(']', offset) + 1;
        if (end > inlineEndAt(state, offset)) return nok(code);
        effects.enter('data');
        return inside(code);
      };
      function inside(code: Code): State | undefined {
        if (code === null || self.now().offset >= end) {
          effects.exit('data');
          return ok(code);
        }
        effects.consume(code);
        return inside;
      }
    },
  };
  const bang: Construct = {
    name: 'pandocNoteMarkerBang',
    tokenize(effects, ok, nok) {
      const self = this;
      return function start(code: Code): State | undefined {
        if (code !== EXCLAMATION) return nok(code);
        if (!isNoteMarkerAt(state.source, self.now().offset + 1)) return nok(code);
        effects.enter('data');
        effects.consume(code);
        effects.exit('data');
        return ok;
      };
    },
  };
  return { bracket, bang };
}

/** True if text[index] starts a Pandoc note marker "[^label]" (Pandoc `noteMarker`). */
export function isNoteMarkerAt(text: string, index: number): boolean {
  if (text[index] !== '[' || text[index + 1] !== '^') return false;
  let at = index + 2;
  while (at < text.length) {
    const char = text[at];
    if (char === ']') return at > index + 2;
    if (char === '\r' || char === '\n' || char === '\t' || char === ' ') return false;
    if (char === '^' || char === '[') return false;
    at += 1;
  }
  return false;
}

/**
 * True if a valid attribute block starts at the offset (Pandoc `attributes`). The block can
 * continue on the next line of the inline text. A raw format (`{=html}`) is not an attribute block.
 */
export function attributesAt(state: ParseState, offset: number): boolean {
  return (
    state.source.charCodeAt(offset) === LEFT_BRACE &&
    (inlineAttributes(state, offset)?.attributes ?? null) !== null
  );
}
