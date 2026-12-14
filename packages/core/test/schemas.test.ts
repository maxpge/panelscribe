import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERATED_FILE, generateValidatorsSource } from '../scripts/generate-validators.js';
import {
  ID_MAX_LENGTH,
  ID_PATTERN_SOURCE,
  SCHEMAS,
  SCHEMA_NAMES,
  WINDOWS_RESERVED_NAMES,
  getKeyOrder,
  runSchema,
} from '../src/index.js';

describe('JSON Schemas', () => {
  it('the generated validators agree with the schema files', async () => {
    const expected = await generateValidatorsSource();
    const actual = readFileSync(GENERATED_FILE, 'utf8');
    // If this test fails, run "npm run generate -w packages/core".
    expect(actual).toBe(expected);
  });

  it('the generated validators contain no eval and no CommonJS import', () => {
    const code = readFileSync(GENERATED_FILE, 'utf8');
    expect(code).not.toMatch(/new Function|\beval\(|\brequire\(/);
  });

  it('each schema uses draft 2020-12 and has a unique $id', () => {
    const ids = new Set<string>();
    for (const name of SCHEMA_NAMES) {
      const schema = SCHEMAS[name];
      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      ids.add(String(schema.$id));
    }
    expect(ids.size).toBe(SCHEMA_NAMES.length);
  });

  it('each ID definition agrees with the ID rule', () => {
    for (const name of SCHEMA_NAMES) {
      const defs = SCHEMAS[name].$defs as Record<string, Record<string, unknown>>;
      for (const defName of ['id', 'nullable_id']) {
        const def = defs[defName];
        if (!def) continue;
        expect(def.pattern, `${name} ${defName}`).toBe(ID_PATTERN_SOURCE);
        expect(def.maxLength, `${name} ${defName}`).toBe(ID_MAX_LENGTH);
        expect(def.not, `${name} ${defName}`).toEqual({ enum: WINDOWS_RESERVED_NAMES });
      }
      // The lock file has no IDs. All other files have IDs.
      if (name !== 'references-lock') expect(defs.id, name).toBeDefined();
    }
  });

  it('gives the fixed key order of each file type', () => {
    expect(getKeyOrder('project')).toEqual([
      'format_version',
      'project_id',
      'title',
      'authors',
      'profile',
      'sections',
      'story',
    ]);
    expect(getKeyOrder('figure')).toEqual([
      'id',
      'kind',
      'parent',
      'file',
      'source',
      'source_data',
      'status',
      'todo',
      'panels',
    ]);
    expect(getKeyOrder('result')).toEqual([
      'id',
      'title',
      'figures',
      'status',
      'key_message',
      'no_results_heading',
      'todo',
    ]);
  });

  it('accepts a valid figure and refuses an invalid figure', () => {
    const figure = {
      id: 'growth',
      kind: 'main',
      status: 'draft',
      panels: [{ id: 'volume', box: [0, 0, 0.5, 0.5] }],
    };
    expect(runSchema('figure', figure)).toEqual([]);
    expect(
      runSchema('figure', { ...figure, kind: 'other' }).map((error) => error.keyword),
    ).toContain('enum');
  });

  it('accepts a supporting table with a parent and a lock item with no URI', () => {
    expect(
      runSchema('table', {
        id: 'cohort-2',
        kind: 'supplementary',
        parent: 'growth',
        status: 'idea',
      }),
    ).toEqual([]);
    expect(
      runSchema('references-lock', {
        format_version: 1,
        items: { 'doe:2020': { uri: null, csl: { type: 'book' } } },
      }),
    ).toEqual([]);
  });
});
