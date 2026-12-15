// @vitest-environment node
import { checkText } from '@panelscribe/core';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { textCatalog } from '../src/text';
// The editor chunks add en/editor.json to the catalog. The test checks the full catalog.
import '../src/text/editor';
import { DESKTOP_ROOT, REPO_ROOT, listFiles, readJson, readText } from './helpers';

const APP_JSON = join(REPO_ROOT, 'packages/core/src/ui-text/en/app.json');
const appKeys = Object.keys(readJson<Record<string, string>>(APP_JSON));
const source = listFiles(join(DESKTOP_ROOT, 'src'))
  .filter((path) => /\.tsx?$/.test(path))
  .map((path) => readText(join(DESKTOP_ROOT, 'src', path)))
  .join('\n');
/** Each quoted string in the source that has the form of a catalog key. */
const quoted = new Set([...source.matchAll(/'([a-z0-9_]+(?:\.[a-z0-9_]+)+)'/g)].map((m) => m[1]));

const catalog = textCatalog();

describe('the text catalog of the desktop user interface', () => {
  it('merges en/common.json and en/app.json with no problems', () => {
    expect(catalog.problems).toEqual([]);
    expect(appKeys.length).toBeGreaterThan(50);
  });

  it('has no ASD-STE100 errors or warnings in en/app.json', () => {
    const entries = appKeys.map((id) => ({ id, text: catalog.messages[id] ?? '' }));
    expect(checkText(entries).map((item) => `${item.id}: ${item.message}`)).toEqual([]);
  });

  it('uses each key of en/app.json in the source code', () => {
    for (const key of appKeys) expect(quoted, key).toContain(key);
  });

  it('has each key that the source code gives to t()', () => {
    const used = [...source.matchAll(/\bt\(\s*'([^']+)'/g)].map((match) => match[1] ?? '');
    expect(used.length).toBeGreaterThan(50);
    for (const key of used) expect(Object.keys(catalog.messages), key).toContain(key);
  });
});
