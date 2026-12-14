// Inline math and display math text constructs (docs/M2-DESIGN.md Section 7.5).
//
// The rules are the rules of `math-grammar.ts` on a stream. The constructs read the codes one by
// one, because the text of a paragraph continues on the next line after the container prefix.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import type { Code, Construct, State, TokenizeContext } from 'micromark-util-types';
import { MAX_MATH_GROUP_DEPTH, trimMath } from './math-grammar.js';
import type { ParseState } from './state.js';
import {
  DataWriter,
  isAsciiDigitCode,
  isWhitespaceCode,
  markdownLineEnding,
  markdownSpace,
} from './stream.js';

const DOLLAR = 36;
const PERCENT = 37;
const BACKSLASH = 92;
const LEFT_BRACE = 123;
const RIGHT_BRACE = 125;

/** Make the math constructs: display math first, then inline math (rule X9). */
export function createMath(state: ParseState): { display: Construct; inline: Construct } {
  return { display: make(state, true), inline: make(state, false) };
}

function make(state: ParseState, display: boolean): Construct {
  const type = display ? 'pandocDisplayMath' : 'pandocInlineMath';
  return { name: type, tokenize };

  function tokenize(
    this: TokenizeContext,
    effects: Parameters<Construct['tokenize']>[0],
    ok: State,
    nok: State,
  ): State {
    const self = this;
    const data = new DataWriter(effects, 'pandocMathData');
    let startKey = 0;
    let units = 0;
    /** The offsets of the open brace groups. */
    const groups: number[] = [];
    return start;

    function fail(code: Code): State | undefined {
      state.mathFail.add(startKey);
      return nok(code);
    }

    function failGroups(code: Code): State | undefined {
      for (const offset of groups) state.braceEnd.set(offset, -1);
      return fail(code);
    }

    function start(code: Code): State | undefined {
      if (code !== DOLLAR) return nok(code);
      const offset = self.now().offset;
      startKey = offset * 2 + (display ? 1 : 0);
      if (state.mathFail.has(startKey)) return nok(code);
      if (display && state.source.charCodeAt(offset + 1) !== DOLLAR) return nok(code);
      effects.enter(type);
      effects.enter('pandocMathMarker');
      effects.consume(code);
      return display ? second : afterOpen;
    }

    function second(code: Code): State | undefined {
      effects.consume(code);
      return afterOpen;
    }

    function afterOpen(code: Code): State | undefined {
      effects.exit('pandocMathMarker');
      if (code === null) return fail(code);
      if (!display && isWhitespaceCode(code)) return fail(code);
      // The content does not start with the closing delimiter (Pandoc `many1Till`).
      if (code === DOLLAR) {
        const offset = self.now().offset;
        if (!display || state.source.charCodeAt(offset + 1) === DOLLAR) return fail(code);
      }
      return content(code);
    }

    function content(code: Code): State | undefined {
      if (code === null) return fail(code);
      if (code === DOLLAR && units > 0) {
        if (!display) {
          data.close();
          effects.enter('pandocMathMarker');
          effects.consume(code);
          effects.exit('pandocMathMarker');
          return afterInlineClose;
        }
        if (state.source.charCodeAt(self.now().offset + 1) === DOLLAR) {
          data.close();
          effects.enter('pandocMathMarker');
          effects.consume(code);
          return closeDisplay;
        }
      }
      units += 1;
      if (code === PERCENT) return comment(code, content);
      if (code === LEFT_BRACE) return groupStart(code);
      if (code === BACKSLASH) {
        data.consume(code);
        return escaped(content);
      }
      if (markdownSpace(code)) {
        data.consume(code);
        return spaces;
      }
      if (markdownLineEnding(code)) {
        data.lineEnding(code);
        return afterLineEnding;
      }
      data.consume(code);
      return content;
    }

    function closeDisplay(code: Code): State | undefined {
      effects.consume(code);
      effects.exit('pandocMathMarker');
      effects.exit(type);
      return ok;
    }

    function afterInlineClose(code: Code): State | undefined {
      if (isAsciiDigitCode(code)) return fail(code);
      effects.exit(type);
      return ok(code);
    }

    function spaces(code: Code): State | undefined {
      if (markdownSpace(code)) {
        data.consume(code);
        return spaces;
      }
      if (!display && code === DOLLAR) return fail(code);
      return content(code);
    }

    function afterLineEnding(code: Code): State | undefined {
      if (!display && code === DOLLAR) return fail(code);
      return content(code);
    }

    /** "\" and the next character are one unit (rule X4). */
    function escaped(next: State): State {
      return function (code: Code): State | undefined {
        if (code === null) return fail(code);
        data.consume(code);
        return next;
      };
    }

    /** "%" starts a comment to the line end (rule X6). */
    function comment(code: Code, next: State): State | undefined {
      const line = self.now().line;
      if (state.commentFailLine.has(line)) return failGroups(code);
      data.consume(code);
      return inComment;

      function inComment(code: Code): State | undefined {
        if (code === null) {
          state.commentFailLine.add(line);
          return failGroups(code);
        }
        data.consume(code);
        return markdownLineEnding(code) ? next : inComment;
      }
    }

    /** A brace group (rule X5). A "$" in a group does not close. */
    function groupStart(code: Code): State | undefined {
      const offset = self.now().offset;
      if (state.braceEnd.get(offset) === -1) return failGroups(code);
      groups.push(offset);
      if (groups.length > MAX_MATH_GROUP_DEPTH) return fail(code);
      data.consume(code);
      return group;
    }

    function group(code: Code): State | undefined {
      if (code === null) return failGroups(code);
      if (code === PERCENT) return comment(code, group);
      if (code === BACKSLASH) {
        data.consume(code);
        return escaped(group);
      }
      if (code === LEFT_BRACE) return groupStart(code);
      if (code === RIGHT_BRACE) {
        data.consume(code);
        const open = groups.pop();
        if (open !== undefined) state.braceEnd.set(open, self.now().offset);
        return groups.length === 0 ? content : group;
      }
      data.consume(code);
      return group;
    }
  }
}

/** The value of a math token: the text between the delimiters, trimmed (rule X7). */
export function mathValue(source: string, display: boolean): string {
  const size = display ? 2 : 1;
  return trimMath(source.slice(size, source.length - size));
}
