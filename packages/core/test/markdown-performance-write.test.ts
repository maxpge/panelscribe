// Speed tests of the canonical writer on pathological input (docs/M2-DESIGN.md Section 12.5 and
// docs/M2B-DESIGN.md Section 12.4).
//
// markdown-performance.test.ts has the parse tests. This file has the write tests of the inputs with
// an even index, and markdown-performance-write-2.test.ts has the other inputs, so that the files run
// in parallel.

import { describePathologicalWrite, inputHalf } from './helpers/markdown-performance.js';

describePathologicalWrite(inputHalf(0));
