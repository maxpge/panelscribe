// The words to check in a text block (docs/M3-DESIGN.md Section 10.5, rules SP1 to SP8).

import type { Node as PmNode } from '@tiptap/pm/model';

/** The character for an atom, a code span and a masked part (SP3, SP5). */
export const OBJECT = '￼';

/** The maximum length of a word to check (SP7). */
export const MAX_WORD_LENGTH = 40;

export interface WordRange {
  /** The word with U+2019 changed to an apostrophe (SP8). */
  word: string;
  /** The offset in the text of the block. */
  start: number;
  end: number;
}

/** SP5: URLs, e-mail addresses and file names with an extension of 1 to 5 letters. */
const MASKS = [
  /\b(?:https?:\/\/|www\.)[^\s￼]+/giu,
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu,
  /[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.\p{L}{1,5}\b(?![\p{L}\p{N}])/gu,
];

/** A file name has a dot between two letters or digits. A normal sentence end has a space after it. */
function maskText(text: string): string {
  let result = text;
  for (const pattern of MASKS) {
    result = result.replace(pattern, (match) =>
      match.includes('.') || match.includes('@') ? OBJECT.repeat(match.length) : match,
    );
  }
  return result;
}

/**
 * The text of a text block for the spell check: text nodes as they are, a code span and each atom as
 * U+FFFC. Each character of the result is at the same offset as its document position in the block.
 */
export function blockCheckText(block: PmNode): string {
  let text = '';
  block.forEach((child) => {
    if (child.isText) {
      const value = child.text ?? '';
      text += child.marks.some((mark) => mark.type.name === 'code')
        ? OBJECT.repeat(value.length)
        : value;
    } else {
      text += OBJECT.repeat(child.nodeSize);
    }
  });
  return text;
}

/** True if the text block is checked (SP1): not a code block. */
export function isCheckedBlock(node: PmNode): boolean {
  return node.isTextblock && node.type.spec.code !== true;
}

const SENTENCE_END = /[.?!][)\]"'’”]*\s+$/u;

/** SP7b: true if the word is the first word of a sentence. */
function startsSentence(text: string, start: number): boolean {
  const before = text.slice(0, start);
  if (/^[\s￼("'‘“[]*$/u.test(before)) return true;
  return SENTENCE_END.test(before.replace(/[("'‘“[]+$/u, ''));
}

/** SP7 and SP7b: true if the module does not check the word. */
export function skipWord(word: string, sentenceStart: boolean): boolean {
  if (word.length < 2 || word.length > MAX_WORD_LENGTH) return true;
  if (/[\p{N}_]/u.test(word)) return true;
  if (word === word.toUpperCase()) return true;
  const rest = word.slice(1);
  if (rest !== rest.toLowerCase()) return true;
  const first = word[0] ?? '';
  if (first !== first.toLowerCase() && !sentenceStart) return true;
  return false;
}

let segmenter: Intl.Segmenter | null = null;

function wordSegmenter(): Intl.Segmenter {
  segmenter ??= new Intl.Segmenter('en', { granularity: 'word' });
  return segmenter;
}

/** The words of a text (SP5 to SP8). */
export function textWords(text: string): WordRange[] {
  const masked = maskText(text);
  const words: WordRange[] = [];
  for (const segment of wordSegmenter().segment(masked)) {
    if (segment.isWordLike !== true) continue;
    const raw = segment.segment;
    if (raw.includes(OBJECT)) continue;
    const word = raw.replace(/’/g, "'");
    if (skipWord(word, startsSentence(masked, segment.index))) continue;
    words.push({ word, start: segment.index, end: segment.index + raw.length });
  }
  return words;
}

/** The words of a text block with their document positions. `pos` is the position of the block. */
export function blockWords(block: PmNode, pos: number): WordRange[] {
  return textWords(blockCheckText(block)).map((range) => ({
    word: range.word,
    start: pos + 1 + range.start,
    end: pos + 1 + range.end,
  }));
}

/** The form of a word with no accents (SP9). */
export function withoutAccents(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '');
}
