// Split text into sentences and words for the ASD-STE100 check.

import { ABBREVIATIONS, CONDITION_WORDS, IMPERATIVE_VERBS, LEADING_ADVERBS } from './word-lists.js';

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

/** Return true if the full stop at this position ends an abbreviation, for example "Fig." or "e.g.". */
function isAbbreviation(masked: string, dotIndex: number): boolean {
  let start = dotIndex;
  while (start > 0 && /[\p{L}.]/u.test(masked.charAt(start - 1))) start -= 1;
  const word = masked.slice(start, dotIndex).toLowerCase();
  if (word === '') return false;
  if (ABBREVIATIONS.has(word)) return true;
  // A single letter, for example an initial in "J. Smith".
  return /^\p{L}$/u.test(word);
}

const CLOSING = /["'”’)\]]/;

/**
 * Split a text into sentences. A line break always ends a sentence.
 * A full stop, a question mark or an exclamation mark ends a sentence if a space or the end of the line follows.
 * A full stop does not end a sentence after an abbreviation ("Fig.", "No.", "e.g.") or before a lowercase letter.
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
      if (isAbbreviation(masked, index)) continue;
      const following = /\S/.exec(masked.slice(end));
      if (following && /\p{Ll}/u.test(following[0])) continue;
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

/**
 * Return true if the sentence is an instruction (procedural sentence).
 * An instruction starts with an imperative verb, or with a condition and then an imperative verb after a comma.
 */
export function isProcedural(sentence: string): boolean {
  const list = words(maskText(sentence));
  // Ignore a list marker such as "1." or "a)".
  if (/^(?:\d+|[a-z])[.)]$/.test(list[0] ?? '')) list.shift();
  let position = 0;
  while (LEADING_ADVERBS.has(clean(list[position])) && position < list.length - 1) position += 1;
  const first = clean(list[position]);
  if (IMPERATIVE_VERBS.has(first)) return true;
  if (CONDITION_WORDS.has(first)) {
    const commaIndex = list.findIndex((word) => word.endsWith(','));
    if (commaIndex >= 0) {
      let next = commaIndex + 1;
      while (LEADING_ADVERBS.has(clean(list[next])) && next < list.length - 1) next += 1;
      return IMPERATIVE_VERBS.has(clean(list[next]));
    }
  }
  return false;
}
