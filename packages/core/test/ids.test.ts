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
