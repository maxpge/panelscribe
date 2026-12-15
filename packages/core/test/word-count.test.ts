// Tests of the word count (docs/M3-DESIGN.md Section 8). One test for each rule WC1 to WC12, the part
// tree, a heading in a div, a file with no heading and the document test of M2-DESIGN.md Section 12.5.

import { describe, expect, it } from 'vitest';
import {
  countManuscriptWords,
  countTextWords,
  readMarkdownFile,
  type ManuscriptWordCount,
} from '../src/index.js';
import { makeCountedDocument } from './helpers/markdown-document.js';
import { minimumTimeOf } from './helpers/markdown-performance.js';

/** The time limit of the document test (Section 8.5). */
const DOCUMENT_LIMIT_MS = 50;

function count(text: string): ManuscriptWordCount {
  return countManuscriptWords(readMarkdownFile(text).tree);
}

function words(text: string): number {
  return count(text).text;
}

describe('the word count rules', () => {
  it('WC1: counts groups between white space with a letter or a digit', () => {
    expect(countTextWords('well-known 3.5 e.g. – end')).toBe(4);
    expect(countTextWords('')).toBe(0);
    expect(countTextWords('a b\tc\nd')).toBe(4);
    expect(words('The well-known value is 3.5, e.g. in mice – not in rats.\n')).toBe(11);
    expect(words('– … ( )\n')).toBe(0);
  });

  it('WC2: joins adjacent text nodes, and a line end and a hard break are white space', () => {
    expect(words('**bold**text\n')).toBe(1);
    expect(words('un*der*line and [li]{.c}nk\n')).toBe(3);
    expect(words('first\nsecond\n')).toBe(2);
    expect(words('first\\\nsecond\n')).toBe(2);
  });

  it('WC3: a group of citations counts 0 words, but its prefixes and suffixes count', () => {
    expect(words('Growth stopped [@smith2020].\n')).toBe(2);
    expect(words('Growth stopped [@smith2020; @lee2021].\n')).toBe(2);
    expect(words('Growth stopped [see @smith2020, p. 3].\n')).toBe(5);
    expect(words('As @smith2020 showed.\n')).toBe(2);
  });

  it('WC4: a group with a reference counts 2 words', () => {
    expect(words('Growth stopped (@fig:growth).\n')).toBe(4);
    expect(words('Growth stopped [@fig:growth.a; @fig:growth.b].\n')).toBe(4);
    expect(words('Growth stopped [@fig:growth; @smith2020].\n')).toBe(4);
    expect(words('See @tab:cohort.\n')).toBe(3);
  });

  it('WC5: inline math counts 1 word, display math counts 0 words', () => {
    expect(words('The value $x^2 + y$ grew.\n')).toBe(4);
    expect(words('The value $$x^2 + y$$ grew.\n')).toBe(3);
    expect(words('Value$x$.\n')).toBe(1);
  });

  it('WC6: inline code counts by WC1, a code block counts 0 words', () => {
    expect(words('Run `npm test` now.\n')).toBe(4);
    expect(words('Text.\n\n```\nnot counted at all\n```\n')).toBe(1);
  });

  it('WC7: footnote definitions count separately, a footnote reference counts 0 words', () => {
    const result = count('Growth stopped[^1] here.\n\n[^1]: A note with four words.\n');
    expect(result.text).toBe(3);
    expect(result.footnotes).toBe(5);
  });

  it('WC8: table cells count separately', () => {
    const result = count('Text here.\n\n| Group | Value |\n|---|---|\n| control mice | $x$ |\n');
    expect(result.text).toBe(2);
    expect(result.tables).toBe(5);
  });

  it('WC9: raw nodes, span anchors and comment anchors count 0 words', () => {
    expect(words('A <b>raw</b> word.\n')).toBe(3);
    expect(words('<div>\nraw block words\n</div>\n\nText.\n')).toBe(1);
    expect(words('A []{#here} word.\n')).toBe(2);
    expect(
      words(
        'A [comment text here]{.comment-start comment-id="0" author="A" date="2024-01-01T00:00:00Z"}' +
          'word[]{.comment-end comment-id="0"} end.\n',
      ),
    ).toBe(3);
  });

  it('WC10: the text of a link counts, its URL does not', () => {
    expect(words('See [the method](https://example.org/a/b/c) here.\n')).toBe(4);
    expect(words('See <https://example.org/a> here.\n')).toBe(3);
  });

  it('WC11: a heading counts in the text and in its part', () => {
    const result = count('# Results of the study\n\nTwo words.\n');
    expect(result.text).toBe(6);
    expect(result.parts).toEqual([
      { headingIndex: 0, level: 1, title: 'Results of the study', own: 6, total: 6 },
    ]);
  });

  it('WC12: the front matter of a Result file does not count', () => {
    const text = '---\nid: growth\ntitle: Tumour growth needs X\n---\n\nFour words of text.\n';
    expect(words(text)).toBe(4);
  });
});

describe('the parts of the word count', () => {
  it('gives own and total values for nested headings (levels 1, 2, 3, 2, 1)', () => {
    const result = count(
      [
        'Before the first heading.',
        '# One',
        'a b',
        '## Two',
        'c d e',
        '### Three',
        'f',
        '## Four',
        'g h',
        '# Five',
        'i',
        '',
      ].join('\n\n'),
    );
    expect(result.beforeFirstHeading).toBe(4);
    expect(result.parts.map((part) => [part.level, part.title, part.own, part.total])).toEqual([
      [1, 'One', 3, 12],
      [2, 'Two', 4, 6],
      [3, 'Three', 2, 2],
      [2, 'Four', 3, 3],
      [1, 'Five', 2, 2],
    ]);
    expect(result.parts.map((part) => part.headingIndex)).toEqual([0, 1, 2, 3, 4]);
    const own = result.parts.reduce((sum, part) => sum + part.own, 0);
    expect(result.text).toBe(result.beforeFirstHeading + own);
  });

  it('gives a part to a heading in a div, a quote and a list', () => {
    const result = count(
      [
        '# Main',
        'Text.',
        '::: {#box:terms .box}',
        '## Box title',
        'Box text here.',
        ':::',
        '> ### Quoted heading',
        '',
        '- #### Item heading',
        '',
      ].join('\n\n'),
    );
    expect(result.parts.map((part) => [part.headingIndex, part.level, part.title])).toEqual([
      [0, 1, 'Main'],
      [1, 2, 'Box title'],
      [2, 3, 'Quoted heading'],
      [3, 4, 'Item heading'],
    ]);
    expect(result.parts[0]?.total).toBe(result.text);
  });

  it('gives no part to a heading in a footnote definition', () => {
    const result = count('# Main\n\nText[^1].\n\n[^1]: Note.\n\n    ## Note heading\n');
    expect(result.parts).toHaveLength(1);
    expect(result.footnotes).toBe(3);
  });

  it('counts a file with no heading', () => {
    const result = count('One two three.\n\nFour five.\n');
    expect(result).toEqual({ text: 5, footnotes: 0, tables: 0, beforeFirstHeading: 5, parts: [] });
  });

  it('counts an empty file', () => {
    expect(count('')).toEqual({
      text: 0,
      footnotes: 0,
      tables: 0,
      beforeFirstHeading: 0,
      parts: [],
    });
  });

  it('gives the plain text of a heading as the title', () => {
    const result = count(
      '## The *effect* of [X]{.gene} on `y` and $z$ (@fig:a)[^1]\n\n[^1]: Note.\n',
    );
    expect(result.parts[0]?.title).toBe('The effect of X on y and z (@fig:a)');
  });
});

describe('the word count of the document test (M2-DESIGN.md Section 12.5)', () => {
  const document = makeCountedDocument();
  const tree = readMarkdownFile(document.text).tree;

  it('gives the totals of the generator', () => {
    const result = countManuscriptWords(tree);
    expect(result.text).toBe(document.words.text);
    expect(result.footnotes).toBe(document.words.footnotes);
    expect(result.tables).toBe(document.words.tables);
    expect(result.beforeFirstHeading).toBe(document.words.beforeFirstHeading);
    expect(result.parts.map((part) => part.own)).toEqual(document.words.sections);
  });

  it(`counts the words in less than ${DOCUMENT_LIMIT_MS} ms`, () => {
    const time = minimumTimeOf(() => countManuscriptWords(tree), 5);
    expect(time).toBeLessThan(DOCUMENT_LIMIT_MS);
  });
});
