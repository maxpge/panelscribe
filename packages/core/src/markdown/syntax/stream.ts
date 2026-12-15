// Helpers for micromark constructs (docs/M2-DESIGN.md Section 7.10).

import {
  markdownLineEnding,
  markdownLineEndingOrSpace,
  markdownSpace,
} from 'micromark-util-character';
import type { Code, Effects, TokenizeContext } from 'micromark-util-types';
import { isLetter, isLetterOrDigit } from './chars.js';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    pandocAttributes: 'pandocAttributes';
    pandocBracketData: 'pandocBracketData';
    pandocCitationGroup: 'pandocCitationGroup';
    pandocCitationKey: 'pandocCitationKey';
    pandocData: 'pandocData';
    pandocDisplayMath: 'pandocDisplayMath';
    pandocDivClose: 'pandocDivClose';
    pandocDivOpen: 'pandocDivOpen';
    pandocEscape: 'pandocEscape';
    pandocInlineMath: 'pandocInlineMath';
    pandocMathData: 'pandocMathData';
    pandocMathMarker: 'pandocMathMarker';
    pandocNonBreakingSpace: 'pandocNonBreakingSpace';
    pandocRawBlock: 'pandocRawBlock';
    pandocLenientDefinition: 'pandocLenientDefinition';
    pandocRawInline: 'pandocRawInline';
    pandocReferenceEnd: 'pandocReferenceEnd';
    pandocTable: 'pandocTable';
    pandocTableRow: 'pandocTableRow';
    pandocTableCell: 'pandocTableCell';
    pandocTableCellText: 'pandocTableCellText';
    pandocTableDelimiterRow: 'pandocTableDelimiterRow';
    pandocSpanAttributes: 'pandocSpanAttributes';
    pandocSpanEnd: 'pandocSpanEnd';
    pandocSpanImage: 'pandocSpanImage';
    pandocSpanMarker: 'pandocSpanMarker';
    pandocSpanStart: 'pandocSpanStart';
    pandocTextualCitation: 'pandocTextualCitation';
    pandocWhitespace: 'pandocWhitespace';
  }
}

export { markdownLineEnding, markdownLineEndingOrSpace, markdownSpace };

/**
 * Puts consumed characters in child data tokens, and line ends in `lineEnding` tokens. Thus no
 * chunk of a multi-line construct ends with only an exit event (rule M1).
 */
export class DataWriter {
  private open = false;

  constructor(
    private readonly effects: Effects,
    private readonly type: 'pandocData' | 'pandocMathData' | 'pandocBracketData' = 'pandocData',
  ) {}

  consume(code: Code): void {
    if (markdownLineEnding(code)) {
      this.lineEnding(code);
      return;
    }
    if (!this.open) {
      this.effects.enter(this.type);
      this.open = true;
    }
    this.effects.consume(code);
  }

  close(): void {
    if (this.open) {
      this.effects.exit(this.type);
      this.open = false;
    }
  }

  lineEnding(code: Code): void {
    this.close();
    this.effects.enter('lineEnding');
    this.effects.consume(code);
    this.effects.exit('lineEnding');
  }
}

/** The character of a code, or undefined for the end, a line end or a virtual space. */
export function charOf(code: Code): string | undefined {
  if (code === null || code < 0) return code === -2 ? '\t' : code === -1 ? ' ' : undefined;
  return String.fromCharCode(code);
}

export function isLetterCode(code: Code): boolean {
  return code !== null && code >= 0 && isLetter(String.fromCharCode(code));
}

export function isLetterOrDigitCode(code: Code): boolean {
  return code !== null && code >= 0 && isLetterOrDigit(String.fromCharCode(code));
}

export function isAsciiDigitCode(code: Code): boolean {
  return code !== null && code >= 48 && code <= 57;
}

/** True for Unicode white space (Haskell `isSpace`) and line ends. */
export function isWhitespaceCode(code: Code): boolean {
  if (code === null) return false;
  if (markdownLineEndingOrSpace(code)) return true;
  return /\s/u.test(String.fromCharCode(code));
}

/** The offset of the current point. */
export function offsetOf(context: TokenizeContext): number {
  return context.now().offset;
}
