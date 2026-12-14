import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ID_MAX_LENGTH,
  ID_PATTERN,
  ID_PATTERN_SOURCE,
  ID_PROBLEMS,
  RESERVED_PREFIXES,
  WINDOWS_RESERVED_NAMES,
  explainInvalidId,
  findReservedPrefix,
  isValidId,
  runSchema,
} from '../src/index.js';

describe('ID rule', () => {
  it('accepts valid IDs', () => {
    for (const id of [
      'a',
      'x-up',
      'growth',
      'growth-model2',
      'a1-b2-c3',
      'p1',
      'com0',
      'console',
      'a'.repeat(64),
    ]) {
      expect(isValidId(id), id).toBe(true);
      expect(explainInvalidId(id), id).toBeNull();
    }
  });

  it('gives the correct reason for each invalid ID', () => {
    const cases: [string, string][] = [
      ['', 'empty'],
      ['a'.repeat(65), 'too_long'],
      ['growth.volume', 'contains_dot'],
      ['Growth', 'uppercase'],
      ['a_b', 'invalid_character'],
      ['a b', 'invalid_character'],
      ['tümor', 'invalid_character'],
      ['1a', 'must_start_with_letter'],
      ['-a', 'must_start_with_letter'],
      ['a--b', 'hyphen_position'],
      ['a-', 'hyphen_position'],
      ['con', 'reserved_name'],
      ['nul', 'reserved_name'],
      ['com1', 'reserved_name'],
      ['lpt9', 'reserved_name'],
    ];
    for (const [id, reason] of cases) {
      expect(explainInvalidId(id), id).toBe(reason);
      expect(isValidId(id), id).toBe(false);
    }
  });

  it('refuses values that are not strings', () => {
    expect(isValidId(3)).toBe(false);
    expect(isValidId(null)).toBe(false);
  });

  it('has the fixed contract values', () => {
    expect(ID_PATTERN.source).toBe(ID_PATTERN_SOURCE);
    expect(ID_PATTERN_SOURCE).toBe('^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$');
    expect(ID_MAX_LENGTH).toBe(64);
    expect(WINDOWS_RESERVED_NAMES).toHaveLength(22);
    expect(RESERVED_PREFIXES).toEqual(['fig:', 'tab:', 'eq:', 'sec:', 'box:', 'note:', 'vid:']);
    expect(ID_PROBLEMS).toHaveLength(8);
  });

  it('finds reserved prefixes in citation keys', () => {
    expect(findReservedPrefix('fig:growth')).toBe('fig:');
    expect(findReservedPrefix('Note:x')).toBe('note:');
    expect(findReservedPrefix('smith2020')).toBeNull();
    expect(findReservedPrefix('figueroa2019')).toBeNull();
  });
});

/**
 * The shared ID test cases. The Rust backend reads the same file in crates/backend/tests/id_cases.rs.
 * Thus a change of the ID rule on one side only makes a test fail.
 */
describe('shared ID test cases (crates/backend/tests/data/id-cases.json)', () => {
  const file = new URL('../../../crates/backend/tests/data/id-cases.json', import.meta.url);
  const cases = JSON.parse(readFileSync(file, 'utf8')) as { valid: string[]; invalid: string[] };

  /** A valid project file. The field "profile" uses the ID definition of the schema. */
  const projectWithProfile = (profile: string): Record<string, unknown> => ({
    format_version: 1,
    project_id: '3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b',
    title: 'A title',
    authors: [],
    profile,
    sections: ['abstract', 'results'],
    story: ['x-up'],
  });
  const profileErrors = (profile: string): string[] =>
    runSchema('project', projectWithProfile(profile))
      .filter((error) => error.instancePath === '/profile')
      .map((error) => error.keyword);

  it('has valid and invalid cases', () => {
    expect(cases.valid.length).toBeGreaterThan(10);
    expect(cases.invalid.length).toBeGreaterThan(10);
  });

  it('accepts each valid case in the core and in the schema', () => {
    for (const id of cases.valid) {
      expect(isValidId(id), id).toBe(true);
      expect(explainInvalidId(id), id).toBeNull();
      expect(profileErrors(id), id).toEqual([]);
    }
  });

  it('refuses each invalid case in the core and in the schema', () => {
    for (const id of cases.invalid) {
      expect(isValidId(id), id).toBe(false);
      expect(explainInvalidId(id), id).not.toBeNull();
      expect(profileErrors(id), id).not.toEqual([]);
    }
  });
});
