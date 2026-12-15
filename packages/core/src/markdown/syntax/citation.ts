// The citation group and textual citation text constructs (docs/M2-DESIGN.md Section 7.4).

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';
import type { Code, Construct, Point, State } from 'micromark-util-types';
import {
  bracketScanner,
  isNoteMarkerAt,
  MAX_CITATION_DEPTH,
  type OpaqueConstructs,
} from './brackets.js';
import { charBefore, isLetterOrDigit } from './chars.js';
import { parseBareLocator, parseBracketedGroup, scanCiteKey } from './citation-grammar.js';
import { inlineAttributes, type ParseState } from './state.js';
import { DataWriter, markdownLineEnding, markdownSpace } from './stream.js';

const LEFT_BRACKET = 91;
const LEFT_PAREN = 40;
const LEFT_BRACE = 123;
const HYPHEN = 45;
const AT = 64;
const DOT = 46;

export interface CitationConstructs {
  group: Construct;
  textual: Construct;
}

/** Make the citation constructs. `checks` gives the partial constructs for rule C4. */
export function createCitations(
  state: ParseState,
  opaque: OpaqueConstructs,
  checks: { source: Construct; reference: Construct },
): CitationConstructs {
  /**
   * After the "]" of a group, a valid link source, a valid attribute block or a reference can
   * follow. Then the group is not a citation group (Pandoc `normalCite`). Calls `yes` if one follows.
   */
  function followedByLinkLike(
    effects: Parameters<Construct['tokenize']>[0],
    offset: number,
    code: Code,
    yes: State,
    no: State,
  ): State | undefined {
    if (code === LEFT_PAREN) return effects.check(checks.source, yes, no)(code);
    // A raw attribute block (`{=html}`) also stops the group. Pandoc reads a group and text. The
    // raw node `bracketed-span` keeps the bytes (docs/M2B-DESIGN.md Section 7.7).
    if (code === LEFT_BRACE) return inlineAttributes(state, offset) ? yes(code) : no(code);
    if (code === LEFT_BRACKET) return effects.check(checks.reference, yes, no)(code);
    return no(code);
  }

  const group: Construct = {
    name: 'pandocCitationGroup',
    tokenize(effects, ok, nok) {
      const self = this;
      let start: Point;
      return begin;

      function begin(code: Code): State | undefined {
        if (code !== LEFT_BRACKET) return nok(code);
        start = self.now();
        if (state.citeFail.has(start.offset) || state.citeBracketEnd.get(start.offset) === -1) {
          return nok(code);
        }
        // A note marker is a footnote call, not a citation (Pandoc tries `note` first).
        if (isNoteMarkerAt(state.source, start.offset)) return fail(code);
        effects.enter('pandocCitationGroup');
        return bracketScanner(
          self,
          effects,
          state,
          opaque,
          close,
          fail,
          MAX_CITATION_DEPTH,
          true,
        )(code);
      }

      function fail(code: Code): State | undefined {
        state.citeFail.add(start.offset);
        return nok(code);
      }

      function close(code: Code): State | undefined {
        const offset = self.now().offset;
        return followedByLinkLike(effects, offset, code, fail, check);
      }

      function check(code: Code): State | undefined {
        const text = self.sliceSerialize({ start, end: self.now() });
        if (!parseBracketedGroup(text)) return fail(code);
        effects.exit('pandocCitationGroup');
        return ok(code);
      }
    },
  };

  /** A partial construct: white space with at most one line end, then a bracket (rule C9). */
  const bracketAfterKey: Construct = {
    partial: true,
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects, 'pandocData');
      let sawLineEnding = false;
      let start: Point;
      return space;

      function space(code: Code): State | undefined {
        if (markdownSpace(code)) {
          data.consume(code);
          return space;
        }
        if (markdownLineEnding(code) && !sawLineEnding) {
          sawLineEnding = true;
          data.lineEnding(code);
          return space;
        }
        data.close();
        if (code !== LEFT_BRACKET) return nok(code);
        start = self.now();
        if (state.citeBracketEnd.get(start.offset) === -1) return nok(code);
        return bracketScanner(self, effects, state, opaque, close, nok, undefined, true)(code);
      }

      function close(code: Code): State | undefined {
        const text = self.sliceSerialize({ start, end: self.now() });
        // A bracket with a reference definition label is a link (rule C11).
        const label = normalizeIdentifier(text.slice(1, -1));
        if (self.parser.defined.includes(label)) return nok(code);
        const offset = self.now().offset;
        const isGroup = parseBracketedGroup(text) !== null;
        return followedByLinkLike(effects, offset, code, notNormal, normal);

        function normal(code: Code): State | undefined {
          return isGroup ? ok(code) : notNormal(code);
        }

        function notNormal(code: Code): State | undefined {
          // Pandoc `bareloc`.
          if (code === LEFT_BRACKET || code === LEFT_PAREN || code === LEFT_BRACE) return nok(code);
          if (text.startsWith('[^')) return nok(code);
          return parseBareLocator(text) ? ok(code) : nok(code);
        }
      }
    },
  };

  const textual: Construct = {
    name: 'pandocTextualCitation',
    tokenize(effects, ok, nok) {
      const self = this;
      let remaining = 0;
      return begin;

      function begin(code: Code): State | undefined {
        if (code !== AT && code !== HYPHEN) return nok(code);
        const offset = self.now().offset;
        if (code === HYPHEN && state.source.charCodeAt(offset + 1) !== AT) return nok(code);
        // Rule C3: the character before is not a letter, a digit or ".". An escape is not text.
        const previous = charBefore(state.source, offset);
        if (previous !== undefined && self.previous !== null && self.previous >= 0) {
          if (isLetterOrDigit(previous)) return nok(code);
          if (previous === '.' && self.previous === DOT) {
            const tail = self.events[self.events.length - 1];
            if (!tail || tail[0] !== 'exit' || tail[1].type !== 'characterEscape') return nok(code);
          }
        }
        const key = scanCiteKey(state.source, offset, state.bracedKeyEnd);
        if (!key) return nok(code);
        remaining = key.end - offset;
        effects.enter('pandocTextualCitation');
        effects.enter('pandocCitationKey');
        return keyChars(code);
      }

      function keyChars(code: Code): State | undefined {
        if (remaining === 0) {
          effects.exit('pandocCitationKey');
          return effects.attempt(bracketAfterKey, done, done)(code);
        }
        remaining -= 1;
        effects.consume(code);
        return keyChars;
      }

      function done(code: Code): State | undefined {
        effects.exit('pandocTextualCitation');
        return ok(code);
      }
    },
  };

  return { group, textual };
}
