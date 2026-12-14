// The canonical writer (docs/M2-DESIGN.md Section 10).
//
// This module writes a tree with no check. `writeMarkdown` in "../index.ts" calls the check first
// (Section 10.11). The check calls `writeNormalForm` to write the tree before it parses it again.

import { normalizeTree } from '../normalize.js';
import type { MdRoot } from '../types.js';
import { writeBlocks } from './blocks.js';

/** Make the normal form of the tree (Section 9.1) and write it. This function does no check. */
export function writeNormalForm(tree: MdRoot): string {
  return writeBlocks(normalizeTree(tree));
}
