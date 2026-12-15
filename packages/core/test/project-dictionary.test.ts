// Tests of the project dictionary (docs/FORMAT.md Section 4.8, docs/M3-DESIGN.md Section 10.4) and of
// the built-in word list (docs/M3-DESIGN.md Section 10.3).

import { describe, expect, it } from 'vitest';
import {
  MAX_DICTIONARY_BYTES,
  MAX_DICTIONARY_WORDS,
  PROJECT_DICTIONARY_FILE,
  ProjectDictionaryError,
  SCIENCE_WORDS,
  addToProjectDictionary,
  hasWordForm,
  isScienceWord,
  makeWordForms,
  parseProjectDictionary,
  projectDictionaryIssues,
  validateProjectFolder,
  type ProjectReader,
} from '../src/index.js';

describe('parseProjectDictionary', () => {
  it('reads one word on each line and ignores comments and empty lines', () => {
    const text = '# The words of the X growth paper\norganoid\n\n  Panelscribe  \nxenografted\n';
    expect(parseProjectDictionary(text)).toEqual({
      words: ['organoid', 'Panelscribe', 'xenografted'],
      problems: [],
    });
  });

  it('accepts CRLF line ends and a byte order mark', () => {
    expect(parseProjectDictionary('﻿alpha\r\nbeta\r\n').words).toEqual(['alpha', 'beta']);
  });

  it('normalizes to NFC and changes U+2019 to an apostrophe', () => {
    const { words } = parseProjectDictionary('café\nHodgkin’s\n');
    expect(words).toEqual(['café', "Hodgkin's"]);
  });

  it('removes duplicate words', () => {
    expect(parseProjectDictionary('alpha\nalpha\nbeta\n').words).toEqual(['alpha', 'beta']);
  });

  it('reports a word with white space and a word that is too long', () => {
    const text = `two words\n${'a'.repeat(65)}\n${'b'.repeat(64)}\n`;
    const result = parseProjectDictionary(text);
    expect(result.words).toEqual(['b'.repeat(64)]);
    expect(result.problems).toEqual([
      { line: 1, reason: 'white_space' },
      { line: 2, reason: 'too_long' },
    ]);
  });

  it('counts the length in code points', () => {
    expect(parseProjectDictionary(`${'µ'.repeat(64)}\n`).problems).toEqual([]);
  });

  it(`ignores the words after ${MAX_DICTIONARY_WORDS} words`, () => {
    const lines = Array.from({ length: MAX_DICTIONARY_WORDS + 2 }, (_, index) => `w${index}`);
    const result = parseProjectDictionary(`${lines.join('\n')}\n`);
    expect(result.words).toHaveLength(MAX_DICTIONARY_WORDS);
    expect(result.problems).toEqual([{ line: MAX_DICTIONARY_WORDS + 1, reason: 'too_many_words' }]);
  });

  it(`ignores the lines after ${MAX_DICTIONARY_BYTES} bytes`, () => {
    // Each line has 64 characters and LF: 65 bytes.
    const count = Math.ceil(MAX_DICTIONARY_BYTES / 65) + 10;
    const lines = Array.from({ length: count }, (_, index) => String(index).padStart(64, 'x'));
    const result = parseProjectDictionary(`${lines.join('\n')}\n`);
    const first = Math.floor(MAX_DICTIONARY_BYTES / 65) + 1;
    expect(result.words).toHaveLength(first - 1);
    expect(result.problems).toEqual([{ line: first, reason: 'too_large' }]);
  });
});

describe('the match rules', () => {
  it('accepts the word, the word with a capital first letter and the word in capitals', () => {
    const forms = makeWordForms(['organoid', 'Panelscribe']);
    expect(hasWordForm(forms, 'organoid')).toBe(true);
    expect(hasWordForm(forms, 'Organoid')).toBe(true);
    expect(hasWordForm(forms, 'ORGANOID')).toBe(true);
    expect(hasWordForm(forms, 'OrgaNoid')).toBe(false);
    expect(hasWordForm(forms, 'Panelscribe')).toBe(true);
    expect(hasWordForm(forms, 'PANELSCRIBE')).toBe(true);
    expect(hasWordForm(forms, 'panelscribe')).toBe(false);
  });

  it('changes U+2019 in the text to an apostrophe', () => {
    expect(hasWordForm(makeWordForms(["Hodgkin's"]), 'Hodgkin’s')).toBe(true);
  });
});

describe('addToProjectDictionary', () => {
  it('adds a word before the first word that comes after it', () => {
    const text = '# Words\nalpha\ngamma\n';
    expect(addToProjectDictionary(text, 'beta')).toBe('# Words\nalpha\nbeta\ngamma\n');
  });

  it('adds a word at the end if no word comes after it', () => {
    expect(addToProjectDictionary('alpha\n', 'zeta')).toBe('alpha\nzeta\n');
  });

  it('uses the UTF-16 code unit order: capital letters come first', () => {
    expect(addToProjectDictionary('Beta\nalpha\n', 'Alpha')).toBe('Alpha\nBeta\nalpha\n');
    expect(addToProjectDictionary('Beta\nalpha\n', 'gamma')).toBe('Beta\nalpha\ngamma\n');
  });

  it('does not move other lines of a file that is not in order', () => {
    const text = 'zeta\n# comment\nalpha\n\nbeta\n';
    expect(addToProjectDictionary(text, 'delta')).toBe('delta\nzeta\n# comment\nalpha\n\nbeta\n');
  });

  it('makes a new file and completes the last line', () => {
    expect(addToProjectDictionary('', 'alpha')).toBe('alpha\n');
    expect(addToProjectDictionary('beta', 'alpha')).toBe('alpha\nbeta\n');
  });

  it('keeps CRLF line ends', () => {
    expect(addToProjectDictionary('alpha\r\ngamma\r\n', 'beta')).toBe('alpha\r\nbeta\r\ngamma\r\n');
  });

  it('gives the same text for a word that is in the file', () => {
    expect(addToProjectDictionary('alpha\n', 'alpha')).toBe('alpha\n');
    expect(addToProjectDictionary('it’s\n', "it's")).toBe('it’s\n');
  });

  it('normalizes the word', () => {
    expect(addToProjectDictionary('', ' Hodgkin’s ')).toBe("Hodgkin's\n");
  });

  it('refuses a word that is not valid', () => {
    const reason = (word: string, text = ''): string | null => {
      try {
        addToProjectDictionary(text, word);
        return null;
      } catch (error) {
        return error instanceof ProjectDictionaryError ? error.reason : 'other';
      }
    };
    expect(reason('')).toBe('empty');
    expect(reason('#tag')).toBe('comment');
    expect(reason('two words')).toBe('white_space');
    expect(reason('a'.repeat(65))).toBe('too_long');
    const full = `${Array.from({ length: MAX_DICTIONARY_WORDS }, (_, index) => `w${index}`).join('\n')}\n`;
    expect(reason('new', full)).toBe('too_many_words');
  });
});

describe('the project check of dictionary.txt', () => {
  it('gives a warning with the code dictionary.invalid_entry and the line', () => {
    const issues = projectDictionaryIssues('ok\ntwo words\n');
    expect(issues).toEqual([
      {
        code: 'dictionary.invalid_entry',
        severity: 'warning',
        path: PROJECT_DICTIONARY_FILE,
        messageKey: 'validate.dictionary_word_white_space',
        params: { line: 2, limit: 64 },
      },
    ]);
  });

  it('runs in validateProjectFolder', async () => {
    const files = new Map<string, string>([
      [
        'panelscribe.yaml',
        'format_version: 1\nproject_id: 6f1c2b8e-4c1a-4f8e-9d2a-1b3c4d5e6f70\ntitle: T\n' +
          'authors: []\nprofile: nature\nsections: []\nstory: []\n',
      ],
      ['dictionary.txt', `${'a'.repeat(70)}\n`],
    ]);
    const reader: ProjectReader = {
      readText: (path) => Promise.resolve(files.get(path) ?? null),
      listDir: (path) => Promise.resolve(path === '' ? [...files.keys()] : null),
    };
    const report = await validateProjectFolder(reader);
    const dictionary = report.issues.filter((issue) => issue.code === 'dictionary.invalid_entry');
    expect(dictionary.map((issue) => issue.messageKey)).toEqual([
      'validate.dictionary_word_too_long',
    ]);
  });
});

describe('the built-in word list', () => {
  it('has a minimum of 2,000 words', () => {
    expect(SCIENCE_WORDS.size).toBeGreaterThanOrEqual(2000);
  });

  it('has single words with no white space and no digits', () => {
    for (const word of SCIENCE_WORDS) {
      expect(word).toMatch(/^[^\s\d]+$/u);
    }
  });

  it('has the words of the Methods text of the review (R8)', () => {
    for (const word of [
      'et',
      'al',
      'vivo',
      'vitro',
      'intraperitoneally',
      'lysed',
      'covariates',
      'xenografts',
      'haematoxylin',
      'hematoxylin',
      'deparaffinised',
      'deparaffinized',
      'normalized',
      'immunohistochemistry',
      'ultracentrifugation',
      'trametinib',
      'actin',
      'citrate',
      'µg',
      'μg',
      'µm',
      'µl',
    ]) {
      expect(SCIENCE_WORDS.has(word), word).toBe(true);
    }
  });

  it('accepts a capital first letter and capital letters, but not other capitals', () => {
    expect(isScienceWord('Organoids')).toBe(true);
    expect(isScienceWord('ORGANOIDS')).toBe(true);
    expect(isScienceWord('OrgaNoids')).toBe(false);
    expect(isScienceWord('organoidz')).toBe(false);
    expect(isScienceWord('tukey’s')).toBe(true);
    expect(isScienceWord('µL')).toBe(true);
  });
});
