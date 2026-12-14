// The Pandoc 3.14 citation grammar as pure functions on strings (docs/M2-DESIGN.md Section 7.4).
//
// Sources: pandoc 3.14 `Text/Pandoc/Parsing/Citations.hs` (citeKey) and `Readers/Markdown.hs`
// (normalCite, textualCite, bareloc, prefix, suffix). The micromark constructs find the extent of a
// group. These functions make the items from the source text of the group.

import { findReservedPrefix } from '../../ids.js';
import type { MdCitationItem } from '../types.js';
import { charAt, charBefore, isLetterOrDigit, isWhite } from './chars.js';
import { scanMath } from './math-grammar.js';

/** The characters that are part of a key only if a letter, a digit or "_" follows (rule C1). */
const INTERNAL_PUNCTUATION = new Set([...':.#$%&-+?<>~/']);

function isKeyChar(char: string | undefined): boolean {
  return char === '_' || isLetterOrDigit(char);
}

/** Scan a bare key at text[index] (after "@"). Returns the index after the key, or -1 (rule C1). */
export function scanBareKey(text: string, index: number): number {
  const first = charAt(text, index);
  if (first === undefined) return -1;
  if (!(isKeyChar(first) || first === '*')) return -1;
  let at = index + first.length;
  for (;;) {
    const char = charAt(text, at);
    if (char === undefined) return at;
    if (isKeyChar(char)) {
      at += char.length;
      continue;
    }
    if (INTERNAL_PUNCTUATION.has(char)) {
      const next = charAt(text, at + 1);
      if (isKeyChar(next)) {
        at += 1;
        continue;
      }
      if ((char === ':' || char === '/') && next === '/') {
        at += 1;
        continue;
      }
    }
    return at;
  }
}

/** True for white space of the JavaScript class "\s". */
function isKeySpace(char: string): boolean {
  const code = char.charCodeAt(0);
  if (code < 128) return code === 32 || (code >= 9 && code <= 13);
  return /\s/u.test(char);
}

/**
 * Scan a braced key "{...}" at text[index] (rule C2). Returns the index after "}", or -1. The
 * optional memo has the result for each "{" that a scan passed, thus the scans are linear (rule M6).
 */
export function scanBracedKey(text: string, index: number, memo?: Map<number, number>): number {
  if (text[index] !== '{') return -1;
  const known = memo?.get(index);
  if (known !== undefined) return known;
  const open: number[] = [];
  for (let at = index; at < text.length; at += 1) {
    const char = text[at] ?? '';
    if (isKeySpace(char)) break;
    if (char === '{') {
      const inner = open.length > 0 ? memo?.get(at) : undefined;
      if (inner !== undefined) {
        if (inner < 0) break;
        at = inner - 1;
        continue;
      }
      open.push(at);
    } else if (char === '}') {
      const start = open.pop();
      if (start !== undefined) memo?.set(start, at + 1);
      if (open.length === 0) return at + 1;
    }
  }
  for (const start of open) memo?.set(start, -1);
  return -1;
}

/** A key that `scanCiteKey` found. */
export interface KeyScan {
  /** The index of "-" or "@". */
  start: number;
  /** The index after the key. */
  end: number;
  key: string;
  suppressAuthor: boolean;
}

/** Scan "-@key", "@key" or "@{key}" at text[index]. This function does not check rule C3. */
export function scanCiteKey(
  text: string,
  index: number,
  memo?: Map<number, number>,
): KeyScan | null {
  let at = index;
  let suppressAuthor = false;
  if (text[at] === '-') {
    suppressAuthor = true;
    at += 1;
  }
  if (text[at] !== '@') return null;
  at += 1;
  if (text[at] === '{') {
    const end = scanBracedKey(text, at, memo);
    if (end < 0) return null;
    return { start: index, end, key: text.slice(at + 1, end - 1), suppressAuthor };
  }
  const end = scanBareKey(text, at);
  if (end < 0) return null;
  return { start: index, end, key: text.slice(at, end), suppressAuthor };
}

/**
 * Rule C3 in a string: a citation can start at text[index] if the character before is not a letter,
 * not a digit and not ".". An escaped "." (`\.`) is not text, so a citation can follow it.
 */
export function canStartCitationAt(text: string, index: number): boolean {
  const before = charBefore(text, index);
  if (before === undefined) return true;
  if (isLetterOrDigit(before)) return false;
  if (before === '.') {
    let backslashes = 0;
    while (text[index - 2 - backslashes] === '\\') backslashes += 1;
    return backslashes % 2 === 1;
  }
  return true;
}

/** The kind of a key: `reference` if the key starts with a reserved prefix. */
export function keyKind(key: string): 'citation' | 'reference' {
  return findReservedPrefix(key) ? 'reference' : 'citation';
}

/** The length of a code span at text[index] (a backtick), or 0 if the backtick run has no closing run. */
export function codeSpanLength(text: string, index: number, limit = text.length): number {
  let open = 0;
  while (text[index + open] === '`') open += 1;
  let at = index + open;
  while (at < limit) {
    if (text[at] === '`') {
      let run = 0;
      while (text[at + run] === '`') run += 1;
      if (run === open) return at + run - index;
      at += run;
    } else {
      at += 1;
    }
  }
  return 0;
}

/**
 * The length of one opaque unit at text[index] (rule C6): an escape, a code span, math or a
 * balanced bracket. Else the length of one character, or of a backtick run with no closing run.
 */
export function unitLength(text: string, index: number, limit = text.length): number {
  const char = text[index];
  if (char === '\\') {
    const next = charAt(text, index + 1);
    if (next !== undefined && next !== '\n' && index + 1 < limit) return 1 + next.length;
    return 1;
  }
  if (char === '`') {
    const length = codeSpanLength(text, index, limit);
    if (length > 0) return length;
    let run = 0;
    while (text[index + run] === '`') run += 1;
    return run;
  }
  if (char === '$') {
    const math = scanMath(text, index, limit);
    if (math) return math.end - index;
  }
  if (char === '[') {
    const end = matchBracket(text, index, limit);
    if (end > 0) return end - index;
  }
  return charAt(text, index)?.length ?? 1;
}

/** The index after the "]" that closes the "[" at text[index], or -1. Opaque units count (rule C6). */
export function matchBracket(text: string, index: number, limit = text.length): number {
  let depth = 0;
  let at = index;
  while (at < limit) {
    const char = text[at];
    if (char === '[') {
      depth += 1;
      at += 1;
      if (depth > 32) return -1;
      continue;
    }
    if (char === ']') {
      depth -= 1;
      at += 1;
      if (depth === 0) return at;
      continue;
    }
    if (char === '\\' || char === '`' || char === '$') {
      at += unitLength(text, at, limit);
      continue;
    }
    at += 1;
  }
  return -1;
}

/** Skip spaces and tabs, then at most one LF, then spaces and tabs (Pandoc `spnl`). */
export function skipSpnl(text: string, index: number): number {
  let at = index;
  while (text[at] === ' ' || text[at] === '\t') at += 1;
  if (text[at] === '\n') {
    at += 1;
    while (text[at] === ' ' || text[at] === '\t') at += 1;
  }
  return at;
}

/**
 * Make the text of an affix (rule C7). Each line end, with the spaces and tabs around it, becomes
 * one space. A hard break ("\" and a line end) also becomes one space. A line end in inline math
 * stays. The result has no white space at the start or the end. A backslash escape goes before a
 * backtick run with no closing run, and before a "$" that does not start math.
 */
export function normalizeAffix(raw: string): string {
  let result = '';
  let at = 0;
  while (at < raw.length) {
    const char = raw[at];
    if (char === '$') {
      const math = scanMath(raw, at);
      if (math) {
        result += raw.slice(at, math.end);
        at = math.end;
        continue;
      }
    }
    if (char === '\\' && raw[at + 1] === '\n') {
      // A hard break: the line end becomes one space, as the other line ends.
      at += 1;
      continue;
    }
    if (char === '\\' && at + 1 < raw.length) {
      result += raw.slice(at, at + 2);
      at += 2;
      continue;
    }
    if (char === ' ' || char === '\t' || char === '\n') {
      let end = at;
      let lineEnds = 0;
      while (raw[end] === ' ' || raw[end] === '\t' || raw[end] === '\n') {
        if (raw[end] === '\n') lineEnds += 1;
        end += 1;
      }
      result += lineEnds > 0 ? ' ' : raw.slice(at, end);
      at = end;
      continue;
    }
    result += char;
    at += 1;
  }
  return escapeLoneDollars(escapeLoneBackticks(trimAffix(result)));
}

/** Remove the spaces and tabs at the two ends. An escaped space or tab at the end stays. */
function trimAffix(text: string): string {
  let start = 0;
  while (start < text.length && (text[start] === ' ' || text[start] === '\t')) start += 1;
  let end = text.length;
  while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t')) {
    let backslashes = 0;
    while (text[end - 2 - backslashes] === '\\') backslashes += 1;
    if (backslashes % 2 === 1) break;
    end -= 1;
  }
  return text.slice(start, end);
}

/**
 * Put a backslash before each "$" that does not start math in the affix (rule C7). Such a "$" is
 * text. With the escape, it stays text when the writer writes the group before other text.
 */
function escapeLoneDollars(text: string): string {
  if (!text.includes('$')) return text;
  let result = '';
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === '\\' && at + 1 < text.length) {
      result += text.slice(at, at + 2);
      at += 2;
      continue;
    }
    if (char === '`') {
      const length = codeSpanLength(text, at);
      if (length > 0) {
        result += text.slice(at, at + length);
        at += length;
        continue;
      }
    }
    if (char === '$') {
      const math = scanMath(text, at);
      if (math) {
        result += text.slice(at, math.end);
        at = math.end;
        continue;
      }
      result += '\\$';
      at += 1;
      continue;
    }
    result += char;
    at += 1;
  }
  return result;
}

/**
 * Put a backslash before each backtick of a backtick run that has no closing run in the affix
 * (rule C7). Such a run is text. With the escapes, it stays text when the writer writes the group
 * next to other backticks. Math and backslash escapes are skipped.
 */
function escapeLoneBackticks(text: string): string {
  if (!text.includes('`')) return text;
  // The backtick runs that are not in math and not escaped: start and length.
  const runs: { start: number; length: number }[] = [];
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === '\\' && at + 1 < text.length) {
      at += 2;
      continue;
    }
    if (char === '$') {
      const math = scanMath(text, at);
      if (math) {
        at = math.end;
        continue;
      }
    }
    if (char !== '`') {
      at += 1;
      continue;
    }
    let length = 0;
    while (text[at + length] === '`') length += 1;
    runs.push({ start: at, length });
    at += length;
  }
  // For each length, the indexes of the runs with that length, in order.
  const byLength = new Map<number, number[]>();
  runs.forEach((run, index) => {
    const list = byLength.get(run.length) ?? [];
    list.push(index);
    byLength.set(run.length, list);
  });
  const next = new Map<number, number>();
  const lone = new Set<number>();
  let index = 0;
  while (index < runs.length) {
    const run = runs[index];
    if (run === undefined) break;
    const list = byLength.get(run.length) ?? [];
    let pointer = next.get(run.length) ?? 0;
    while (pointer < list.length && (list[pointer] ?? 0) <= index) pointer += 1;
    next.set(run.length, pointer);
    const close = list[pointer];
    if (close === undefined) {
      lone.add(run.start);
      index += 1;
    } else {
      // A code span: the runs between the two runs are in the code.
      index = close + 1;
    }
  }
  if (lone.size === 0) return text;
  let result = '';
  at = 0;
  while (at < text.length) {
    if (lone.has(at)) {
      let length = 0;
      while (text[at + length] === '`') length += 1;
      result += '\\`'.repeat(length);
      at += length;
      continue;
    }
    result += text[at];
    at += 1;
  }
  return result;
}

/** True if a key can start at text[at] in a bracket: rule C3, then a key. */
function keyAt(text: string, at: number, memo: Map<number, number>): KeyScan | null {
  const char = text[at];
  if (char !== '@' && !(char === '-' && text[at + 1] === '@')) return null;
  if (!canStartCitationAt(text, at)) return null;
  return scanCiteKey(text, at, memo);
}

/** Parse the items from `from` up to `end` (the index of the closing "]"). Null if not valid. */
function parseCiteList(
  text: string,
  from: number,
  end: number,
  memo: Map<number, number>,
): MdCitationItem[] | null {
  const items: MdCitationItem[] = [];
  let pos = from;
  for (;;) {
    const prefixStart = pos;
    let at = pos;
    let key: KeyScan | null = null;
    while (at < end) {
      if (text[at] === ';') return null;
      key = keyAt(text, at, memo);
      if (key) break;
      at += unitLength(text, at, end);
    }
    if (!key || key.end > end) return null;
    const prefix = normalizeAffix(text.slice(prefixStart, key.start));
    let suffixEnd = key.end;
    const hasSpace = isWhite(text[key.end]);
    while (suffixEnd < end && text[suffixEnd] !== ';')
      suffixEnd += unitLength(text, suffixEnd, end);
    if (suffixEnd > end) return null;
    let suffix = normalizeAffix(text.slice(key.end, suffixEnd));
    if (suffix !== '' && hasSpace) suffix = ` ${suffix}`;
    items.push({
      key: key.key,
      kind: keyKind(key.key),
      suppressAuthor: key.suppressAuthor,
      prefix,
      suffix,
    });
    if (suffixEnd >= end) return items;
    pos = skipSpnl(text, suffixEnd + 1);
  }
}

/**
 * The end of a citation key at text[index] ("@" or "-@" and a bare or a braced key), or -1. Pandoc
 * does not read a key directly after a letter or a digit.
 */
function keyEndAt(text: string, index: number, memo: Map<number, number>): number {
  if (isLetterOrDigit(charBefore(text, index))) return -1;
  const at = text[index] === '-' ? index + 1 : index;
  if (text[at] !== '@') return -1;
  const bare = scanBareKey(text, at + 1);
  if (bare > at + 1) return bare;
  return scanBracedKey(text, at + 1, memo);
}

/** True if a citation key starts in text[from..to). */
function hasKeyBetween(text: string, from: number, to: number, memo: Map<number, number>): boolean {
  for (let at = from; at < to; at += 1) {
    if (text[at] === '@' && keyEndAt(text, at, memo) >= 0) return true;
  }
  return false;
}

/**
 * Rule C13: true if an emphasis delimiter in the bracket content stops the citation group. Pandoc
 * reads the text after an opener as emphasis text, also when no closer follows. An opener is a run
 * of "*" or "_", and the next character is not a space or a tab. A "_" run must not have a letter
 * or a digit before it. The group stops in these conditions:
 *
 * - No later delimiter of the same character follows. The emphasis text continues over the "]".
 * - A citation key starts between the opener and the next delimiter. The key is in the emphasis.
 * - An "@" follows the closer directly. Pandoc does not read a key directly after emphasis.
 *
 * The scan steps over citation keys, because a key can contain "_" and start with "*" or "_".
 */
function hasOpenEmphasis(
  text: string,
  from: number,
  end: number,
  memo: Map<number, number> = new Map(),
): boolean {
  let at = from;
  while (at < end) {
    const char = text[at];
    const keyEnd = char === '@' || char === '-' ? keyEndAt(text, at, memo) : -1;
    if (keyEnd >= 0) {
      at = keyEnd;
      continue;
    }
    if (char !== '*' && char !== '_') {
      at += unitLength(text, at, end);
      continue;
    }
    let run = 0;
    while (text[at + run] === char) run += 1;
    const next = text[at + run];
    // A line end after the run does not stop an opener: only a space or a tab does.
    const opens =
      next !== ' ' && next !== '\t' && (char === '*' || !isLetterOrDigit(charBefore(text, at)));
    if (opens) {
      const later = text.indexOf(char, at + run);
      if (later < 0 || later >= end) return true;
      if (hasKeyBetween(text, at + run, later, memo)) return true;
      // The later delimiter closes the emphasis.
      at = later;
      while (text[at] === char) at += 1;
      if (text[at] === '@') return true;
      continue;
    }
    at += run;
  }
  return false;
}

/**
 * Parse a bracketed citation group (rules C4 to C8). `text` is the full source of the group,
 * from "[" to "]". Returns the items, or null if the text is not a citation group.
 * This function does not check the text after the "]" (rule C4).
 */
export function parseBracketedGroup(text: string): MdCitationItem[] | null {
  if (text[0] !== '[' || text[text.length - 1] !== ']') return null;
  // The memo of the braced keys in `text` (rule M6).
  const memo = new Map<number, number>();
  if (hasOpenEmphasis(text, 1, text.length - 1, memo)) return null;
  const items = parseCiteList(text, skipSpnl(text, 1), text.length - 1, memo);
  if (items?.some((item) => affixHasOpenEmphasis(item.prefix) || affixHasOpenEmphasis(item.suffix)))
    return null;
  return items;
}

/**
 * Rule C13 for a normalized affix. A line end becomes a space in an affix (rule C7). A space after
 * a delimiter stops an opener, but a line end does not. Thus the written group must pass the rule
 * again.
 */
function affixHasOpenEmphasis(affix: string): boolean {
  return hasOpenEmphasis(affix, 0, affix.length);
}

/**
 * Parse a bare locator after a textual citation (Pandoc `bareloc`): "[", a suffix, optionally ";"
 * and more citations, then "]". Returns the suffix and the other items, or null.
 */
export function parseBareLocator(text: string): { suffix: string; rest: MdCitationItem[] } | null {
  if (text[0] !== '[' || text[text.length - 1] !== ']' || text[1] === '^') return null;
  const end = text.length - 1;
  const memo = new Map<number, number>();
  if (hasOpenEmphasis(text, 1, end, memo)) return null;
  const hasSpace = isWhite(text[1]);
  let at = 1;
  while (at < end && text[at] !== ';') at += unitLength(text, at, end);
  if (at > end) return null;
  let suffix = normalizeAffix(text.slice(1, at));
  if (suffix !== '' && hasSpace) suffix = ` ${suffix}`;
  if (affixHasOpenEmphasis(suffix)) return null;
  if (at >= end) return { suffix, rest: [] };
  const rest = parseCiteList(text, skipSpnl(text, at + 1), end, memo);
  if (
    !rest ||
    rest.some((item) => affixHasOpenEmphasis(item.prefix) || affixHasOpenEmphasis(item.suffix))
  ) {
    return null;
  }
  return { suffix, rest };
}

/**
 * Parse the source of a textual citation group: "@key" or "-@key", then optionally white space and
 * a bracket (rule C9). The construct has checked the text after the bracket.
 */
export function parseTextualGroup(text: string, next = ''): MdCitationItem[] | null {
  // The end of a bare key can depend on the character after the key: "@a:/" has the key "a:".
  const key = scanCiteKey(text + next, 0);
  if (!key || key.end > text.length) return null;
  const first: MdCitationItem = {
    key: key.key,
    kind: keyKind(key.key),
    suppressAuthor: key.suppressAuthor,
    prefix: '',
    suffix: '',
  };
  const at = skipSpnl(text, key.end);
  if (at >= text.length || text[at] !== '[') return [first];
  const bracket = text.slice(at);
  const group = parseBracketedGroup(bracket);
  if (group) return [first, ...group];
  const locator = parseBareLocator(bracket);
  if (!locator) return null;
  first.suffix = locator.suffix;
  return [first, ...locator.rest];
}

/**
 * True if the writer must write the key in braces. This is the case if the bare key grammar
 * (rule C1) does not read exactly the key from the key and the text after it.
 */
export function keyNeedsBraces(key: string, following: string): boolean {
  // A "$" in a bare key can start math for the bracket scanner (rule C6).
  if (key === '' || key.includes('$')) return true;
  const text = key + following;
  return scanBareKey(text, 0) !== key.length;
}

/** True if a braced key can hold the key (rule C2): balanced braces and no white space. */
export function isBracedKeyValid(key: string): boolean {
  return scanBracedKey(`{${key}}`, 0) === key.length + 2;
}
