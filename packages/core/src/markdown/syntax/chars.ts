// Character classes for the Pandoc syntax (docs/M2-DESIGN.md Section 7).
//
// micromark gives each character as a UTF-16 code unit. A tab is the code -2, followed by -1 codes
// for the virtual spaces of the tab stop. Line ends are -5, -4 and -3 (rule M3).

import type { Code } from 'micromark-util-types';

export const CODE_TAB = -2;
export const CODE_VIRTUAL_SPACE = -1;

const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;
const LETTER = /^\p{L}$/u;
const MARK = /^\p{M}$/u;

/** True for a Unicode letter or digit (categories L and N, as Haskell `isAlphaNum`). */
export function isLetterOrDigit(char: string | undefined): boolean {
  return char !== undefined && char !== '' && LETTER_OR_DIGIT.test(char);
}

/** True for a Unicode letter (category L). */
export function isLetter(char: string | undefined): boolean {
  return char !== undefined && char !== '' && LETTER.test(char);
}

/** True for a combining mark (category M). */
export function isMark(char: string | undefined): boolean {
  return char !== undefined && char !== '' && MARK.test(char);
}

/** True for an ASCII digit. */
export function isDigit(char: string | undefined): boolean {
  return char !== undefined && char.length === 1 && char >= '0' && char <= '9';
}

/** True for a space or a tab. */
export function isSpaceOrTab(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

/** True for white space that Pandoc reads as white space: space, tab, LF, CR. */
export function isWhite(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

/**
 * True for white space of the Haskell function `isSpace`: U+0009 to U+000D, U+0020, U+00A0 and the
 * other characters of the Unicode category Zs. U+0085, U+200B and U+2028 are not white space
 * (docs/M2B-DESIGN.md rule AT5).
 */
export function isHaskellSpace(char: string | undefined): boolean {
  if (char === undefined || char === '') return false;
  const code = char.charCodeAt(0);
  if (code === 32 || (code >= 9 && code <= 13) || code === 0xa0) return true;
  return code > 0x377 && SPACE_SEPARATOR.test(char);
}

const SPACE_SEPARATOR = /^\p{Zs}$/u;

/** The code point at an index of a string, as a string of one or two code units. */
export function charAt(text: string, index: number): string | undefined {
  if (index < 0 || index >= text.length) return undefined;
  const point = text.codePointAt(index);
  return point === undefined ? undefined : String.fromCodePoint(point);
}

/** The character that ends at an index (the character before the index), as one or two code units. */
export function charBefore(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const low = text.charCodeAt(index - 1);
  if (index >= 2 && low >= 0xdc00 && low <= 0xdfff) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
  }
  return text.slice(index - 1, index);
}

/** The code is a space, a tab or a virtual space of a tab. */
export function isSpaceCode(code: Code): boolean {
  return code === 32 || code === CODE_TAB || code === CODE_VIRTUAL_SPACE;
}

/** The code is a line end. */
export function isLineEndingCode(code: Code): boolean {
  return code !== null && code < -2;
}

/** The code is a line end, a space or a tab. */
export function isLineEndingOrSpaceCode(code: Code): boolean {
  return code !== null && (code < 0 || code === 32);
}

/** The code is an ASCII digit. */
export function isDigitCode(code: Code): boolean {
  return code !== null && code >= 48 && code <= 57;
}

/** The end of the line that contains an offset: the offset of the LF, or the text length. */
export function lineEnd(text: string, offset: number): number {
  const end = text.indexOf('\n', offset);
  return end === -1 ? text.length : end;
}

/** The start of the line that contains an offset. */
export function lineStart(text: string, offset: number): number {
  return text.lastIndexOf('\n', offset - 1) + 1;
}

/** The text from an offset to the end of its line, with no LF. */
export function restOfLine(text: string, offset: number): string {
  return text.slice(offset, lineEnd(text, offset));
}

/** True if a line has only spaces and tabs. */
export function isBlankLine(line: string): boolean {
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char !== ' ' && char !== '\t') return false;
  }
  return true;
}

/** Remove the characters of `set` at the start and at the end of a text. */
export function trimChars(text: string, set: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && set.includes(text[start] ?? '')) start += 1;
  while (end > start && set.includes(text[end - 1] ?? '')) end -= 1;
  return text.slice(start, end);
}
