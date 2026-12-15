// Speed tests of the canonical writer on pathological input: the inputs with an odd index (see
// markdown-performance-write.test.ts).

import { describePathologicalWrite, inputHalf } from './helpers/markdown-performance.js';

describePathologicalWrite(inputHalf(1));
