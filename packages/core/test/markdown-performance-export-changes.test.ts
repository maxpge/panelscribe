// The speed test of findExportChanges (docs/M3-DESIGN.md Sections 5.6 and 16.1). It is a speed test, so
// "npm run test:performance" runs it one file at a time (see vitest.performance.config.ts).

import { describe, expect, it } from 'vitest';
import { findExportChanges } from '../src/index.js';
import { makeDocument } from './helpers/markdown-document.js';
import { minimumTimeOf } from './helpers/markdown-performance.js';

/** The time limit for the document of M2-DESIGN.md Section 12.5. */
const DOCUMENT_LIMIT_MS = 200;

describe('the speed of findExportChanges', () => {
  it(`checks the document of M2-DESIGN.md Section 12.5 in less than ${DOCUMENT_LIMIT_MS} ms`, () => {
    const text = makeDocument();
    const changed = `${text} `;
    let places = 0;
    const time = minimumTimeOf(() => {
      places = findExportChanges(text, changed).length;
    }, 3);
    expect(places).toBe(0);
    expect(time).toBeLessThan(DOCUMENT_LIMIT_MS);
  });
});
