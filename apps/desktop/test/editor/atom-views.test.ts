// The node views of the atoms (docs/M3-DESIGN.md Section 5.9): the title of a raw node is a catalog
// text, not a reason code, and the name of a footnote reference is on an element that can have a name.

import { describe, expect, it } from 'vitest';
import { RAW_BLOCK_REASONS, RAW_INLINE_REASONS } from '@panelscribe/core';
import '../../src/text/editor';
import {
  FootnoteReferenceView,
  RawBlockView,
  RawInlineView,
  rawTitle,
} from '../../src/editor/views/atoms';
import { docFromMarkdown, schemaEditor } from './helpers';

describe('the title of a raw node', () => {
  it.each([...RAW_BLOCK_REASONS, ...RAW_INLINE_REASONS])(
    'gives a catalog text with no reason code for %s',
    (reason) => {
      const title = rawTitle(reason);
      expect(title).toMatch(/^Raw text\. Panelscribe keeps it with no change\. [A-Z]/);
      expect(title).not.toBe(rawTitle('a-new-reason'));
      expect(title).not.toContain('Reason');
      // A code with a hyphen is not a word of the text.
      if (reason.includes('-')) expect(title).not.toContain(reason);
      expect(title).not.toContain('[[');
      expect(title).not.toContain('{');
    },
  );

  it('gives the general text for a reason that the catalog does not know', () => {
    expect(rawTitle('a-new-reason')).toBe(
      'Raw text. Panelscribe keeps it with no change. Panelscribe cannot edit this type of text.',
    );
    expect(rawTitle('constructor')).toBe(rawTitle('a-new-reason'));
  });

  it('the node views of an HTML block and of inline HTML show the type of the raw text', () => {
    const editor = schemaEditor();
    const doc = docFromMarkdown(editor, '<div>\nx\n</div>\n\nA <b>b</b> c.\n');
    const nodes: { type: string; view: RawBlockView | RawInlineView }[] = [];
    doc.descendants((node) => {
      if (node.type.name === 'rawBlock')
        nodes.push({ type: 'block', view: new RawBlockView(node) });
      if (node.type.name === 'rawInline') {
        nodes.push({ type: 'inline', view: new RawInlineView(node) });
      }
      return true;
    });
    const titles = nodes.map((item) => (item.view.dom as HTMLElement).title);
    expect(titles[0]).toBe(
      'Raw text. Panelscribe keeps it with no change. The text is an HTML block.',
    );
    expect(titles[1]).toBe(
      'Raw text. Panelscribe keeps it with no change. The text is inline HTML.',
    );
    editor.destroy();
  });
});

describe('the footnote reference', () => {
  it('puts its name on an inner note reference element, not on the <sup> element', () => {
    const editor = schemaEditor();
    const doc = docFromMarkdown(editor, 'Text[^a].\n\n[^a]: A note.\n');
    let view: FootnoteReferenceView | null = null;
    let label = '';
    doc.descendants((node) => {
      if (node.type.name === 'footnoteReference') {
        view = new FootnoteReferenceView(node, []);
        label = String(node.attrs.label);
      }
      return true;
    });
    const dom = (view as FootnoteReferenceView | null)?.dom as HTMLElement | undefined;
    expect(dom?.tagName).toBe('SUP');
    expect(dom?.hasAttribute('aria-label')).toBe(false);
    const reference = dom?.querySelector('[role="doc-noteref"]');
    expect(label).not.toBe('');
    expect(reference?.getAttribute('aria-label')).toBe(`Footnote ${label}`);
    expect(reference?.textContent).toBe(label);
    editor.destroy();
  });
});
