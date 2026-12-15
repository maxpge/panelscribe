// The spell check of the mock adapter (docs/M3-DESIGN.md Section 10.8).
// The real backend uses spellbook with Hunspell dictionaries. The mock adapter knows a small word list
// and the words of the files of the mock project. It gives fixed suggestions for the words of the e2e tests.
// The limits and the errors are the same as in the backend (docs/IPC.md, Section "Editor commands").

import type { AdapterError } from '@panelscribe/core';
import type { SpellingLanguage } from './types';

/** The maximum number of words in one check (docs/M3-DESIGN.md rule S11). */
export const MAX_SPELLING_WORDS = 10_000;
/** The maximum length of one word in characters. */
export const MAX_SPELLING_WORD_LENGTH = 64;
/** The maximum number of suggestions. */
export const MAX_SUGGESTIONS = 6;

/** Common English words. The e2e tests can type them with no spelling mark. */
const BASE_WORDS = `
a about above after again against all also am an and any are as at be because been before being
below between both but by can cannot could did do does doing down during each few for from further
had has have having he her here hers herself him himself his how i if in into is it its itself just
me more most my myself no nor not now of off on once only or other our ours ourselves out over own
same she should so some such than that the their theirs them themselves then there these they this
those through to too under until up very was we were what when where which while who whom why will
with would you your yours yourself yourselves one two three four five six seven eight nine ten
hello world new old first last next good great small large long short high low many much more less
cell cells tissue tissues mouse mice tumour tumours tumor tumors growth protein proteins gene genes
level levels figure figures table tables panel panels result results method methods data value
values group groups model models test tests time times day days week weeks month months year years
study studies analysis analyses sample samples number numbers control controls treatment treatments
effect effects change changes increase increased decrease decreased higher lower normal function
known unknown show showed shown use used using measure measured measurement measurements text word
words line lines paragraph section sections note notes page pages type typed typing add added edit
edited save saved file files version versions change changed write wrote written read open close
see seen give gave given make made take took taken find found work worked keep kept start started
stop stopped need needed expected same different other another example examples case cases part
parts total mean median standard error errors range ratio rate rates dose doses response responses
patient patients human humans animal animals experiment experiments independent replicate replicates
each every all most several various loss lost slowed slow fast faster quick quickly lived longer
second third model gave cohort small big level stained staining volume weight survival volume
color colour organization organisation analyze analyse center centre behavior behaviour
`;

/** The words that only en-US knows. en-GB marks them (as in the real dictionaries, E7). */
const US_ONLY = new Set([
  'color',
  'organization',
  'analyze',
  'center',
  'behavior',
  'tumor',
  'tumors',
]);
/** The words that only en-GB knows. en-US marks them. */
const GB_ONLY = new Set([
  'colour',
  'organisation',
  'analyse',
  'centre',
  'behaviour',
  'tumour',
  'tumours',
]);

/** The fixed suggestions for the words of the e2e tests. */
const SUGGESTIONS: Readonly<Record<string, readonly string[]>> = {
  teh: ['the', 'ten', 'tea'],
  recieve: ['receive', 'relieve'],
  recieved: ['received'],
  occured: ['occurred', 'occur'],
  neccessary: ['necessary'],
  seperate: ['separate'],
  definately: ['definitely'],
  phosphorilation: ['phosphorylation'],
  mitochondira: ['mitochondria'],
  tumur: ['tumour', 'tumor'],
};

/** The misspelled words of the e2e tests. They are never known, also if a mock file contains them. */
export const MOCK_MISSPELLED_WORDS: readonly string[] = Object.keys(SUGGESTIONS);

/** Split a text into lowercase words for the word list of the mock project. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{M}']+/gu) ?? [];
}

function inputInvalid(field: string): AdapterError {
  return { code: 'input.invalid', messageKey: 'error.input_invalid', params: { field } };
}

/** The spell check of the mock adapter. */
export interface MockSpelling {
  check(language: SpellingLanguage, words: readonly string[]): number[];
  suggest(language: SpellingLanguage, word: string): string[];
  /** True if the word is known in the language. */
  knows(language: SpellingLanguage, word: string): boolean;
}

/** Throw the error of the backend for an unknown language. */
function checkLanguage(language: string): void {
  if (language !== 'en-US' && language !== 'en-GB') throw inputInvalid('language');
}

/** Throw the error of the backend for a word that is not valid. */
function checkWord(word: unknown, field: string): void {
  if (typeof word !== 'string' || [...word].length > MAX_SPELLING_WORD_LENGTH)
    throw inputInvalid(field);
}

/**
 * Make the spell check of the mock adapter. It knows the base words and the words of the given texts,
 * except the misspelled words of the e2e tests.
 */
export function createMockSpelling(texts: Iterable<string> = []): MockSpelling {
  const known = new Set(wordsOf(BASE_WORDS));
  for (const text of texts) for (const word of wordsOf(text)) known.add(word);
  for (const word of MOCK_MISSPELLED_WORDS) known.delete(word);
  const knowsForm = (language: SpellingLanguage, lower: string): boolean => {
    if (language === 'en-US' && GB_ONLY.has(lower)) return false;
    if (language === 'en-GB' && US_ONLY.has(lower)) return false;
    return known.has(lower);
  };
  const knows = (language: SpellingLanguage, word: string): boolean => {
    const lower = word.replace(/’/g, "'").toLowerCase();
    if (knowsForm(language, lower)) return true;
    // As the backend: an unknown word with accents is correct if its form without accents is known.
    const plain = lower.normalize('NFD').replace(/\p{M}/gu, '');
    return plain !== lower.normalize('NFD') && knowsForm(language, plain);
  };
  return {
    knows,
    check(language, words) {
      checkLanguage(language);
      if (!Array.isArray(words) || words.length > MAX_SPELLING_WORDS) throw inputInvalid('words');
      const unknown: number[] = [];
      words.forEach((word, index) => {
        checkWord(word, 'words');
        if (!knows(language, word)) unknown.push(index);
      });
      return unknown;
    },
    suggest(language, word) {
      checkLanguage(language);
      checkWord(word, 'word');
      const fixed = SUGGESTIONS[word.toLowerCase()] ?? [];
      return fixed.slice(0, MAX_SUGGESTIONS);
    },
  };
}
