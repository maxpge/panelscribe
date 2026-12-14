// The Windows name rules. The cases come from the file that the Rust tests also read (docs/M1-DESIGN.md, Section 10).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  checkWindowsName,
  checkWindowsPath,
  createMemoryReader,
  createTranslator,
  displayCharacter,
  isSystemFileName,
  loadCatalog,
  validateProjectFolder,
} from '../src/index.js';

const CASES_FILE = fileURLToPath(
  new URL('../../../crates/backend/tests/data/windows-name-cases.json', import.meta.url),
);

interface NameCase {
  name?: string;
  repeat?: string;
  count?: number;
  problem: string | null;
  character?: string;
}

interface PathCase {
  repeatPart: string;
  parts: number;
  problem: string | null;
}

const cases = JSON.parse(readFileSync(CASES_FILE, 'utf8')) as {
  names: NameCase[];
  paths: PathCase[];
};

function caseName(item: NameCase): string {
  if (item.name !== undefined) return item.name;
  return (item.repeat ?? '').repeat(item.count ?? 0);
}

describe('checkWindowsName with the shared cases', () => {
  it('the cases file has name cases and path cases', () => {
    expect(cases.names.length).toBeGreaterThan(20);
    expect(cases.paths.length).toBeGreaterThan(1);
  });

  for (const [position, item] of cases.names.entries()) {
    const name = caseName(item);
    const label = item.name !== undefined ? JSON.stringify(name) : `${item.repeat} x ${item.count}`;
    it(`case ${position + 1}: ${label} gives ${item.problem ?? 'no problem'}`, () => {
      const check = checkWindowsName(name);
      expect(check?.problem ?? null).toBe(item.problem);
      if (item.character !== undefined) expect(check?.character).toBe(item.character);
    });
  }

  for (const item of cases.paths) {
    it(`a path of ${item.parts} parts "${item.repeatPart}" gives ${item.problem ?? 'no problem'}`, () => {
      const path = Array.from({ length: item.parts }, () => item.repeatPart).join('/');
      expect(checkWindowsPath(path)?.problem ?? null).toBe(item.problem);
    });
  }
});

describe('checkWindowsPath', () => {
  it('gives the part with the problem and accepts both separators', () => {
    expect(checkWindowsPath('results\\con.md')).toEqual({
      problem: 'windows_reserved',
      name: 'con.md',
    });
    expect(checkWindowsPath('a/b?/c.md')).toEqual({
      problem: 'invalid_character',
      character: '?',
      name: 'b?',
    });
    expect(checkWindowsPath('results/growth.md')).toBeNull();
  });
});

describe('the helpers of the name check', () => {
  it('shows a control character as a code', () => {
    expect(displayCharacter('\u0001')).toBe('U+0001');
    expect(displayCharacter('\u001f')).toBe('U+001F');
    expect(displayCharacter('?')).toBe('?');
  });

  it('finds the names of files that the operating system makes', () => {
    for (const name of ['Icon\r', 'Thumbs.db', 'desktop.ini', '$RECYCLE.BIN', '~$growth.docx']) {
      expect(isSystemFileName(name), name).toBe(true);
    }
    expect(isSystemFileName('Icon')).toBe(false);
    expect(isSystemFileName('growth.md')).toBe(false);
  });
});

describe('validateProjectFolder and Windows names', () => {
  const translate = createTranslator(loadCatalog());
  const project = [
    'format_version: 1',
    'project_id: 3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b',
    'title: A title',
    'authors: [{ name: Ada Example }]',
    'profile: nature',
    'sections: []',
    'story: []',
    '',
  ].join('\n');

  it('gives one warning "name.windows" for each listed name that Windows does not accept', async () => {
    const report = await validateProjectFolder(
      createMemoryReader({
        'panelscribe.yaml': project,
        'figures/aux/notes.txt': 'x',
        'tables/t1/data?.csv': 'x',
        'tables/t1/notes.': 'x',
        'figures/Icon\r': '',
      }),
    );
    const windows = report.issues.filter((issue) => issue.code === 'name.windows');
    expect(windows.map((issue) => [issue.path, issue.messageKey, issue.severity])).toEqual([
      ['figures/aux', 'error.name_windows_reserved', 'warning'],
      ['tables/t1/data?.csv', 'error.name_invalid_character', 'warning'],
      ['tables/t1/notes.', 'error.name_trailing_dot_or_space', 'warning'],
    ]);
    expect(windows[1]?.params).toEqual({
      path: 'tables/t1/data?.csv',
      name: 'data?.csv',
      character: '?',
    });
    for (const issue of windows) {
      const text = translate(issue.messageKey, issue.params);
      expect(text).not.toMatch(/\{[a-z]+\}|^\[\[/);
    }
  });

  it('gives the warning "error.path_too_long" for a long path with valid names', async () => {
    const long = `figures/${'a'.repeat(100)}/${'b'.repeat(100)}.png`;
    const report = await validateProjectFolder(
      createMemoryReader({ 'panelscribe.yaml': project, [long]: 'x' }),
    );
    const windows = report.issues.filter((issue) => issue.code === 'name.windows');
    expect(windows.map((issue) => [issue.path, issue.messageKey])).toEqual([
      [long, 'error.path_too_long'],
    ]);
    expect(windows[0]?.params).toEqual({ path: long, limit: 200 });
  });
});
