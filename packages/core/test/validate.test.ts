import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createMemoryReader,
  createTranslator,
  loadCatalog,
  validateProjectFolder,
  type ProjectReader,
  type ValidationIssue,
} from '../src/index.js';
import { FIXTURES_DIR, createNodeReader } from './helpers/node-reader.js';

interface Expected {
  description: string;
  errors: number;
  warnings: number;
  issue?: { code: string; path: string; params?: Record<string, string> };
}

const manifest = JSON.parse(readFileSync(join(FIXTURES_DIR, 'expected.json'), 'utf8')) as Record<
  string,
  Expected
>;
const translate = createTranslator(loadCatalog());

/** Read all text files of a fixture into memory. Binary files get an empty text. */
function readIntoMemory(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else
        files[relative(root, path).split(sep).join('/')] = name.endsWith('.png')
          ? ''
          : readFileSync(path, 'utf8');
    }
  };
  walk(root);
  return files;
}

/** Make sure that the message of an issue exists and has no empty placeholders. */
function expectCompleteMessage(item: ValidationIssue): void {
  const text = translate(item.messageKey, item.params);
  expect(text, item.messageKey).not.toMatch(/^\[\[/);
  expect(text, `${item.messageKey}: ${text}`).not.toMatch(/\{[A-Za-z_]+\}/);
}

describe('validateProjectFolder with the fixture projects', () => {
  it('the fixture folders and the manifest agree', () => {
    const folders = readdirSync(FIXTURES_DIR).filter((name) =>
      statSync(join(FIXTURES_DIR, name)).isDirectory(),
    );
    expect(folders.sort()).toEqual(Object.keys(manifest).sort());
  });

  it('the minimal project has no errors and no warnings', async () => {
    const report = await validateProjectFolder(createNodeReader(join(FIXTURES_DIR, 'minimal')));
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.index.project?.story).toEqual(['x-up', 'growth']);
    expect(report.index.results.map((item) => item.id)).toEqual(['growth', 'x-up']);
    expect(report.index.figures.map((item) => item.id)).toEqual([
      'growth',
      'growth-model2',
      'x-up',
    ]);
    expect(report.index.tables.map((item) => item.data?.kind)).toEqual(['main']);
    expect(Object.keys(report.index.references?.items ?? {})).toEqual(['lee2021', 'smith2020']);
  });

  for (const [name, expected] of Object.entries(manifest)) {
    if (!expected.issue) continue;
    const issue = expected.issue;
    it(`${name} gives exactly one error: ${issue.code}`, async () => {
      const report = await validateProjectFolder(createNodeReader(join(FIXTURES_DIR, name)));
      expect(report.errorCount).toBe(expected.errors);
      expect(report.warningCount).toBe(expected.warnings);
      expect(report.ok).toBe(false);
      expect(report.issues).toHaveLength(1);
      expect(report.issues[0]).toMatchObject({ ...issue, severity: 'error' });
      for (const item of report.issues) expectCompleteMessage(item);
    });
  }

  it('a memory reader gives the same result as the disk reader', async () => {
    for (const name of Object.keys(manifest)) {
      const root = join(FIXTURES_DIR, name);
      const fromDisk = await validateProjectFolder(createNodeReader(root));
      const fromMemory = await validateProjectFolder(createMemoryReader(readIntoMemory(root)));
      expect(fromMemory.issues, name).toEqual(fromDisk.issues);
    }
  });
});

describe('validateProjectFolder with projects in memory', () => {
  const base = readIntoMemory(join(FIXTURES_DIR, 'minimal'));
  const run = (changes: Record<string, string | null>) => {
    const files: Record<string, string> = { ...base };
    for (const [path, text] of Object.entries(changes)) {
      if (text === null) delete files[path];
      else files[path] = text;
    }
    return validateProjectFolder(createMemoryReader(files));
  };

  it('gives warnings for a missing section file, a result that is not in the story and a missing figure file', async () => {
    const report = await run({
      'sections/methods.md': null,
      'results/model.md':
        '---\nid: model\ntitle: Model\nfigures: []\nstatus: idea\nkey_message: ""\n---\n',
      'figures/x-up/x-up.png': null,
    });
    expect(report.ok).toBe(true);
    expect(report.issues.map((item) => [item.code, item.path])).toEqual([
      ['file.missing', 'figures/x-up/figure.yaml'],
      ['section.file_missing', 'panelscribe.yaml'],
      ['result.not_in_story', 'results/model.md'],
    ]);
    for (const item of report.issues) expectCompleteMessage(item);
  });

  it('gives a warning if the section list has no results entry', async () => {
    const project =
      base['panelscribe.yaml']?.replace('introduction, results,', 'introduction,') ?? '';
    const report = await run({ 'panelscribe.yaml': project });
    expect(report.issues.map((item) => item.code)).toEqual(['sections.results_missing']);
  });

  it('does not check linked files outside the project', async () => {
    const figure =
      base['figures/x-up/figure.yaml']?.replace('file: x-up.png', 'file: ../../../out/fig1.pdf') ??
      '';
    const report = await run({ 'figures/x-up/figure.yaml': figure });
    expect(report.issues).toEqual([]);
  });

  it('reports a table with a parent that is not a main figure', async () => {
    const table = 'id: extra\nkind: supplementary\nparent: cohort\nstatus: idea\n';
    const report = await run({ 'tables/extra/table.yaml': table });
    expect(report.issues).toMatchObject([
      { code: 'parent.not_main', path: 'tables/extra/table.yaml' },
    ]);
  });

  it('checks profiles in the project folder', async () => {
    const report = await run({
      'profiles/my-nature/profile.yaml': 'id: nature\nname: My Nature\nextends: nature\n',
    });
    expect(report.issues).toMatchObject([
      {
        code: 'id.folder_mismatch',
        path: 'profiles/my-nature/profile.yaml',
        params: { folder: 'my-nature' },
      },
    ]);
    expect(report.index.profiles).toHaveLength(1);
  });

  it('reports a figure folder with no figure.yaml one time only', async () => {
    const result =
      base['results/growth.md']?.replace('figures: [growth]', 'figures: [growth, survival]') ?? '';
    const report = await run({
      'figures/survival/legend.md': '# Survival.\n',
      'results/growth.md': result,
    });
    expect(report.issues.map((item) => [item.code, item.path])).toEqual([
      ['item.yaml_missing', 'figures/survival'],
    ]);
  });

  it('ignores hidden files and files in the figures folder', async () => {
    const report = await run({
      'figures/.DS_Store': 'x',
      'figures/notes.txt': 'x',
      '.panelscribe/cache/a': 'x',
    });
    expect(report.issues).toEqual([]);
  });

  it('reports a read error from the reader', async () => {
    const reader: ProjectReader = {
      ...createMemoryReader(base),
      readText: (path) =>
        path === 'figures/growth/figure.yaml'
          ? Promise.reject({
              code: 'path.not_utf8',
              messageKey: 'error.path_not_utf8',
              params: { path },
            })
          : createMemoryReader(base).readText(path),
    };
    const report = await validateProjectFolder(reader);
    expect(report.issues).toMatchObject([
      {
        code: 'path.not_utf8',
        path: 'figures/growth/figure.yaml',
        messageKey: 'error.path_not_utf8',
      },
    ]);
    for (const item of report.issues) expectCompleteMessage(item);
  });

  it('the memory reader lists folders and returns null for files', async () => {
    const reader = createMemoryReader({ 'a/b.txt': '1', 'a/c/d.txt': '2', 'e.txt': '3' });
    expect(await reader.listDir('')).toEqual(['a', 'e.txt']);
    expect(await reader.listDir('a')).toEqual(['b.txt', 'c']);
    expect(await reader.listDir('./a/')).toEqual(['b.txt', 'c']);
    expect(await reader.listDir('e.txt')).toBeNull();
    expect(await reader.listDir('x')).toBeNull();
    expect(await reader.readText('a/c/d.txt')).toBe('2');
    expect(await reader.readText('a/x.txt')).toBeNull();
  });
});
