import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_KEY_PATTERN,
  ID_PROBLEMS,
  createTranslator,
  interpolate,
  listPlaceholders,
  loadCatalog,
  mergeCatalogs,
} from '../src/index.js';
import common from '../src/ui-text/en/common.json' with { type: 'json' };

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.generated.ts') ? [path] : [];
  });
}

describe('loadCatalog', () => {
  it('merges the catalog files with no problems', () => {
    const catalog = loadCatalog();
    expect(catalog.problems).toEqual([]);
    expect(catalog.duplicates).toEqual([]);
    expect(catalog.messages['app.name']).toBe('Panelscribe');
    expect(catalog.sources['app.name']).toBe('common');
  });

  it('each key agrees with the key rule', () => {
    for (const key of Object.keys(loadCatalog().messages)) expect(key).toMatch(CATALOG_KEY_PATTERN);
  });

  it('reports duplicate keys, invalid keys, invalid values and invalid files', () => {
    const catalog = mergeCatalogs({
      common: { 'a.one': 'One', 'a.two': 'Two' },
      app: { 'a.one': 'Other', Bad: 'X', 'a.three': 3 },
      cli: [],
    });
    expect(catalog.messages).toEqual({ 'a.one': 'One', 'a.two': 'Two', Bad: 'X' });
    expect(catalog.duplicates).toEqual([
      { kind: 'duplicate_key', key: 'a.one', files: ['common', 'app'] },
    ]);
    expect(catalog.problems.map((problem) => `${problem.kind}:${problem.key}`)).toEqual([
      'invalid_key:Bad',
      'invalid_value:a.three',
      'invalid_file:',
      'duplicate_key:a.one',
    ]);
  });
});

describe('createTranslator', () => {
  it('puts the parameters into the placeholders', () => {
    const t = createTranslator(loadCatalog());
    expect(t('error.path_not_found', { path: 'a.md' })).toBe(
      'The file a.md does not exist. Check the path.',
    );
    expect(t('validate.field_too_long', { field: 'title', limit: 64 })).toContain(
      'more than 64 characters',
    );
  });

  it('gives [[key]] for an unknown key and keeps placeholders with no value', () => {
    const t = createTranslator({ 'a.b': 'Open {file} in {app}.' });
    expect(t('x.y')).toBe('[[x.y]]');
    expect(t('a.b', { file: 'x.md' })).toBe('Open x.md in {app}.');
    expect(t('toString')).toBe('[[toString]]');
  });

  it('lists the placeholders of a text', () => {
    expect(listPlaceholders('The {id} and {path} and {id}.')).toEqual(['id', 'path']);
    expect(listPlaceholders('No placeholders.')).toEqual([]);
    expect(interpolate('{a}{b}', { a: 1, b: 'x' })).toBe('1x');
  });
});

describe('message keys in the source code', () => {
  const source = sourceFiles(SRC_DIR)
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  const used = new Set(
    [...source.matchAll(/'((?:validate|ste|error)\.[a-z_.]+)'/g)].map((match) => match[1]),
  );
  for (const problem of ID_PROBLEMS) used.add(`id.problem.${problem}`);
  const keys = Object.keys(common);

  it('each key that the code uses is in en/common.json', () => {
    expect(used.size).toBeGreaterThan(40);
    for (const key of used) expect(keys, key).toContain(key);
  });

  it('each validate, ste and id key in en/common.json is in use', () => {
    for (const key of keys.filter((name) => /^(?:validate|ste|id)\./.test(name))) {
      expect(used, key).toContain(key);
    }
  });
});
