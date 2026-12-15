// The last place of the cursor (docs/M3-DESIGN.md Section 11, FORMAT.md Section 13.6).

import { afterAll, describe, expect, it } from 'vitest';
import {
  blockHash,
  blockText,
  PLACE_SEARCH_BLOCKS,
  placeOf,
  positionOf,
} from '../../src/editor/place';
import { docFromMarkdown, schemaEditor } from './helpers';

const editor = schemaEditor();

afterAll(() => editor.destroy());

function paragraphs(texts: readonly string[]) {
  return docFromMarkdown(editor, `${texts.join('\n\n')}\n`);
}

describe('the block hash', () => {
  it.each([
    ['', '811c9dc5'],
    ['a', 'e40c292c'],
    ['foobar', 'bf9cf968'],
  ])('gives the FNV-1a hash of "%s"', (text, hash) => {
    expect(blockHash(text)).toBe(hash);
  });

  it('uses the UTF-8 bytes', () => {
    expect(blockHash('é')).not.toBe(blockHash('e'));
    expect(blockHash('é')).toMatch(/^[0-9a-f]{8}$/);
  });

  it('uses only the first 200 UTF-16 code units', () => {
    const start = 'x'.repeat(200);
    expect(blockHash(`${start}a`)).toBe(blockHash(`${start}b`));
    expect(blockHash(`${start.slice(1)}a`)).not.toBe(blockHash(`${start.slice(1)}b`));
  });
});

describe('place and restore', () => {
  it('gives the index, the offset and the hash of a position', () => {
    const doc = paragraphs(['First.', 'Second block.', 'Third.']);
    const second = doc.child(0).nodeSize;
    const place = placeOf(doc, second + 4);
    expect(place).toEqual({ block: 1, offset: 4, blockHash: blockHash('Second block.') });
    expect(blockText(doc.child(1))).toBe('Second block.');
  });

  it('restores the same position in the same document', () => {
    const doc = paragraphs(['First.', 'Second block.', 'Third.']);
    for (const pos of [1, 3, 9, 12, 20]) {
      const place = placeOf(doc, pos);
      expect(place).not.toBeNull();
      expect(positionOf(doc, place as never)).toBe(pos);
    }
  });

  it('finds the block with the same hash after blocks were added before it', () => {
    const before = paragraphs(['Alpha.', 'Beta.', 'Target text.', 'Gamma.']);
    const place = placeOf(before, before.child(0).nodeSize + before.child(1).nodeSize + 3);
    const after = paragraphs([
      'New 1.',
      'New 2.',
      'New 3.',
      'Alpha.',
      'Beta.',
      'Target text.',
      'Gamma.',
    ]);
    const pos = positionOf(after, place as never);
    const $pos = after.resolve(pos);
    expect($pos.index(0)).toBe(5);
    expect($pos.parentOffset).toBe(2);
  });

  it(`searches ${PLACE_SEARCH_BLOCKS} blocks before and after, else it uses the index`, () => {
    const place = { block: 0, offset: 1, blockHash: blockHash('Far.') };
    const near = paragraphs([
      ...Array.from({ length: PLACE_SEARCH_BLOCKS }, (_, index) => `Block ${index}.`),
      'Far.',
    ]);
    expect(near.resolve(positionOf(near, place)).index(0)).toBe(PLACE_SEARCH_BLOCKS);
    const far = paragraphs([
      ...Array.from({ length: PLACE_SEARCH_BLOCKS + 1 }, (_, index) => `Block ${index}.`),
      'Far.',
    ]);
    expect(far.resolve(positionOf(far, place)).index(0)).toBe(0);
  });

  it('uses the last block for an index after the end, and the offset stops at the end of the block', () => {
    const doc = paragraphs(['One.', 'Two.']);
    const pos = positionOf(doc, { block: 9, offset: 500, blockHash: '00000000' });
    const $pos = doc.resolve(pos);
    expect($pos.index(0)).toBe(1);
    expect(pos).toBeLessThanOrEqual(doc.content.size);
  });

  it('keeps no text of the manuscript in the place', () => {
    const doc = paragraphs(['Secret result text.']);
    const place = placeOf(doc, 3);
    expect(JSON.stringify(place)).not.toContain('Secret');
  });
});
