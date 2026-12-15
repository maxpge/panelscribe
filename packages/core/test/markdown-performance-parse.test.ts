// Speed tests of the parser on pathological input: the inputs with an odd index (see
// markdown-performance.test.ts).

import { describePathologicalParse, inputHalf } from './helpers/markdown-performance.js';

describePathologicalParse(inputHalf(1));
