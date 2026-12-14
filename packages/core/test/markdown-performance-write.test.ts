// Speed tests of the canonical writer on pathological input (docs/M2-DESIGN.md Section 12.5).
//
// markdown-performance.test.ts has the parse tests. The write tests are in this file, so that the two
// files run in parallel. Each write includes checkMarkdownTree: a write, a parse and a compare.

import { describe, it } from 'vitest';
import { parseMarkdown, writeMarkdown } from '../src/markdown/index.js';
import {
  INPUT_LENGTH,
  PATHOLOGICAL_INPUTS,
  PATHOLOGICAL_LIMIT_MS,
  TEST_TIMEOUT_MS,
  expectFastAndLinear,
  makeInput,
} from './helpers/markdown-performance.js';

describe('the write of pathological input', () => {
  for (const input of PATHOLOGICAL_INPUTS) {
    it(
      `writes the tree of ${INPUT_LENGTH} characters of ${input.name} in less than ${PATHOLOGICAL_LIMIT_MS} ms, with linear growth`,
      { timeout: TEST_TIMEOUT_MS },
      () => {
        expectFastAndLinear(
          (length) => parseMarkdown(makeInput(input, length)),
          (tree) => {
            writeMarkdown(tree);
          },
          input.name,
        );
      },
    );
  }
});
