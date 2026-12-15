// The document of the speed tests (docs/M2-DESIGN.md Section 12.5). markdown-performance.test.ts,
// word-count.test.ts and the mock scenario "large" of the desktop application use it.

export const WORDS = [
  'the',
  'tumour',
  'volume',
  'grew',
  'faster',
  'in',
  'mice',
  'with',
  'high',
  'levels',
  'of',
  'protein',
  'X',
  'and',
  'we',
  'measured',
  'it',
  'every',
  'three',
  'days',
  'cells',
  'model',
  'data',
  'showed',
  'a',
  'small',
  'change',
  'after',
  'treatment',
  'group',
  'control',
  'mean',
  'was',
  'not',
  'different',
  'from',
  'zero',
  'at',
  'day',
  '21',
  'but',
  'the',
  'effect',
  'stayed',
  'for',
  'two',
  'weeks',
  'é',
];

/** A small pseudo-random number generator with a fixed seed. Thus the document is always the same. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The counts of the document of Section 12.5. */
export const DOCUMENT_COUNTS = {
  words: 20_000,
  citationGroups: 300,
  inlineMath: 50,
  displayMath: 20,
  footnotes: 10,
  tables: 5,
  lists: 3,
};

/** The paragraphs that a table follows. */
export const TABLE_PARAGRAPHS = [10, 50, 90, 130, 170];
/** The paragraphs that a list follows. */
export const LIST_PARAGRAPHS = [30, 96, 162];

/** The word counts of the document, from the generator (docs/M3-DESIGN.md Section 8.5). */
export interface DocumentWords {
  text: number;
  footnotes: number;
  tables: number;
  beforeFirstHeading: number;
  /** The words of each "## Section" heading and of the text up to the next heading. */
  sections: number[];
}

/**
 * The words of each insert, by the rules WC3 to WC7. A bracketed group with a citation and a reference
 * counts 2 words for the reference, 1 word for the prefix "see" and 2 words for the suffix "p. 3".
 * A textual citation counts 2 words for its suffix "p. 1". Inline math counts 1 word.
 */
const INSERT_WORDS = { bracketed: 5, textual: 2, inlineMath: 1, displayMath: 0, footnote: 0 };
/** A table has a header row of 4 words and 6 rows of 5 words (a number, 3 words and inline math). */
const TABLE_WORDS = 4 + 6 * 5;
/** A list has 5 items of 2 words. */
const LIST_WORDS = 5 * 2;
/** A footnote definition: "A note with <word> and @smith1." The citation counts 0 words. */
const FOOTNOTE_WORDS = 5;
/** "## Section 1": 2 words. */
const HEADING_WORDS = 2;

/**
 * Make the document of M2-DESIGN.md Section 12.5. It has 20,000 words in paragraphs of 100 words, and
 * headings. It also has 300 citation groups, 50 inline math nodes, 20 display math nodes, 10 footnotes,
 * 5 tables and 3 lists. The generator also counts the words of the document, separately from
 * countManuscriptWords.
 */
export function makeCountedDocument(): { text: string; words: DocumentWords } {
  const next = random(12_345);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const paragraphs = DOCUMENT_COUNTS.words / 100;
  // Each paragraph gets an equal part of the inline items. The remainder goes to the first paragraphs.
  const share = (count: number, index: number): number =>
    Math.floor(count / paragraphs) + (index < count % paragraphs ? 1 : 0);
  const blocks: string[] = [];
  const words: DocumentWords = {
    text: 0,
    footnotes: 0,
    tables: 0,
    beforeFirstHeading: 0,
    sections: [],
  };
  const addText = (count: number): void => {
    words.text += count;
    const last = words.sections.length - 1;
    if (last < 0) words.beforeFirstHeading += count;
    else words.sections[last] = (words.sections[last] ?? 0) + count;
  };
  let note = 0;
  for (let index = 0; index < paragraphs; index += 1) {
    if (index % 20 === 0) {
      blocks.push(`## Section ${index / 20 + 1}`);
      words.sections.push(0);
      addText(HEADING_WORDS);
    }
    const paragraphWords = Array.from({ length: 100 }, () => pick(WORDS));
    let count = paragraphWords.length;
    const inserts: string[] = [];
    for (let item = 0; item < share(DOCUMENT_COUNTS.citationGroups, index); item += 1) {
      const bracketed = next() < 0.5;
      inserts.push(
        bracketed
          ? `[see @smith${item}${index}, p. ${item + 3}; @fig:growth]`
          : `@lee${index}${item} [p. ${item + 1}]`,
      );
      count += bracketed ? INSERT_WORDS.bracketed : INSERT_WORDS.textual;
    }
    for (let item = 0; item < share(DOCUMENT_COUNTS.inlineMath, index); item += 1) {
      inserts.push(`$x_${item} + \\alpha^2$`);
      count += INSERT_WORDS.inlineMath;
    }
    for (let item = 0; item < share(DOCUMENT_COUNTS.displayMath, index); item += 1) {
      inserts.push(`$$ \\frac{a}{b} = ${item} $$`);
      count += INSERT_WORDS.displayMath;
    }
    if (index % (paragraphs / DOCUMENT_COUNTS.footnotes) === 0) {
      note += 1;
      inserts.push(`[^${note}]`);
      count += INSERT_WORDS.footnote;
    }
    // Each insert replaces no word. It goes after a word, so the text keeps 100 words.
    for (const insert of inserts) {
      const at = Math.floor(next() * paragraphWords.length);
      paragraphWords[at] = `${paragraphWords[at] ?? ''} ${insert}`;
    }
    blocks.push(`${paragraphWords.join(' ')}.`);
    addText(count);
    if (TABLE_PARAGRAPHS.includes(index)) {
      const rows = Array.from(
        { length: 6 },
        (_, row) => `| ${row} | ${pick(WORDS)} ${pick(WORDS)} | $x_${row}$ | ${pick(WORDS)} |`,
      );
      blocks.push(['| ID | Group | Value | Note |', '|---|:--|--:|:-:|', ...rows].join('\n'));
      words.tables += TABLE_WORDS;
    }
    if (LIST_PARAGRAPHS.includes(index)) {
      blocks.push(
        Array.from({ length: 5 }, (_, item) => `${item + 1}. ${pick(WORDS)} ${pick(WORDS)}`).join(
          '\n',
        ),
      );
      addText(LIST_WORDS);
    }
  }
  for (let index = 1; index <= DOCUMENT_COUNTS.footnotes; index += 1) {
    blocks.push(`[^${index}]: A note with ${pick(WORDS)} and @smith${index}.`);
    words.footnotes += FOOTNOTE_WORDS;
  }
  return { text: `${blocks.join('\n\n')}\n`, words };
}

/** The text of the document of M2-DESIGN.md Section 12.5. */
export function makeDocument(): string {
  return makeCountedDocument().text;
}
