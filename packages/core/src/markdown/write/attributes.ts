// The writer of attribute blocks (docs/M2B-DESIGN.md Section 10.1, rules W19 to W23).

import { scanAttributeBlock, stringView } from '../syntax/attributes.js';
import { isHaskellSpace, isLetter, isLetterOrDigit } from '../syntax/chars.js';
import type { MdAttributes } from '../types.js';

/** True for a character of an ID item or of an identifier after its first letter (rules AT2, AT3). */
function isNameChar(char: string): boolean {
  return isLetterOrDigit(char) || char === '-' || char === '_' || char === ':' || char === '.';
}

/** Rule AT2: one or more letters, digits, "-", "_", ":" or ".". The writer can write `#id`. */
export function isIdItem(id: string): boolean {
  if (id === '') return false;
  for (const char of id) if (!isNameChar(char)) return false;
  return true;
}

/** Rule AT3: a letter, then zero or more letters, digits, "-", "_", ":" or ".". */
export function isIdentifier(name: string): boolean {
  let first = true;
  for (const char of name) {
    if (first ? !isLetter(char) : !isNameChar(char)) return false;
    first = false;
  }
  return !first;
}

/** True if a text has a white space character of rule AT5 (Haskell `isSpace`). */
export function hasHaskellSpace(text: string): boolean {
  for (const char of text) if (isHaskellSpace(char)) return true;
  return false;
}

/** "&", then one or more characters that are not white space or ";", then ";" (rule W22). */
const REFERENCE_LIKE = /^&[^\s;]+;/u;

/**
 * The characters that the bracket scan of Pandoc reads in a quoted value of a span in a span or in
 * link text: `[` and `]` (bracket count), the backtick (code), `$` (math) and `<` (raw HTML). An
 * escape stops this. Rule AT5 reads each escape as the character.
 */
const SCANNED = new Set(['[', ']', '`', '$', '<']);

/**
 * Rule W22: a quoted value. `\`, `"`, `[`, `]`, the backtick, `$` and `<` get `\` before them. A
 * white space character of rule AT5 at the start gets `\` before it. `&` gets `\` before it if a
 * character reference follows. In a table cell, `|` gets `\` before it.
 */
export function writeAttributeValue(value: string, inCell: boolean): string {
  let result = '"';
  let first = true;
  for (let at = 0; at < value.length;) {
    const point = value.codePointAt(at) ?? 0;
    const char = String.fromCodePoint(point);
    if (char === '\\' || char === '"' || SCANNED.has(char) || (first && isHaskellSpace(char))) {
      result += `\\${char}`;
    } else if (char === '&' && REFERENCE_LIKE.test(value.slice(at, at + 64))) {
      result += '\\&';
    } else if (char === '|' && inCell) {
      result += '\\|';
    } else {
      result += char;
    }
    first = false;
    at += char.length;
  }
  return `${result}"`;
}

/**
 * Rules W19 to W22: `{`, the items separated by one space, then `}`. The ID comes first, then the
 * classes, then the pairs. Empty attributes give `{}`.
 */
export function writeAttributeBlock(attributes: MdAttributes, inCell = false): string {
  const items: string[] = [];
  const id = attributes.id;
  if (id !== null && id !== '') {
    items.push(isIdItem(id) ? `#${id}` : `id=${writeAttributeValue(id, inCell)}`);
  }
  for (const name of attributes.classes) {
    if (name === '') continue;
    items.push(isIdentifier(name) ? `.${name}` : `class=${writeAttributeValue(name, inCell)}`);
  }
  for (const [key, value] of attributes.keyValues) {
    items.push(`${key}=${writeAttributeValue(value, inCell)}`);
  }
  return `{${items.join(' ')}}`;
}

/**
 * Rule W26: the name of a fenced div, if the opening fence can have the name form. These are the
 * attributes of one class, with no ID and no pair. The class is an identifier (AT3). Or the class
 * has a white space character of rule AT5 that is not a space, a tab or a line end (example:
 * U+00A0). Pandoc and rule D1 read such a name as one class, but rule AT6 splits the value of
 * `class="..."` at this character. The name must not start with an attribute block (D13).
 */
export function divName(attributes: unknown): string | null {
  if (typeof attributes !== 'object' || attributes === null) return null;
  const { id, classes, keyValues } = attributes as Partial<MdAttributes>;
  if ((id !== null && id !== '') || !Array.isArray(classes) || !Array.isArray(keyValues)) {
    return null;
  }
  const name: unknown = classes[0];
  if (classes.length !== 1 || keyValues.length !== 0 || typeof name !== 'string') return null;
  if (isIdentifier(name)) return name;
  if (!hasHaskellSpace(name) || /[ \t\r\n]/.test(name)) return null;
  if (name.startsWith('{') && scanAttributeBlock(stringView(name), 0) !== null) return null;
  return name;
}

/**
 * The problem of rule `attributes-invalid` (docs/M2B-DESIGN.md Section 10.5): true if the writer
 * cannot write the attributes so that the parser reads the same attributes. The function also
 * checks the types, because a tree from ProseMirror can contain other values.
 */
export function isAttributesInvalid(attributes: unknown): boolean {
  if (typeof attributes !== 'object' || attributes === null) return true;
  const { id, classes, keyValues } = attributes as Partial<MdAttributes>;
  if (id !== null && typeof id !== 'string') return true;
  if (typeof id === 'string' && /[\r\n]/.test(id)) return true;
  if (!Array.isArray(classes) || !Array.isArray(keyValues)) return true;
  for (const name of classes as unknown[]) {
    if (typeof name !== 'string' || hasHaskellSpace(name)) return true;
  }
  for (const pair of keyValues as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2) return true;
    const [key, value] = pair as unknown[];
    if (typeof key !== 'string' || typeof value !== 'string') return true;
    if (!isIdentifier(key) || key === 'id' || key === 'class') return true;
  }
  return false;
}
