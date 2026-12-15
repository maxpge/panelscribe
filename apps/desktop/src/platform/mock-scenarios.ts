// The project files of the M3 scenarios of the mock adapter (docs/M3-DESIGN.md Section 16.3).
//
// - "rich": the introduction has citations, references, inline and display math, a footnote, a div,
//   a span, labels, raw HTML and a list.
// - "large": sections/discussion.md is the document test of docs/M2-DESIGN.md Section 12.5.
// - "limits": one file for each read-only reason that a file on the disk can cause (Section 5.4).
// - "hostile": the files of fixtures/projects/hostile (Section 13.3).
// - "manylabels": the minimal files with a references lock of 1,000 items (speed test P8, Section 14.1).
// - "spellcheck": the document test with a block of misspelled words (speed test P9, Section 14.1).

import { makeDocument } from '../../../../packages/core/test/helpers/markdown-document';
import { MOCK_PROJECT_FILES, type MockFile } from './mock-project';
import { MOCK_MISSPELLED_WORDS } from './mock-spelling';

/** The scenarios of this module. */
export type ProjectScenario = 'rich' | 'large' | 'limits' | 'hostile' | 'manylabels' | 'spellcheck';

/**
 * The document test with a block of `count` misspelled words at the end. The scenario "spellcheck" uses
 * it for the speed test of the spell check (docs/M3-DESIGN.md Section 14.1, budget P9). The mock marks
 * each word of MOCK_MISSPELLED_WORDS, so the block gives a known number of spelling marks.
 */
export function spellCheckDocument(count: number): string {
  const words = Array.from(
    { length: count },
    (_, index) => MOCK_MISSPELLED_WORDS[index % MOCK_MISSPELLED_WORDS.length],
  );
  return `${makeDocument()}\n\n## Spelling\n\n${words.join(' ')}.\n`;
}

/**
 * A references lock file with `count` items. The scenario "manylabels" uses it for the speed test of
 * the "@" picker (docs/M3-DESIGN.md Section 14.1, budget P8: 1,000 items, key to list under 50 ms).
 */
export function manyReferences(count: number): string {
  const items: Record<string, unknown> = {};
  for (let index = 1; index <= count; index += 1) {
    const key = `ref${String(index).padStart(4, '0')}`;
    items[key] = {
      uri: null,
      csl: {
        id: key,
        type: 'article-journal',
        title: `Study number ${index} of protein X in mice`,
        author: [{ family: `Author${index}`, given: 'A' }],
        issued: { 'date-parts': [[2000 + (index % 25)]] },
      },
    };
  }
  return JSON.stringify({ format_version: 1, items }, null, 2);
}

const PROJECT_FILE = 'panelscribe.yaml';

/** The canonical text of sections/introduction.md in the scenario "rich". */
export const RICH_INTRODUCTION = `## Background {#sec:background}

Tumours change the levels of many proteins [@smith2020; see @lee2021, p. 3]. @smith2020 measured X in 40 tumours. The growth rate was $k = 0.12 \\pm 0.02$ per day (@fig:growth.volume) and the cohort is in @tab:cohort. Water is H<sub>2</sub>O.[^1] A [key result]{.highlight} has a span.

$$ V(t) = V_0 e^{kt} $$ {#eq:growth}

::: {#box:aim .box}
**Aim.** Find the function of X in tumour growth (@eq:growth).
:::

<!-- A raw HTML comment. The editor keeps it. -->

- First item with *emphasis*.
- Second item with \`code\`.

[^1]: A footnote with a citation [@lee2021].
`;

/**
 * The files of the scenario "limits". Each key is a section ID (sections/<id>.md) or a Result ID
 * (results/<id>.md). The reasons "session" (scenario "read-only-locked"), "check" and "worker" do not
 * come from a file on the disk at the open: each file that the parser reads, the writer can write.
 */
export const LIMIT_SECTIONS = {
  /** 120 levels of block quotes: more than the depth limit of 100. */
  'limit-too-deep': 'tooDeep',
  /** More than 5 MiB of UTF-8. */
  'limit-too-large': 'tooLarge',
  /** 4.5 MiB of the document test. The open in the worker takes more than 2 s. */
  'limit-time': 'timeLimit',
  /** "*foo**bar*": the first save changes how Pandoc reads the text (M2-DESIGN.md Section 8.2). */
  'limit-export-change': 'exportChange',
  /** The project file names this section, but the file does not exist. */
  'limit-missing': 'missing',
  /** The file is not UTF-8 text. */
  'limit-read-failed': 'readFailed',
} as const;

/** The Result of the scenario "limits" with a front matter that has no closing line. */
export const LIMIT_RESULT = 'limit-front-matter';

/** The size of the text of "limit-too-large": 5 MiB and 6 bytes. */
const TOO_LARGE_BYTES = 5 * 1024 * 1024 + 6;
/** The size of the text of "limit-time", in characters. */
const TIME_LIMIT_CHARACTERS = 4.5 * 1024 * 1024;

/** Repeat a text up to a minimum length. */
function repeatTo(text: string, length: number): string {
  return text.repeat(Math.ceil(length / text.length));
}

/** Add IDs to the lists "sections" and "story" of panelscribe.yaml. */
function addToLists(yaml: string, sections: readonly string[], story: readonly string[]): string {
  const add = (text: string, key: string, ids: readonly string[]): string =>
    ids.length === 0
      ? text
      : text.replace(
          new RegExp(`^${key}: \\[(.*)\\]$`, 'm'),
          (_line, items: string) => `${key}: [${items}, ${ids.join(', ')}]`,
        );
  return add(add(yaml, 'sections', sections), 'story', story);
}

/** The files of the scenario "limits". */
function limitFiles(base: ReadonlyMap<string, MockFile>): Map<string, MockFile> {
  const files = new Map(base);
  const text = (value: string): MockFile => ({ kind: 'text', text: value });
  const project = base.get(PROJECT_FILE);
  if (project?.kind === 'text') {
    files.set(
      PROJECT_FILE,
      text(addToLists(project.text, Object.keys(LIMIT_SECTIONS), [LIMIT_RESULT])),
    );
  }
  files.set('sections/limit-too-deep.md', text(`${'> '.repeat(120)}A quote in 120 quotes.\n`));
  files.set(
    'sections/limit-too-large.md',
    text(`${repeatTo('Large text. ', TOO_LARGE_BYTES).slice(0, TOO_LARGE_BYTES - 1)}\n`),
  );
  files.set('sections/limit-time.md', text(repeatTo(makeDocument(), TIME_LIMIT_CHARACTERS)));
  files.set('sections/limit-export-change.md', text('*foo**bar*\n'));
  files.set('sections/limit-read-failed.md', { kind: 'binary', url: 'mock:limit-read-failed' });
  files.set(
    `results/${LIMIT_RESULT}.md`,
    text(
      `---\nid: ${LIMIT_RESULT}\ntitle: A Result with no closing line\n\nThe front matter of this Result has no closing line.\n`,
    ),
  );
  return files;
}

const HOSTILE_PREFIX = '../../../../fixtures/projects/hostile/';

// The text files of the hostile fixture of part C. The glob gives an empty object if the folder does
// not exist. The SVG files are text here: thus the build does not copy them as assets.
const hostileText = import.meta.glob<string>(
  '../../../../fixtures/projects/hostile/**/*.{yaml,yml,md,json,csv,svg,txt,R,py}',
  { query: '?raw', import: 'default', eager: true },
);

/** The files of fixtures/projects/hostile, or null if the fixture does not exist. */
export function hostileFiles(): Map<string, MockFile> | null {
  const files = new Map<string, MockFile>();
  for (const [key, text] of Object.entries(hostileText)) {
    if (key.startsWith(HOSTILE_PREFIX)) {
      files.set(key.slice(HOSTILE_PREFIX.length), { kind: 'text', text });
    }
  }
  return files.size === 0 ? null : files;
}

/**
 * The project files of a scenario. The other scenarios and null use the files of
 * fixtures/projects/minimal. The scenario "hostile" uses them too if the hostile fixture does not exist.
 */
export function scenarioFiles(
  scenario: string | null,
  base: ReadonlyMap<string, MockFile> = MOCK_PROJECT_FILES,
): ReadonlyMap<string, MockFile> {
  switch (scenario) {
    case 'rich':
      return new Map(base).set('sections/introduction.md', {
        kind: 'text',
        text: RICH_INTRODUCTION,
      });
    case 'large':
      return new Map(base).set('sections/discussion.md', { kind: 'text', text: makeDocument() });
    case 'limits':
      return limitFiles(base);
    case 'hostile':
      return hostileFiles() ?? base;
    case 'manylabels':
      return new Map(base).set('references/references.lock.json', {
        kind: 'text',
        text: manyReferences(1000),
      });
    case 'spellcheck':
      return new Map(base).set('sections/discussion.md', {
        kind: 'text',
        text: spellCheckDocument(500),
      });
    default:
      return base;
  }
}
