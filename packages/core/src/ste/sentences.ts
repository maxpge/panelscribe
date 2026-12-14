// Split text into sentences and words for the ASD-STE100 check.

import {
  ABBREVIATIONS,
  ABBREVIATIONS_BEFORE_NUMBER,
  CONDITION_WORDS,
  IMPERATIVE_VERBS,
  LEADING_ADVERBS,
  NOUN_VERBS,
  OBJECT_STARTS,
} from './word-lists.js';

/** A sentence in a text. The offsets refer to the original text. */
export interface Sentence {
  /** The sentence text from the original text. */
  text: string;
  /** The sentence text with placeholders and code replaced by "x" characters. */
  masked: string;
  start: number;
  end: number;
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * Replace placeholders ({name}) and inline code (`code`) with letters of the same length.
 * A placeholder becomes "Xxx...", so that it can start a sentence. Spaces in code stay.
 * Thus offsets stay the same, a placeholder counts as one word,
 * and the check ignores the content of placeholders and code.
 */
export function maskText(text: string): string {
  return text
    .replace(/\{[^{}\s]+\}/g, (match) => `X${'x'.repeat(match.length - 1)}`)
    .replace(/`[^`\n]*`/g, (match) => match.replace(/\S/g, 'x'));
}

/**
 * Return true if the full stop at this position ends an abbreviation, for example "Fig." or "e.g.".
 * `following` is the text after the full stop and its spaces.
 */
function isAbbreviation(masked: string, dotIndex: number, following: string): boolean {
  let start = dotIndex;
  while (start > 0 && /[\p{L}.]/u.test(masked.charAt(start - 1))) start -= 1;
  const original = masked.slice(start, dotIndex);
  const word = original.toLowerCase();
  if (word === '') return false;
  if (ABBREVIATIONS.has(word)) return true;
  // A word such as "no" or "p" is an abbreviation only before a number: "No. 3", "p. 12".
  if (ABBREVIATIONS_BEFORE_NUMBER.has(word)) return /^\p{N}/u.test(following);
  // An initial, for example "J." in "J. Smith": one uppercase letter after a space or at the start.
  // A letter after "+" or "-" is a key name, for example "Ctrl+W.". It is not an initial.
  const before = start > 0 ? masked.charAt(start - 1) : ' ';
  return /^\p{Lu}$/u.test(original) && /[\s("“‘']/u.test(before);
}

const CLOSING = /["'”’)\]]/;

/**
 * Split a text into sentences. A line break always ends a sentence.
 * A full stop, a question mark or an exclamation mark ends a sentence if a space or the end of the line follows.
 * A full stop does not end a sentence after an abbreviation ("Fig.", "e.g.", "No. 3") or after an initial ("J. Smith").
 * A full stop before a lowercase word ends a sentence, for example before "pandoc" or "npm".
 * In a number ("3.5"), no space follows the full stop. Thus that full stop does not end a sentence.
 */
export function splitSentences(text: string): Sentence[] {
  const masked = maskText(text);
  const sentences: Sentence[] = [];
  const push = (start: number, end: number): void => {
    let from = start;
    let to = end;
    while (from < to && /\s/.test(masked.charAt(from))) from += 1;
    while (to > from && /\s/.test(masked.charAt(to - 1))) to -= 1;
    const slice = masked.slice(from, to);
    if (LETTER_OR_DIGIT.test(slice)) {
      sentences.push({ text: text.slice(from, to), masked: slice, start: from, end: to });
    }
  };
  let start = 0;
  for (let index = 0; index < masked.length; index += 1) {
    const char = masked.charAt(index);
    if (char === '\n') {
      push(start, index);
      start = index + 1;
      continue;
    }
    if (char !== '.' && char !== '?' && char !== '!') continue;
    // Include repeated end marks, for example "...", and closing quotes or brackets.
    let end = index + 1;
    while (end < masked.length && /[.?!]/.test(masked.charAt(end))) end += 1;
    while (end < masked.length && CLOSING.test(masked.charAt(end))) end += 1;
    const next = masked.charAt(end);
    if (end < masked.length && !/\s/.test(next)) continue;
    if (char === '.' && end === index + 1) {
      const following = masked.slice(end).replace(/^[^\S\n]+/, '');
      if (isAbbreviation(masked, index, following)) continue;
    }
    push(start, end);
    start = end;
    index = end - 1;
  }
  push(start, masked.length);
  return sentences;
}

/** The words of a sentence. A word is a group of characters between spaces that contains a letter or a digit. */
export function words(masked: string): string[] {
  return masked.split(/\s+/).filter((token) => LETTER_OR_DIGIT.test(token));
}

/** Count the words in a sentence. A placeholder counts as one word. */
export function countWords(sentence: string): number {
  return words(maskText(sentence)).length;
}

function clean(word: string | undefined): string {
  return (word ?? '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** One word of a sentence: the masked form and the original form. */
interface Token {
  masked: string;
  original: string;
}

/** Split a sentence into words. Keep the original form of each word, for example of a placeholder. */
function tokens(sentence: string): Token[] {
  // The masked text has the same spaces as the original text. Thus the parts agree.
  const masked = maskText(sentence).split(/\s+/);
  const original = sentence.split(/\s+/);
  const result: Token[] = [];
  masked.forEach((word, index) => {
    if (LETTER_OR_DIGIT.test(word))
      result.push({ masked: word, original: original[index] ?? word });
  });
  return result;
}

/**
 * Return true if the word starts the object of an instruction.
 * An object starts with a word such as "the", "a" or "each", a placeholder, a quotation mark,
 * inline code, a number or a name with an uppercase letter.
 */
function startsObject(token: Token | undefined): boolean {
  if (token === undefined) return false;
  if (OBJECT_STARTS.has(clean(token.original))) return true;
  return /^(?:[{"“‘'`(]|\p{N}|\p{Lu})/u.test(token.original);
}

/** Return true if the word at this position is the imperative verb of an instruction. */
function isImperativeAt(list: readonly Token[], position: number): boolean {
  const word = clean(list[position]?.masked);
  if (!IMPERATIVE_VERBS.has(word)) return false;
  // "Export the file." is an instruction. "Export check errors stop the export." is not.
  if (NOUN_VERBS.has(word)) return startsObject(list[position + 1]);
  return true;
}

/**
 * Return true if the sentence is an instruction (procedural sentence).
 * An instruction starts with an imperative verb, or with a condition and then an imperative verb after a comma.
 * A verb that is also a noun ("Export", "Type") must have an object after it.
 */
export function isProcedural(sentence: string): boolean {
  const list = tokens(sentence);
  // Ignore a list marker such as "1." or "a)".
  if (/^(?:\d+|[a-z])[.)]$/.test(list[0]?.masked ?? '')) list.shift();
  const skipAdverbs = (from: number): number => {
    let position = from;
    while (LEADING_ADVERBS.has(clean(list[position]?.masked)) && position < list.length - 1) {
      position += 1;
    }
    return position;
  };
  const position = skipAdverbs(0);
  if (isImperativeAt(list, position)) return true;
  if (CONDITION_WORDS.has(clean(list[position]?.masked))) {
    const commaIndex = list.findIndex((word) => word.masked.endsWith(','));
    if (commaIndex >= 0) return isImperativeAt(list, skipAdverbs(commaIndex + 1));
  }
  return false;
}
