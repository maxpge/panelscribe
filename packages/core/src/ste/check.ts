// The ASD-STE100 text check. See docs/text-standard.md.
// The check is a set of simple rules. It finds many problems, but not all problems.

import { createTranslator, loadCatalog, type Translate } from '../ui-text/catalog.js';
import { isProcedural, maskText, splitSentences, words, type Sentence } from './sentences.js';
import {
  BE_FORMS,
  IRREGULAR_PARTICIPLES,
  NOT_PARTICIPLES,
  NOT_PERMITTED_WORDS,
  PASSIVE_GAP_WORDS,
  type TextSeverity,
  type WordRule,
} from './word-lists.js';

/** The maximum number of words in a procedural sentence (an instruction). */
export const PROCEDURAL_MAX_WORDS = 20;
/** The maximum number of words in a descriptive sentence. */
export const DESCRIPTIVE_MAX_WORDS = 25;
/** The maximum number of sentences in one text before the check gives a warning. */
export const MAX_SENTENCES = 6;

export type TextRule =
  | 'sentence-length'
  | 'word-list'
  | 'exclamation'
  | 'contraction'
  | 'passive-voice'
  | 'sentence-count';

/** One text to check, for example one catalog entry. */
export interface TextEntry {
  /** The ID of the text, for example the catalog key. */
  id: string;
  text: string;
}

/** One problem in a text. */
export interface TextIssue {
  /** The ID of the text. */
  id: string;
  rule: TextRule;
  severity: TextSeverity;
  /** The message in English, from the ui-text catalog. */
  message: string;
  /** The part of the text with the problem. */
  excerpt: string;
  /** The catalog key of the message. */
  messageKey: string;
  /** The values for the placeholders in the message. */
  params: Record<string, string | number>;
}

export interface CheckTextOptions {
  /** The translate function for the messages. The default uses the English catalog. */
  translate?: Translate;
}

const MAX_EXCERPT = 80;

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= MAX_EXCERPT ? flat : `${flat.slice(0, MAX_EXCERPT - 3)}...`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface CompiledWordRule {
  rule: WordRule;
  pattern: RegExp;
}

// Longer phrases first, so that "please note" wins over "please".
const COMPILED_RULES: CompiledWordRule[] = [...NOT_PERMITTED_WORDS]
  .sort((a, b) => b.word.length - a.word.length)
  .map((rule) => ({
    rule,
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}_-])${escapeRegExp(rule.word).replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}_-])`,
      'giu',
    ),
  }));

type Range = [number, number];

/**
 * Find the text in quotation marks. The check ignores names in quotation marks for some rules.
 * In single quotation marks, an apostrophe between two letters does not end the quotation: 'Don't save'.
 */
function quotedRanges(masked: string): Range[] {
  const ranges: Range[] = [];
  const patterns = [
    /"[^"\n]*"/g,
    /“[^”\n]*”/g,
    /(?<![\p{L}\p{N}])'(?:[^'\n]|(?<=\p{L})'(?=\p{L}))*'(?![\p{L}\p{N}])/gu,
    /(?<![\p{L}\p{N}])‘(?:[^’\n]|(?<=\p{L})’(?=\p{L}))*’(?![\p{L}\p{N}])/gu,
  ];
  for (const pattern of patterns) {
    for (const match of masked.matchAll(pattern)) {
      ranges.push([match.index, match.index + match[0].length]);
    }
  }
  return ranges;
}

const inside = (ranges: readonly Range[], position: number): boolean =>
  ranges.some(([start, end]) => position >= start && position < end);

const overlaps = (ranges: readonly Range[], start: number, end: number): boolean =>
  ranges.some(([from, to]) => start < to && end > from);

const CONTRACTIONS = [
  /(?<![\p{L}\p{N}])\p{L}+n['’]t(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])\p{L}+['’](?:re|ve|ll|m|d)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:it|that|there|here|what|who|where|when|why|how|let|he|she)['’]s(?![\p{L}\p{N}])/giu,
];

const WORD_TOKEN = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

function isParticiple(word: string): boolean {
  if (IRREGULAR_PARTICIPLES.has(word)) return true;
  return word.length >= 4 && word.endsWith('ed') && !NOT_PARTICIPLES.has(word);
}

/** Find passive-voice patterns: a form of "be", up to two short words, then a past participle. */
function findPassive(sentence: Sentence, quoted: readonly Range[]): string[] {
  const tokens = [...sentence.masked.matchAll(WORD_TOKEN)].map((match) => ({
    word: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }));
  const found: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const be = tokens[index];
    if (!be || !BE_FORMS.has(be.word) || inside(quoted, sentence.start + be.start)) continue;
    let next = index + 1;
    let gap = 0;
    while (gap < 2) {
      const word = tokens[next]?.word ?? '';
      if (!PASSIVE_GAP_WORDS.has(word) && !(word.length > 3 && word.endsWith('ly'))) break;
      next += 1;
      gap += 1;
    }
    const participle = tokens[next];
    if (participle && isParticiple(participle.word)) {
      found.push(sentence.text.slice(be.start, participle.end));
      index = next;
    }
  }
  return found;
}

/**
 * Check texts against the ASD-STE100 rules of this project.
 * Rules: sentence length, not-permitted words, exclamation marks, contractions,
 * passive voice (warning) and the number of sentences (warning).
 */
export function checkText(
  entries: readonly TextEntry[],
  options: CheckTextOptions = {},
): TextIssue[] {
  const t = options.translate ?? createTranslator(loadCatalog());
  const issues: TextIssue[] = [];
  const add = (
    id: string,
    rule: TextRule,
    severity: TextSeverity,
    messageKey: string,
    params: Record<string, string | number>,
    excerpt: string,
  ): void => {
    issues.push({
      id,
      rule,
      severity,
      message: t(messageKey, params),
      excerpt: shorten(excerpt),
      messageKey,
      params,
    });
  };

  for (const { id, text } of entries) {
    const masked = maskText(text);
    const quoted = quotedRanges(masked);
    const sentences = splitSentences(text);

    for (const sentence of sentences) {
      const count = words(sentence.masked).length;
      const procedural = isProcedural(sentence.text);
      const max = procedural ? PROCEDURAL_MAX_WORDS : DESCRIPTIVE_MAX_WORDS;
      if (count > max) {
        const key = procedural ? 'ste.procedural_too_long' : 'ste.descriptive_too_long';
        add(id, 'sentence-length', 'error', key, { count, max }, sentence.text);
      }
      if (sentence.masked.includes('!')) {
        add(id, 'exclamation', 'error', 'ste.exclamation', {}, sentence.text);
      }
      for (const phrase of findPassive(sentence, quoted)) {
        add(id, 'passive-voice', 'warning', 'ste.passive_voice', { words: phrase }, phrase);
      }
    }

    const claimed: Range[] = [];
    for (const { rule, pattern } of COMPILED_RULES) {
      for (const match of masked.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (inside(quoted, start) || overlaps(claimed, start, end)) continue;
        claimed.push([start, end]);
        const word = text.slice(start, end);
        if (rule.suggestion === null) {
          add(id, 'word-list', rule.severity, 'ste.word_remove', { word }, word);
        } else {
          add(
            id,
            'word-list',
            rule.severity,
            'ste.word_replace',
            { word, suggestion: rule.suggestion },
            word,
          );
        }
      }
    }

    for (const pattern of CONTRACTIONS) {
      for (const match of masked.matchAll(pattern)) {
        // A name in quotation marks can contain a contraction, for example 'Don't save'.
        if (inside(quoted, match.index)) continue;
        const word = text.slice(match.index, match.index + match[0].length);
        add(id, 'contraction', 'error', 'ste.contraction', { word }, word);
      }
    }

    if (sentences.length > MAX_SENTENCES) {
      add(
        id,
        'sentence-count',
        'warning',
        'ste.too_many_sentences',
        { count: sentences.length, max: MAX_SENTENCES },
        text,
      );
    }
  }
  return issues;
}
