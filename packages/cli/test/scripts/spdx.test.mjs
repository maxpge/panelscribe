// Tests for scripts/lib/spdx.mjs, the licence expression check of scripts/check-licences.mjs.

import { describe, expect, it } from 'vitest';
import {
  checkExpression,
  normalizeExpression,
  parseExpression,
} from '../../../../scripts/lib/spdx.mjs';

describe('SPDX licence expressions', () => {
  it('changes old Cargo forms into SPDX forms', () => {
    expect(normalizeExpression('MIT/Apache-2.0')).toBe('MIT OR Apache-2.0');
    expect(normalizeExpression('Apache-2.0 / MIT')).toBe('Apache-2.0 OR MIT');
    expect(normalizeExpression('GPL-3.0+')).toBe('GPL-3.0-or-later');
  });

  it('uses the operator order WITH, AND, OR', () => {
    expect(parseExpression('MIT OR Apache-2.0 AND Zlib')).toEqual({
      type: 'or',
      items: [
        { type: 'licence', id: 'MIT' },
        {
          type: 'and',
          items: [
            { type: 'licence', id: 'Apache-2.0' },
            { type: 'licence', id: 'Zlib' },
          ],
        },
      ],
    });
    expect(parseExpression('(MIT OR Apache-2.0) AND Unicode-3.0')).toMatchObject({ type: 'and' });
    expect(parseExpression('Apache-2.0 WITH LLVM-exception')).toEqual({
      type: 'with',
      licence: 'Apache-2.0',
      exception: 'LLVM-exception',
    });
  });

  it.each([
    'MIT',
    'mit',
    'MIT OR Apache-2.0',
    'Apache-2.0/MIT',
    '(MIT OR Apache-2.0) AND Unicode-3.0',
    'Apache-2.0 WITH LLVM-exception',
    'Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT',
    'Unlicense OR MIT',
    'MPL-2.0',
    'BSD-3-Clause AND MIT',
    'AGPL-3.0-or-later',
    'GPL-3.0+',
    'CPAL-1.0 OR AGPL-3.0-or-later',
  ])('accepts %s', (expression) => {
    expect(checkExpression(expression)).toEqual({ allowed: true, error: null });
  });

  it.each([
    'CPAL-1.0 OR AGPL-1.0',
    'GPL-2.0-only',
    'GPL-2.0-or-later',
    'MIT AND GPL-2.0-only',
    'SSPL-1.0',
    'BUSL-1.1',
    'Unlicense',
    'MIT WITH Commons-Clause',
    'UNLICENSED',
    'SEE LICENSE IN LICENSE.txt',
  ])('refuses %s', (expression) => {
    expect(checkExpression(expression).allowed).toBe(false);
  });

  it.each(['', 'MIT OR', '(MIT', 'MIT)', 'AND MIT', 'MIT WITH'])(
    'gives a parse error for "%s"',
    (expression) => {
      const result = checkExpression(expression);
      expect(result.allowed).toBe(false);
      expect(result.error).not.toBeNull();
    },
  );
});
