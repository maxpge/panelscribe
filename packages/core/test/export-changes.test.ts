// Tests of findExportChanges (docs/M3-DESIGN.md Sections 5.6 and 16.1).
//
// - Each rule finds its case, and it does not find the canonical form of the case.
// - All fixtures with the tag "pandoc-changes" give one or more places.
// - All canonical fixtures give no place.
// - The other fixtures give a maximum of 10 places with no Pandoc change. The test lists them.

import { describe, expect, it } from 'vitest';
import {
  EXPORT_CHANGE_RULES,
  exportChangeIssue,
  findExportChanges,
  readMarkdownFile,
  writeMarkdownFileUnchecked,
  type ExportChangeRule,
} from '../src/index.js';
import { loadFixtures } from './helpers/markdown-fixtures.js';
import { makeDocument } from './helpers/markdown-document.js';
import { minimumTimeOf } from './helpers/markdown-performance.js';

/** The maximum number of places in fixtures whose Pandoc reading does not change (Section 16.1). */
const FALSE_PLACE_LIMIT = 10;
/** The time limit for the document of M2-DESIGN.md Section 12.5. */
const DOCUMENT_LIMIT_MS = 200;

/** The canonical text of a file: the text that the editor writes at the first save. */
function canonicalOf(text: string): string {
  return writeMarkdownFileUnchecked(readMarkdownFile(text));
}

function rulesOf(text: string): ExportChangeRule[] {
  return findExportChanges(text, canonicalOf(text)).map((place) => place.rule);
}

/** The rules for a text, also if the text is canonical: the second argument is never equal. */
function allRulesOf(text: string): ExportChangeRule[] {
  return findExportChanges(text, `${text}\u0000`).map((place) => place.rule);
}

/**
 * The places in fixtures with no Pandoc change (Section 16.1). Each entry is "<fixture>:<line> <rule>".
 * The rules give no such place at this time.
 */
const KNOWN_FALSE_PLACES: readonly string[] = [];

/** One input for each rule. The first line of each input has the place, if not noted. */
const RULE_CASES: Readonly<Record<ExportChangeRule, string>> = {
  emphasis: '**Terms.**Tumour volume grew.\n',
  'backtick-run': 'x ````a```b\n',
  'link-title-parentheses': '[the method](methods.html (Methods))\n',
  'reference-link': '[x][l](u)\n',
  'empty-container-start': '-\n\n  a\n',
  'footnote-lazy-call': 'x[^1] and y[^2]\n\n[^1]: a\n[^2] b\n\n[^2]: c\n',
  'footnote-first-line': 'x[^1]\n\n[^1]: # Heading\n',
  'list-after-quote': '> - x\n- the\n',
  'tab-after-marker': '- \t<div>\n  </div>\n',
  'tex-environment': 'a \\begin{x}y\n\nz\\end{x}\n',
  'math-depth': `$${'{'.repeat(65)}x${'}'.repeat(65)}$\n`,
  'list-depth': `${'- '.repeat(101)}x\n`,
  'edge-hard-break': 'Weight in kg\\\n\nNext line.\n',
  'carriage-return': 'First line.\rSecond line.\n',
  'div-lazy-line': '> ::: note\nText.\n> :::\n',
  'heading-attributes-two-lines': '## Data {#sec:data\n.unnumbered}\n',
  'ordered-item-dashes': '1. ```\n   ---\n   title: Growth\n   ---\n   ```\n',
  'bracket-in-span': '[[a]{k="x]y"}]{.c}\n',
};

describe('the rules of findExportChanges', () => {
  it('has one case for each rule', () => {
    expect(Object.keys(RULE_CASES).sort()).toEqual([...EXPORT_CHANGE_RULES].sort());
  });

  for (const rule of EXPORT_CHANGE_RULES) {
    it(`finds the rule ${rule}`, () => {
      const text = RULE_CASES[rule];
      expect(text).not.toBe(canonicalOf(text));
      expect(rulesOf(text)).toContain(rule);
    });
  }

  it('gives no place if the text is canonical', () => {
    for (const text of Object.values(RULE_CASES)) {
      const canonical = canonicalOf(text);
      expect(findExportChanges(canonical, canonical)).toEqual([]);
      expect(findExportChanges(text, text)).toEqual([]);
    }
  });

  it('gives no place if the canonical text is the body of the text', () => {
    const text = '---\nid: a\n---\n\nText **Terms.**Tumour.\n';
    expect(findExportChanges(text, readMarkdownFile(text).body)).toEqual([]);
  });

  it('gives the line in the file, with the front matter, and the column', () => {
    const text = '---\nid: growth\ntitle: Growth\n---\n\nFirst line.\n\nA **(A)**Tumour grew.\n';
    const [place] = findExportChanges(text, canonicalOf(text));
    expect(place).toEqual({
      line: 8,
      column: 3,
      rule: 'emphasis',
      excerpt: 'A **(A)**Tumour grew.',
    });
  });

  it('gives a short excerpt', () => {
    const text = `${'word '.repeat(30)}**Terms.**Tumour.\n`;
    const [place] = findExportChanges(text, canonicalOf(text));
    expect([...(place?.excerpt ?? '')]).toHaveLength(60);
  });

  it('does not find a delimiter with a backslash, in code or between spaces', () => {
    for (const text of [
      '\\*\\*Terms.\\*\\*Tumour.\n',
      'Run `a**b**c` now **x**.\n',
      'The values 2 * 3 and 4 * 5.\n',
      'snake_case_name and other_name\n',
      '```\n**Terms.**Tumour\n```\n',
    ]) {
      expect(allRulesOf(text)).toEqual([]);
    }
  });

  it('does not find escaped brackets in a span', () => {
    expect(allRulesOf('[[a]{k="x\\]y"}]{.c}\n')).toEqual([]);
  });

  it('does not find a hard break in the middle of a paragraph', () => {
    expect(allRulesOf('First\\\nsecond line.\n')).toEqual([]);
  });

  it('makes a warning for the problem list', () => {
    const issue = exportChangeIssue('sections/results.md', {
      line: 3,
      column: 4,
      rule: 'emphasis',
      excerpt: '**Terms.**Tumour',
    });
    expect(issue).toEqual({
      code: 'editor.export_change',
      severity: 'warning',
      path: 'sections/results.md',
      messageKey: 'validate.export_change_emphasis',
      params: { line: 3, column: 4, excerpt: '**Terms.**Tumour' },
    });
  });

  it(`checks the document of M2-DESIGN.md Section 12.5 in less than ${DOCUMENT_LIMIT_MS} ms`, () => {
    const text = makeDocument();
    const changed = `${text} `;
    let places = 0;
    const time = minimumTimeOf(() => {
      places = findExportChanges(text, changed).length;
    }, 3);
    expect(places).toBe(0);
    expect(time).toBeLessThan(DOCUMENT_LIMIT_MS);
  });
});

describe('findExportChanges on the Markdown fixtures', () => {
  const fixtures = loadFixtures();

  it('finds one or more places in each fixture with the tag "pandoc-changes"', () => {
    const changes = fixtures.filter((fixture) => fixture.tags.includes('pandoc-changes'));
    expect(changes).toHaveLength(39);
    const missed = changes
      .filter((fixture) => findExportChanges(fixture.input, fixture.output).length === 0)
      .map((fixture) => fixture.id);
    expect(missed).toEqual([]);
  });

  it('finds no place in a canonical fixture', () => {
    const found = fixtures
      .filter((fixture) => fixture.input === fixture.output)
      .filter((fixture) => findExportChanges(fixture.input, fixture.output).length > 0)
      .map((fixture) => fixture.id);
    expect(found).toEqual([]);
  });

  it(`finds a maximum of ${FALSE_PLACE_LIMIT} places in the other fixtures`, () => {
    const places = fixtures
      .filter(
        (fixture) => !fixture.tags.includes('pandoc-changes') && fixture.input !== fixture.output,
      )
      .flatMap((fixture) =>
        findExportChanges(fixture.input, fixture.output).map(
          (place) => `${fixture.id}:${place.line} ${place.rule}`,
        ),
      );
    expect(places).toEqual(KNOWN_FALSE_PLACES);
    expect(places.length).toBeLessThanOrEqual(FALSE_PLACE_LIMIT);
  });
});
