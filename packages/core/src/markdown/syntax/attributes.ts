// The Pandoc attribute block recognizer (docs/M2-DESIGN.md Section 7.7).
//
// An attribute block is "{", then items separated by white space, then "}". An item is "#id",
// ".class", "key=value", 'key="value"' or "-". A raw attribute "{=format}" is also an attribute block.
// M2a uses the recognizer to find raw nodes. M2b uses the same recognizer to make `MdAttributes`.

import type { MdAttributes } from '../types.js';
import { charAt, isLetter, isLetterOrDigit } from './chars.js';

/** The result of `scanAttributes`. */
export interface AttributeScan {
  /** The index after the closing "}". */
  end: number;
  /** The attributes. Null for a raw attribute block "{=format}". */
  attributes: MdAttributes | null;
  /** The format of a raw attribute block, or null. */
  rawFormat: string | null;
}

function skipSpaces(text: string, index: number): number {
  let at = index;
  while (text[at] === ' ' || text[at] === '\t') at += 1;
  return at;
}

/** Pandoc `spnl`: spaces, then at most one line end, then spaces. */
function skipSpnl(text: string, index: number): number {
  let at = skipSpaces(text, index);
  if (text[at] === '\n') {
    at += 1;
    if (text[at] === '\n') return -1;
    at = skipSpaces(text, at);
  }
  return at;
}

function isIdentifierChar(char: string | undefined): boolean {
  return (
    isLetterOrDigit(char) || char === '-' || char === '_' || char === ':' || char === '.'
  );
}

/** Pandoc `identifier`: a letter, then letters, digits and "-_:.". Returns the end or -1. */
function scanIdentifier(text: string, index: number): number {
  const first = charAt(text, index);
  if (!isLetter(first) || first === undefined) return -1;
  let at = index + first.length;
  for (;;) {
    const char = charAt(text, at);
    if (char === undefined || !isIdentifierChar(char)) return at;
    at += char.length;
  }
}

/** A backslash escape that Pandoc accepts (all_symbols_escapable): "\" and a character that is not a letter or digit. */
function escapeLength(text: string, index: number): number {
  if (text[index] !== '\\') return 0;
  const next = charAt(text, index + 1);
  if (next === undefined || next === '\n' || next === '\r' || isLetterOrDigit(next)) return 0;
  return 1 + next.length;
}

function unescape(raw: string): string {
  let result = '';
  for (let index = 0; index < raw.length; ) {
    const length = escapeLength(raw, index);
    if (length > 0) {
      result += raw.slice(index + 1, index + length);
      index += length;
    } else {
      result += raw[index];
      index += 1;
    }
  }
  return result;
}

/** Scan a quoted value at text[index] (the quote). Returns [end, value] or null. */
function scanQuoted(text: string, index: number): [number, string] | null {
  const quote = text[index];
  let at = index + 1;
  while (at < text.length) {
    const length = escapeLength(text, at);
    if (length > 0) {
      at += length;
      continue;
    }
    const char = text[at];
    if (char === quote) return [at + 1, unescape(text.slice(index + 1, at))];
    if (char === '\n' && text[at + 1] === '\n') return null;
    at += 1;
  }
  return null;
}

function scanRawAttribute(text: string, index: number): AttributeScan | null {
  let at = skipSpaces(text, index + 1);
  if (text[at] !== '=') return null;
  at += 1;
  const start = at;
  for (;;) {
    const char = charAt(text, at);
    if (char === undefined || !(isLetterOrDigit(char) || char === '-' || char === '_')) break;
    at += char.length;
  }
  if (at === start) return null;
  const format = text.slice(start, at);
  at = skipSpaces(text, at);
  if (text[at] !== '}') return null;
  return { end: at + 1, attributes: null, rawFormat: format };
}

/**
 * Recognize a Pandoc attribute block at text[index], which must be "{".
 * Returns null if the text there is not an attribute block.
 */
export function scanAttributes(text: string, index: number): AttributeScan | null {
  if (text[index] !== '{') return null;
  const raw = scanRawAttribute(text, index);
  if (raw) return raw;
  const attributes: MdAttributes = { id: null, classes: [], keyValues: [] };
  let at = skipSpnl(text, index + 1);
  if (at < 0) return null;
  for (;;) {
    const char = text[at];
    if (char === '}') return { end: at + 1, attributes, rawFormat: null };
    if (char === '#') {
      let end = at + 1;
      for (;;) {
        const next = charAt(text, end);
        if (next === undefined || !isIdentifierChar(next)) break;
        end += next.length;
      }
      if (end === at + 1) return null;
      attributes.id = text.slice(at + 1, end);
      at = end;
    } else if (char === '.') {
      const end = scanIdentifier(text, at + 1);
      if (end < 0) return null;
      attributes.classes.push(text.slice(at + 1, end));
      at = end;
    } else if (char === '-') {
      attributes.classes.push('unnumbered');
      at += 1;
    } else {
      const keyEnd = scanIdentifier(text, at);
      if (keyEnd < 0 || text[keyEnd] !== '=') return null;
      const key = text.slice(at, keyEnd);
      let valueEnd = keyEnd + 1;
      let value: string;
      const quote = text[valueEnd];
      if (quote === '"' || quote === "'") {
        const quoted = scanQuoted(text, valueEnd);
        if (!quoted) return null;
        [valueEnd, value] = quoted;
      } else {
        const start = valueEnd;
        for (;;) {
          const length = escapeLength(text, valueEnd);
          if (length > 0) {
            valueEnd += length;
            continue;
          }
          const next = text[valueEnd];
          if (
            next === undefined ||
            next === ' ' ||
            next === '\t' ||
            next === '\n' ||
            next === '\r' ||
            next === '}'
          ) {
            break;
          }
          valueEnd += 1;
        }
        value = unescape(text.slice(start, valueEnd));
      }
      if (key === 'id') attributes.id = value;
      else if (key === 'class') attributes.classes.push(...value.split(/\s+/).filter(Boolean));
      else attributes.keyValues.push([key, value]);
      at = valueEnd;
    }
    // Pandoc needs no white space between two items: "{.a#b}" is a class and an ID.
    const next = skipSpnl(text, at);
    if (next < 0) return null;
    at = next;
  }
}
