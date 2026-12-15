// The Pandoc attribute block recognizer (docs/M2B-DESIGN.md Section 6, rules AT1 to AT10).
//
// An attribute block is "{", then items, then "}" (Pandoc `attributes`). An item is "#id",
// ".class", "key=value" or "-". White space with at most one line end (Pandoc `spnl`) can come
// between the items. A raw attribute "{=format}" (Pandoc `rawAttribute`) is a different construct.
// M2a uses the recognizer to find raw nodes. M2b uses it to make `MdAttributes`.
//
// The recognizer reads a view of the text: the source with the container prefixes removed. The
// view gives the end of each line and the start of the text of the next line.

import { fromMarkdown } from 'mdast-util-from-markdown';
import type { MdAttributes } from '../types.js';
import { charAt, isHaskellSpace, isLetter, isLetterOrDigit } from './chars.js';

/** A view of the text for the recognizer. */
export interface TextView {
  readonly source: string;
  /** The end of the text of the line that contains `offset`: a line end, a cell end or the end. */
  end(offset: number): number;
  /** The offset of the text of the next line after the line end `end`, or -1 if the text ends. */
  next(end: number): number;
  /** The decoded values of named character references (a memo). */
  readonly entities: Map<string, string | null>;
  /** Memo of rule AT9: the last search for the ";" of a character reference. */
  readonly references: { from: number; end: number };
}

/** The result of `scanAttributeBlock`. */
export interface AttributeBlock {
  /** The offset after the closing "}". */
  end: number;
  /** The attributes. Null for a raw attribute block "{=format}". */
  attributes: MdAttributes | null;
  /** The format of a raw attribute block, or null. */
  rawFormat: string | null;
  /** The number of items that set the ID: "#id" and "id=value" (rule AT10). */
  idItems: number;
  /** True if the block has a line end. */
  multiline: boolean;
}

/** The M2a result of `scanAttributes`. */
export interface AttributeScan {
  /** The index after the closing "}". */
  end: number;
  /** The attributes. Null for a raw attribute block "{=format}". */
  attributes: MdAttributes | null;
  /** The format of a raw attribute block, or null. */
  rawFormat: string | null;
}

/** A view of a plain text: each LF is a line end. */
export function stringView(text: string): TextView {
  return {
    source: text,
    end(offset) {
      const end = text.indexOf('\n', offset);
      return end < 0 ? text.length : end;
    },
    next(end) {
      return end < text.length ? end + 1 : -1;
    },
    entities: new Map(),
    references: { from: -1, end: -1 },
  };
}

/** A view of one line of a text: the text ends at the end of the line. */
export function lineView(view: TextView): TextView {
  return {
    source: view.source,
    end: (offset) => view.end(offset),
    next: () => -1,
    entities: view.entities,
    references: view.references,
  };
}

/** The end of the text, as a character. */
const END = '';

/**
 * A position in a view. `at` is a source offset. `limit` is the end of the text of the line of
 * `at`. At `limit`, the character is a line end if a next line exists, else the end of the text.
 */
class Cursor {
  at: number;
  limit: number;
  lines = 0;
  readonly view: TextView;

  constructor(view: TextView, at: number) {
    this.view = view;
    this.at = at;
    this.limit = view.end(at);
  }

  /** The current character: a code point, "\n", or END. */
  peek(): string {
    if (this.at < this.limit) return charAt(this.view.source, this.at) ?? END;
    return this.view.next(this.limit) >= 0 ? '\n' : END;
  }

  /** The character after the current character on the same line, or END. */
  peekNext(): string {
    if (this.at >= this.limit) return END;
    const length = (charAt(this.view.source, this.at) ?? ' ').length;
    const at = this.at + length;
    if (at < this.limit) return charAt(this.view.source, at) ?? END;
    return this.view.next(this.limit) >= 0 ? '\n' : END;
  }

  /** Move past the current character. */
  step(): void {
    if (this.at < this.limit) {
      this.at += (charAt(this.view.source, this.at) ?? ' ').length;
      return;
    }
    const next = this.view.next(this.limit);
    if (next < 0) return;
    this.at = next;
    this.limit = this.view.end(next);
    this.lines += 1;
  }

  save(): [number, number, number] {
    return [this.at, this.limit, this.lines];
  }

  restore(saved: [number, number, number]): void {
    [this.at, this.limit, this.lines] = saved;
  }

  /**
   * True if the next line has only spaces and tabs (Pandoc `blankline` after a line end). Pandoc
   * adds a line end to the text, thus a last line with only spaces and tabs is a blank line.
   */
  nextLineIsBlank(): boolean {
    const next = this.view.next(this.limit);
    if (next < 0) return false;
    const end = this.view.end(next);
    for (let at = next; at < end; at += 1) {
      const char = this.view.source[at];
      if (char !== ' ' && char !== '\t') return false;
    }
    return true;
  }
}

/** Pandoc `skipSpaces`: spaces and tabs. */
function skipSpaces(cursor: Cursor): void {
  for (;;) {
    const char = cursor.peek();
    if (char !== ' ' && char !== '\t') return;
    cursor.step();
  }
}

/** Pandoc `spnl`: spaces, at most one line end, spaces, and no second line end. */
function spnl(cursor: Cursor): boolean {
  skipSpaces(cursor);
  if (cursor.peek() === '\n') {
    cursor.step();
    skipSpaces(cursor);
  }
  return cursor.peek() !== '\n';
}

function isIdentifierChar(char: string): boolean {
  return isLetterOrDigit(char) || char === '-' || char === '_' || char === ':' || char === '.';
}

/**
 * Rule MA1 (docs/M2B-DESIGN.md): the text is exactly an equation label `{#eq:ID}`. ID is one or
 * more characters of rule AT2.
 */
export function isMathLabel(text: string): boolean {
  if (!text.startsWith('{#eq:') || !text.endsWith('}') || text.length < 7) return false;
  for (const char of text.slice(5, -1)) if (!isIdentifierChar(char)) return false;
  return true;
}

const TEXT_LABEL = /^([ \t]*(?:\n[ \t]*)?)\{#eq:[^{}\s]*\}/u;

/**
 * Rule MA5 (docs/M2B-DESIGN.md): the text after display math with no label starts with white
 * space (spaces and tabs with at most one line end), then a label of rule MA1, then a space, a tab
 * or a line end. Or the label ends the text, and `atEnd` is true: no node or a hard break comes
 * after the text. pandoc-crossref reads this text as a label. Gives the start and the end of the
 * label in the text, or null.
 */
export function textMathLabel(text: string, atEnd: boolean): { start: number; end: number } | null {
  const match = TEXT_LABEL.exec(text);
  if (match === null) return null;
  const start = (match[1] ?? '').length;
  const end = match[0].length;
  if (!isMathLabel(text.slice(start, end))) return null;
  const next = text[end];
  if (next === undefined ? !atEnd : next !== ' ' && next !== '\t' && next !== '\n') return null;
  return { start, end };
}

/**
 * One character of inline text as the CommonMark parser decodes it: a backslash escape of ASCII
 * punctuation, a character reference, or one code point. Gives the value and the offset after the
 * source text. A line end gives "\n".
 */
export function decodedCharAt(view: TextView, at: number): { value: string; end: number } {
  const source = view.source;
  const char = charAt(source, at) ?? '';
  if (char === '\\' && /^[!-/:-@[-`{-~]$/.test(source[at + 1] ?? '')) {
    return { value: source[at + 1] as string, end: at + 2 };
  }
  if (char === '&') {
    const match = /^&(#[xX][0-9A-Fa-f]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{0,31});/.exec(
      source.slice(at, at + 34),
    );
    const name = match?.[1];
    if (name !== undefined) {
      const value = name.startsWith('#') ? numericReference(name) : namedReference(view, name);
      if (value !== null) return { value, end: at + name.length + 2 };
    }
  }
  return { value: char, end: at + char.length };
}

/** Pandoc `identifier`: a letter, then letters, digits and "-_:.". Returns the text or null. */
function scanIdentifier(cursor: Cursor): string | null {
  const first = cursor.peek();
  if (!isLetter(first)) return null;
  const start = cursor.at;
  cursor.step();
  while (isIdentifierChar(cursor.peek())) cursor.step();
  return start === cursor.at ? null : sliceTo(cursor, start);
}

/** The source text from `start` to the cursor (on one line). */
function sliceTo(cursor: Cursor, start: number): string {
  return cursor.view.source.slice(start, cursor.at);
}

/** Pandoc `escapedChar'`: "\" and a character that is not a letter, a digit or a line end. */
function escapedChar(cursor: Cursor): string | null {
  if (cursor.peek() !== '\\') return null;
  const next = cursor.peekNext();
  if (next === END || next === '\n' || next === '\r' || isLetterOrDigit(next)) return null;
  cursor.step();
  cursor.step();
  return next;
}

/** The value of a numeric character reference ("#65", "#x41"), or null. */
function numericReference(name: string): string | null {
  const hex = name[1] === 'x' || name[1] === 'X';
  const digits = name.slice(hex ? 2 : 1);
  if (digits === '' || !(hex ? /^[0-9A-Fa-f]+$/ : /^[0-9]+$/).test(digits)) return null;
  const trimmed = digits.replace(/^0+/, '');
  const value = trimmed.length > 8 ? Infinity : Number.parseInt(trimmed || '0', hex ? 16 : 10);
  if (value === 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return '�';
  return String.fromCodePoint(value);
}

/** The value of a named character reference, or null. The view keeps a memo of each name. */
function namedReference(view: TextView, name: string): string | null {
  if (name.length > 32 || !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) return null;
  const known = view.entities.get(name);
  if (known !== undefined) return known;
  // The CommonMark parser decodes the HTML named character references (the same table as Pandoc).
  const text = `&${name};`;
  const paragraph = fromMarkdown(text).children[0];
  const child = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined;
  const value =
    child?.type === 'text' && paragraph?.type === 'paragraph' && paragraph.children.length === 1
      ? child.value
      : text;
  const result = value === text ? null : value;
  view.entities.set(name, result);
  return result;
}

/**
 * Pandoc `characterReference`: "&", then one or more characters that are not a space, a tab or a
 * line end, then ";". The name must be a known reference.
 */
function characterReference(view: TextView, cursor: Cursor): string | null {
  if (cursor.peek() !== '&') return null;
  const start = cursor.at + 1;
  let end: number;
  const memo = view.references;
  if (memo.from >= 0 && memo.from < start && start <= Math.abs(memo.end)) {
    end = memo.end;
  } else {
    end = start;
    const source = view.source;
    for (;;) {
      if (end >= cursor.limit) {
        end = -end;
        break;
      }
      const char = source[end];
      if (char === ';') break;
      if (char === ' ' || char === '\t' || char === '\r' || char === '\n') {
        end = -end;
        break;
      }
      end += 1;
    }
    memo.from = start;
    memo.end = end;
  }
  if (end <= start) return null;
  const name = view.source.slice(start, end);
  const value = name.startsWith('#') ? numericReference(name) : namedReference(view, name);
  if (value === null) return null;
  cursor.at = end + 1;
  return value;
}

/**
 * Pandoc `enclosed`: a quoted value with `litChar` items (rule AT5). The first character after the
 * quote is not white space, and the value has one or more characters. Returns null if it fails.
 */
function quotedValue(view: TextView, cursor: Cursor, quote: string): string | null {
  cursor.step();
  const first = cursor.peek();
  if (isHaskellSpace(first) || first === quote || first === END) return null;
  let value = '';
  for (;;) {
    const char = cursor.peek();
    if (char === quote) {
      cursor.step();
      return value;
    }
    if (char === END) return null;
    const escaped = escapedChar(cursor);
    if (escaped !== null) {
      value += escaped;
      continue;
    }
    const reference = characterReference(view, cursor);
    if (reference !== null) {
      value += reference;
      continue;
    }
    if (char === '\n') {
      if (cursor.nextLineIsBlank()) return null;
      cursor.step();
      value += ' ';
      continue;
    }
    value += char;
    cursor.step();
  }
}

/** Form (4) of rule AT5: characters that are not a space, a tab, a line end or "}". */
function bareValue(cursor: Cursor): string {
  let value = '';
  for (;;) {
    const escaped = escapedChar(cursor);
    if (escaped !== null) {
      value += escaped;
      continue;
    }
    const char = cursor.peek();
    if (char === END || char === ' ' || char === '\t' || char === '\n' || char === '\r') break;
    if (char === '}') break;
    value += char;
    cursor.step();
  }
  return value;
}

/** Pandoc `keyValAttr` after the key and "=": the four forms of rule AT5. */
function attributeValue(view: TextView, cursor: Cursor): string {
  const char = cursor.peek();
  if (char === '"' || char === "'") {
    const saved = cursor.save();
    const quoted = quotedValue(view, cursor, char);
    if (quoted !== null) return quoted;
    cursor.restore(saved);
    if (cursor.peekNext() === char) {
      cursor.step();
      cursor.step();
      return '';
    }
  }
  return bareValue(cursor);
}

/** Pandoc `rawAttribute`: "{", spaces, "=", a format, spaces, "}". */
function rawAttribute(view: TextView, offset: number): AttributeBlock | null {
  const cursor = new Cursor(view, offset + 1);
  skipSpaces(cursor);
  if (cursor.peek() !== '=') return null;
  cursor.step();
  const start = cursor.at;
  for (;;) {
    const char = cursor.peek();
    if (!(isLetterOrDigit(char) || char === '-' || char === '_')) break;
    cursor.step();
  }
  if (cursor.at === start) return null;
  const format = sliceTo(cursor, start);
  skipSpaces(cursor);
  if (cursor.peek() !== '}') return null;
  cursor.step();
  return { end: cursor.at, attributes: null, rawFormat: format, idItems: 0, multiline: false };
}

/**
 * Recognize an attribute block at `offset` in the view (rules AT1 to AT10). The character at
 * `offset` must be "{". A raw attribute block "{=format}" gives `attributes: null`. Returns null if
 * the text there is not an attribute block.
 */
export function scanAttributeBlock(view: TextView, offset: number): AttributeBlock | null {
  if (view.source[offset] !== '{') return null;
  const raw = rawAttribute(view, offset);
  if (raw) return raw;
  const cursor = new Cursor(view, offset + 1);
  let id: string | null = null;
  let idItems = 0;
  const classes: string[] = [];
  const keyValues: [string, string][] = [];
  if (!spnl(cursor)) return null;
  for (;;) {
    const char = cursor.peek();
    if (char === '}') {
      cursor.step();
      return {
        end: cursor.at,
        attributes: { id: id === '' ? null : id, classes, keyValues },
        rawFormat: null,
        idItems,
        multiline: cursor.lines > 0,
      };
    }
    if (char === '#') {
      cursor.step();
      const start = cursor.at;
      while (isIdentifierChar(cursor.peek())) cursor.step();
      if (cursor.at === start) return null;
      id = sliceTo(cursor, start);
      idItems += 1;
    } else if (char === '.') {
      cursor.step();
      const name = scanIdentifier(cursor);
      if (name === null) return null;
      classes.push(name);
    } else if (char === '-') {
      cursor.step();
      classes.push('unnumbered');
    } else {
      const key = scanIdentifier(cursor);
      if (key === null || cursor.peek() !== '=') return null;
      cursor.step();
      const value = attributeValue(view, cursor);
      if (key === 'id') {
        id = value;
        idItems += 1;
      } else if (key === 'class') {
        classes.push(...splitWords(value));
      } else {
        keyValues.push([key, value]);
      }
    }
    if (!spnl(cursor)) return null;
  }
}

/** Haskell `words`: the parts of a text between runs of white space (`isSpace`). */
export function splitWords(text: string): string[] {
  const words: string[] = [];
  let word = '';
  for (const char of text) {
    if (isHaskellSpace(char)) {
      if (word !== '') words.push(word);
      word = '';
    } else {
      word += char;
    }
  }
  if (word !== '') words.push(word);
  return words;
}

/**
 * Recognize a Pandoc attribute block at text[index], which must be "{". Each LF is a line end.
 * Returns null if the text there is not an attribute block. The M2a raw nodes use this function.
 */
export function scanAttributes(text: string, index: number): AttributeScan | null {
  const block = scanAttributeBlock(stringView(text), index);
  if (!block) return null;
  return { end: block.end, attributes: block.attributes, rawFormat: block.rawFormat };
}
