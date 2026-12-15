// The project dictionary dictionary.txt (FORMAT.md Section 4.8, docs/M3-DESIGN.md Section 10.4).
//
// The functions are pure. The spell check of the editor reads the file with parseProjectDictionary() and
// adds a word with addToProjectDictionary(). The project check reports the invalid lines.

import { makeIssue, type ValidationIssue } from '../validate/issues.js';

/** The path of the project dictionary, relative to the project root. */
export const PROJECT_DICTIONARY_FILE = 'dictionary.txt';
/** The maximum number of words. The reader ignores the words after the limit. */
export const MAX_DICTIONARY_WORDS = 10_000;
/** The maximum size of the file in bytes (UTF-8). The reader ignores the lines after the limit. */
export const MAX_DICTIONARY_BYTES = 512 * 1024;
/** The maximum length of a word in characters (Unicode code points). */
export const MAX_DICTIONARY_WORD_LENGTH = 64;

/** The reason of an invalid line. */
export type DictionaryProblemReason = 'too_long' | 'white_space' | 'too_many_words' | 'too_large';

/** One invalid line of the file. */
export interface DictionaryProblem {
  /** The line number, from 1. */
  line: number;
  reason: DictionaryProblemReason;
}

/** The content of dictionary.txt. */
export interface ProjectDictionary {
  /** The words in file order, normalized (NFC, U+2019 is an apostrophe), with no duplicates. */
  words: string[];
  problems: DictionaryProblem[];
}

const WHITE_SPACE = /\s/u;

/**
 * Normalize a word as the spell check does: NFC, and U+2019 becomes an apostrophe (rule SP8).
 * The function does not remove white space.
 */
export function normalizeDictionaryWord(word: string): string {
  return word.normalize('NFC').replace(/’/g, "'");
}

/** Give the reason why a word cannot be in the file, or null for a valid word. */
function wordProblem(word: string): DictionaryProblemReason | null {
  if (WHITE_SPACE.test(word)) return 'white_space';
  if ([...word].length > MAX_DICTIONARY_WORD_LENGTH) return 'too_long';
  return null;
}

/** The length of a text in UTF-8 bytes. Core has no TextEncoder in all targets, so it counts the code points. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Read the text of dictionary.txt (FORMAT.md Section 4.8). The function never throws. */
export function parseProjectDictionary(text: string): ProjectDictionary {
  const words: string[] = [];
  const seen = new Set<string>();
  const problems: DictionaryProblem[] = [];
  let bytes = 0;
  let limitReached = false;
  const lines = text.replace(/^\uFEFF/, '').split('\n');
  for (const [index, raw] of lines.entries()) {
    const lineNumber = index + 1;
    bytes += utf8Length(raw) + 1;
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (limitReached) continue;
    if (bytes > MAX_DICTIONARY_BYTES) {
      problems.push({ line: lineNumber, reason: 'too_large' });
      limitReached = true;
      continue;
    }
    const word = normalizeDictionaryWord(line);
    const problem = wordProblem(word);
    if (problem !== null) {
      problems.push({ line: lineNumber, reason: problem });
      continue;
    }
    if (seen.has(word)) continue;
    if (words.length >= MAX_DICTIONARY_WORDS) {
      problems.push({ line: lineNumber, reason: 'too_many_words' });
      limitReached = true;
      continue;
    }
    seen.add(word);
    words.push(word);
  }
  return { words, problems };
}

/** Give the word with a capital first letter. */
function capitalized(word: string): string {
  const first = [...word][0] ?? '';
  return first.toUpperCase() + word.slice(first.length);
}

/**
 * Make the set of the accepted forms of the words (FORMAT.md Section 4.8, rule SP9): each word, the
 * word with a capital first letter and the word in capital letters.
 */
export function makeWordForms(words: Iterable<string>): Set<string> {
  const forms = new Set<string>();
  for (const raw of words) {
    const word = normalizeDictionaryWord(raw);
    forms.add(word);
    forms.add(capitalized(word));
    forms.add(word.toUpperCase());
  }
  return forms;
}

/** True if a word of the text agrees with a set of `makeWordForms`. */
export function hasWordForm(forms: ReadonlySet<string>, word: string): boolean {
  return forms.has(normalizeDictionaryWord(word));
}

/** The error of addToProjectDictionary for a word that cannot go into the file. */
export class ProjectDictionaryError extends RangeError {
  constructor(readonly reason: DictionaryProblemReason | 'empty' | 'comment') {
    super(`The word cannot go into the project dictionary: ${reason}.`);
    this.name = 'ProjectDictionaryError';
  }
}

/**
 * Add a word to the text of dictionary.txt (FORMAT.md Section 4.8). The new line goes before the first
 * word that comes after it in UTF-16 code unit order, else at the end. No other line moves. A word that
 * is in the file already gives the same text. The result ends with a line end.
 * Throws ProjectDictionaryError for a word that is not valid, and for a full file.
 */
export function addToProjectDictionary(text: string, word: string): string {
  const entry = normalizeDictionaryWord(word.trim());
  if (entry === '') throw new ProjectDictionaryError('empty');
  if (entry.startsWith('#')) throw new ProjectDictionaryError('comment');
  const problem = wordProblem(entry);
  if (problem !== null) throw new ProjectDictionaryError(problem);
  const current = parseProjectDictionary(text);
  if (current.words.includes(entry)) return text;
  if (current.words.length >= MAX_DICTIONARY_WORDS)
    throw new ProjectDictionaryError('too_many_words');
  const lineEnd = text.includes('\r\n') ? '\r\n' : '\n';
  if (utf8Length(text) + utf8Length(entry) + lineEnd.length > MAX_DICTIONARY_BYTES)
    throw new ProjectDictionaryError('too_large');
  // Complete the last line. Then each line, the last line too, ends with a line end.
  const body = text !== '' && !text.endsWith('\n') ? `${text}${lineEnd}` : text;
  // Each part keeps its CR in a file with CRLF line ends.
  const lines = body === '' ? [] : body.slice(0, -1).split('\n');
  let insertAt = lines.length;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (normalizeDictionaryWord(line) > entry) {
      insertAt = index;
      break;
    }
  }
  lines.splice(insertAt, 0, lineEnd === '\r\n' ? `${entry}\r` : entry);
  return `${lines.join('\n')}\n`;
}

/** The message key of each reason. */
const PROBLEM_KEYS: Readonly<Record<DictionaryProblemReason, string>> = {
  too_long: 'validate.dictionary_word_too_long',
  white_space: 'validate.dictionary_word_white_space',
  too_many_words: 'validate.dictionary_too_many_words',
  too_large: 'validate.dictionary_too_large',
};

/** The issues of dictionary.txt for the project check (FORMAT.md Section 5, `dictionary.invalid_entry`). */
export function projectDictionaryIssues(text: string): ValidationIssue[] {
  return parseProjectDictionary(text).problems.map((problem) =>
    makeIssue(
      'dictionary.invalid_entry',
      'warning',
      PROJECT_DICTIONARY_FILE,
      PROBLEM_KEYS[problem.reason],
      {
        line: problem.line,
        limit:
          problem.reason === 'too_large'
            ? 512
            : problem.reason === 'too_many_words'
              ? MAX_DICTIONARY_WORDS
              : MAX_DICTIONARY_WORD_LENGTH,
      },
    ),
  );
}
