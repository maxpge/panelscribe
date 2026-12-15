// The last place of the cursor in a file (docs/M3-DESIGN.md Section 11, FORMAT.md Section 13.6).

import type { Node as PmNode } from '@tiptap/pm/model';
import type { BlockPlace } from './sessions/save/host';

/** The number of blocks before and after the index that the restore searches for the hash. */
export const PLACE_SEARCH_BLOCKS = 50;

/** FNV-1a (32 bits) of the UTF-8 bytes of the first 200 UTF-16 code units, as 8 hexadecimal digits. */
export function blockHash(text: string): string {
  const bytes = new TextEncoder().encode(text.slice(0, 200));
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** The text of a top-level block for the hash: the text of its text nodes. */
export function blockText(block: PmNode): string {
  return block.textBetween(0, block.content.size, '\n', '￼');
}

/** The place of a document position. */
export function placeOf(doc: PmNode, pos: number): BlockPlace | null {
  if (doc.childCount === 0) return null;
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(clamped);
  const block = $pos.depth === 0 ? Math.min($pos.index(0), doc.childCount - 1) : $pos.index(0);
  const node = doc.child(block);
  let start = 0;
  for (let index = 0; index < block; index += 1) start += doc.child(index).nodeSize;
  const offset = Math.max(0, Math.min(clamped - start, node.nodeSize));
  return { block, offset, blockHash: blockHash(blockText(node)) };
}

/** The document position of a place (Section 11, "Restore"). */
export function positionOf(doc: PmNode, place: BlockPlace): number {
  if (doc.childCount === 0) return 0;
  let index = Math.max(0, Math.min(place.block, doc.childCount - 1));
  const matches = (candidate: number) =>
    candidate >= 0 &&
    candidate < doc.childCount &&
    blockHash(blockText(doc.child(candidate))) === place.blockHash;
  if (!matches(index)) {
    for (let distance = 1; distance <= PLACE_SEARCH_BLOCKS; distance += 1) {
      if (matches(index - distance)) {
        index -= distance;
        break;
      }
      if (matches(index + distance)) {
        index += distance;
        break;
      }
    }
  }
  let start = 0;
  for (let child = 0; child < index; child += 1) start += doc.child(child).nodeSize;
  const node = doc.child(index);
  return start + Math.max(0, Math.min(place.offset, node.nodeSize - 1));
}
