// The guards G1 to G10 (docs/M3-DESIGN.md Section 6.7). Each test makes the input that the guard
// prevents, and then writes the result as Markdown.

import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model';
import { joinForward } from '@tiptap/pm/commands';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { checkNode } from '@panelscribe/core';
import { ALLOW_ANCHORS_META } from '../../src/editor/plugins/guards';
import { subscribeNotices } from '../../src/editor/plugins/notices';
import { serializeDoc, serializeUnchecked } from '../../src/editor/worker/handlers';
import { destroyEditor, fullEditor, markdownOf, pressKey, textPos, typeText } from './helpers';

let editor: Editor | null = null;

afterEach(() => {
  if (editor !== null) destroyEditor(editor);
  editor = null;
});

function open(markdown: string): Editor {
  editor = fullEditor(markdown);
  return editor;
}

/** The positions and nodes of a type, in document order. */
function nodesOf(doc: PmNode, name: string): { node: PmNode; pos: number }[] {
  const found: { node: PmNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === name) found.push({ node, pos });
    return true;
  });
  return found;
}

function select(current: Editor, pos: number): void {
  const view = current.view;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

describe('G1: input rules do nothing in code', () => {
  it('keeps "**b** " as text in a code span', () => {
    const current = open('A `code` b.\n');
    select(current, textPos(current.state.doc, 'code') + 2);
    typeText(current, '**b** ');
    expect(markdownOf(current)).toBe('A `co**b** de` b.\n');
  });

  it('keeps "$x$ " as text in a code block', () => {
    const current = open('```\ncode\n```\n');
    select(current, textPos(current.state.doc, 'code') + 4);
    typeText(current, ' $x$ ');
    expect(nodesOf(current.state.doc, 'inlineMath')).toHaveLength(0);
    expect(markdownOf(current)).toBe('```\ncode $x$ \n```\n');
  });
});

describe('G2: a list item has a paragraph first', () => {
  it('does not make a list item with only a list when the user types "- " in an empty item', () => {
    const current = open('- one\n- \n');
    const items = nodesOf(current.state.doc, 'listItem');
    const last = items[items.length - 1];
    expect(last).toBeDefined();
    select(current, (last?.pos ?? 0) + 2);
    typeText(current, '- - ');
    for (const { node } of nodesOf(current.state.doc, 'listItem')) {
      expect(node.firstChild?.type.name).toBe('paragraph');
    }
    expect(() => checkNode(current.state.doc)).not.toThrow();
    expect(() => markdownOf(current)).not.toThrow();
  });

  it('adds a paragraph before a list that a transaction puts first in an item', () => {
    const current = open('- one\n');
    const schema = current.schema;
    const item = nodesOf(current.state.doc, 'listItem')[0];
    expect(item).toBeDefined();
    const inner = schema.nodes.bulletList?.create(null, [
      schema.nodes.listItem?.create(null, [schema.nodes.paragraph?.create()] as PmNode[]),
    ] as PmNode[]);
    const view = current.view;
    const start = (item?.pos ?? 0) + 1;
    const end = start + (item?.node.content.size ?? 0);
    view.dispatch(view.state.tr.replaceWith(start, end, inner as PmNode));
    for (const { node } of nodesOf(current.state.doc, 'listItem')) {
      expect(node.firstChild?.type.name).toBe('paragraph');
    }
    expect(() => markdownOf(current)).not.toThrow();
  });
});

describe('G11: an empty first item of a nested list', () => {
  /** Save the document as the save controller does (step SV4) and return the text. */
  function save(current: Editor): string {
    const result = serializeDoc(current.state.doc.toJSON(), null);
    if (result.type !== 'serialize') throw new Error(`Cannot save: ${JSON.stringify(result)}`);
    return result.text;
  }

  it.each([
    ['a bullet list in a bullet list', '- Parent\n  - Child one\n', 'Child one', '  - New\n'],
    [
      'a bullet list in an ordered list',
      '4. Fourth item\n   - Nested bullet\n',
      'Nested bullet',
      '   - New\n',
    ],
    ['an ordered list in a bullet list', '- Parent\n  1. Child one\n', 'Child one', '  1. New\n'],
  ])(
    'Enter at the start of the first nested item in %s gives a file that Panelscribe can save',
    (_name, markdown, child, newItem) => {
      const current = open(markdown);
      select(current, textPos(current.state.doc, child));
      expect(pressKey(current, 'Enter')).toBe(true);
      // The editor shows the new empty item above the item of the cursor.
      const items = nodesOf(current.state.doc, 'listItem');
      expect(items[1]?.node.textContent).toBe('');
      // The file has no empty first item: no Markdown text gives an empty first item after a
      // paragraph line. The text of the items does not change.
      expect(save(current)).toBe(markdown);
      // The user types the text of the new item. Then the file has the new item.
      select(current, (items[1]?.pos ?? 0) + 2);
      typeText(current, 'New');
      const text = save(current);
      expect(text).toContain(newItem);
      expect(text.indexOf(newItem)).toBeLessThan(text.indexOf(child));
    },
  );

  it('a nested list with only an empty item gives a file that Panelscribe can save', () => {
    const current = open('- Parent\n  - Child\n');
    const from = textPos(current.state.doc, 'Child');
    const view = current.view;
    view.dispatch(view.state.tr.delete(from, from + 'Child'.length));
    expect(save(current)).toBe('- Parent\n');
  });

  it('the recovery log text has no empty first item after a paragraph line', () => {
    const current = open('- Parent\n  - Child one\n');
    select(current, textPos(current.state.doc, 'Child one'));
    pressKey(current, 'Enter');
    const result = serializeUnchecked(current.state.doc.toJSON(), null);
    expect(result.type === 'serializeUnchecked' ? result.text : null).toBe(
      '- Parent\n  - Child one\n',
    );
  });

  it('keeps an empty first item of a loose nested list', () => {
    const current = open('- Parent\n\n  - Child one\n');
    select(current, textPos(current.state.doc, 'Child one'));
    pressKey(current, 'Enter');
    expect(save(current)).toBe('- Parent\n\n  -\n  - Child one\n');
  });
});

describe('G3: each span ID is unique', () => {
  it('keeps the ID only on the first part after a split inside a span', () => {
    const current = open('A [long span text]{#one} end.\n');
    select(current, textPos(current.state.doc, 'span text') + 4);
    current.commands.splitBlock();
    const markdown = markdownOf(current);
    expect(markdown.match(/#one/g)).toHaveLength(1);
    expect(markdown.startsWith('A [long span]{#one}')).toBe(true);
  });

  it('keeps the ID and the classes on the first part after Enter in a heading with attributes', () => {
    const current = open('## Results of the test {#sec:test .unnumbered}\n');
    select(current, textPos(current.state.doc, ' of the test'));
    expect(pressKey(current, 'Enter')).toBe(true);
    expect(markdownOf(current)).toBe(
      '## Results {#sec:test .unnumbered}\n\n## of the test {.unnumbered}\n',
    );
  });

  it('removes the ID from a pasted copy of a heading, also before the heading', () => {
    const current = open('Text.\n\n## Methods {#sec:methods}\n');
    const view = current.view;
    const heading = nodesOf(view.state.doc, 'heading')[0];
    const slice = view.state.doc.slice(
      heading?.pos ?? 0,
      (heading?.pos ?? 0) + (heading?.node.nodeSize ?? 0),
    );
    view.dispatch(view.state.tr.replaceRange(0, 0, slice));
    expect(markdownOf(current)).toBe('## Methods\n\nText.\n\n## Methods {#sec:methods}\n');
  });

  it('removes the ID from the second part of a split div', () => {
    const current = open('::: {#box .note}\nOne.\n\nTwo.\n:::\n');
    const view = current.view;
    view.dispatch(view.state.tr.split(textPos(view.state.doc, 'Two.') - 1));
    const markdown = markdownOf(current);
    expect(markdown.match(/#box/g)).toHaveLength(1);
    expect(markdown).toContain('::: note\nTwo.\n:::');
  });

  it('removes the ID from a pasted copy of a span', () => {
    const current = open('A [b]{#one} c.\n');
    const view = current.view;
    const from = textPos(view.state.doc, 'b');
    const slice = view.state.doc.slice(from, from + 1);
    select(current, textPos(view.state.doc, 'c.') + 1);
    view.dispatch(view.state.tr.replaceSelection(slice));
    const markdown = markdownOf(current);
    expect(markdown.match(/#one/g)).toHaveLength(1);
  });
});

describe('G4: a space after a label', () => {
  it('puts a space between labelled display math and a typed letter', () => {
    const current = open('$$ x $$ {#eq:a}\n');
    // Position 2 is after the display math node in the first paragraph.
    select(current, 2);
    typeText(current, 'a');
    expect(current.state.doc.textContent).toBe(' a');
    expect(markdownOf(current)).toBe('$$ x $$ {#eq:a} a\n');
  });

  it('does not add a space before a full stop', () => {
    const current = open('$$ x $$ {#eq:a}\n');
    select(current, 2);
    typeText(current, '.');
    expect(current.state.doc.textContent).toBe('.');
  });
});

describe('G5: comment anchors stay pairs', () => {
  const text = 'A [x]{.comment-start comment-id="0"}b c[]{.comment-end comment-id="0"} d.\n';

  it('stops a transaction that removes only the start of a comment', () => {
    const current = open(text);
    const start = nodesOf(current.state.doc, 'commentStart')[0];
    expect(start).toBeDefined();
    const view = current.view;
    view.dispatch(view.state.tr.delete(start?.pos ?? 0, (start?.pos ?? 0) + 1));
    expect(nodesOf(current.state.doc, 'commentStart')).toHaveLength(1);
    expect(nodesOf(current.state.doc, 'commentEnd')).toHaveLength(1);
    expect(markdownOf(current)).toBe(text);
  });

  it('stops a transaction that removes only the end of a comment, with a notice', () => {
    const current = open(text);
    const notices: string[] = [];
    const stop = subscribeNotices((key) => notices.push(key));
    const end = nodesOf(current.state.doc, 'commentEnd')[0];
    const view = current.view;
    view.dispatch(view.state.tr.delete((end?.pos ?? 0) - 1, (end?.pos ?? 0) + 3));
    stop();
    expect(markdownOf(current)).toBe(text);
    expect(notices).toContain('editor.guard.comment');
  });

  it('Backspace after the start of a comment moves the cursor over the anchor and removes no comment', () => {
    const current = open(text);
    const anchor = nodesOf(current.state.doc, 'commentStart')[0];
    select(current, textPos(current.state.doc, 'b c'));
    expect(pressKey(current, 'Backspace')).toBe(true);
    expect(markdownOf(current)).toBe(text);
    expect(current.state.selection.from).toBe(anchor?.pos);
  });

  it('Delete before the end of a comment moves the cursor over the anchor and removes no comment', () => {
    const current = open(text);
    const anchor = nodesOf(current.state.doc, 'commentEnd')[0];
    select(current, anchor?.pos ?? 0);
    expect(pressKey(current, 'Delete')).toBe(true);
    expect(markdownOf(current)).toBe(text);
    expect(current.state.selection.from).toBe((anchor?.pos ?? 0) + 1);
  });

  it('lets the removal of the full comment through', () => {
    const current = open(text);
    const start = nodesOf(current.state.doc, 'commentStart')[0];
    const end = nodesOf(current.state.doc, 'commentEnd')[0];
    const view = current.view;
    view.dispatch(view.state.tr.delete(start?.pos ?? 0, (end?.pos ?? 0) + 1));
    expect(markdownOf(current)).toBe('A  d.\n');
  });

  it('lets a transaction with the meta panelscribe:allowAnchors through', () => {
    const current = open(text);
    const start = nodesOf(current.state.doc, 'commentStart')[0];
    const view = current.view;
    view.dispatch(
      view.state.tr
        .delete(start?.pos ?? 0, (start?.pos ?? 0) + 1)
        .setMeta(ALLOW_ANCHORS_META, true),
    );
    expect(nodesOf(current.state.doc, 'commentStart')).toHaveLength(0);
    expect(nodesOf(current.state.doc, 'commentEnd')).toHaveLength(1);
  });
});

describe('G6: empty inline math becomes nothing', () => {
  it('removes inline math with an empty TeX text', () => {
    const current = open('A $x$ b.\n');
    const math = nodesOf(current.state.doc, 'inlineMath')[0];
    const view = current.view;
    view.dispatch(
      view.state.tr.setNodeMarkup(math?.pos ?? 0, undefined, { ...math?.node.attrs, latex: '' }),
    );
    expect(nodesOf(current.state.doc, 'inlineMath')).toHaveLength(0);
    // The spaces before and after the math stay.
    expect(markdownOf(current)).toBe('A  b.\n');
  });
});

describe('G8: the editor does not change raw nodes', () => {
  it('stops a change of the attributes of a raw inline node', () => {
    const current = open('A `<b>`{=html} c.\n');
    const raw = nodesOf(current.state.doc, 'rawInline')[0];
    expect(raw).toBeDefined();
    const notices: string[] = [];
    const stop = subscribeNotices((key) => notices.push(key));
    const before = current.state.doc;
    const view = current.view;
    view.dispatch(
      view.state.tr.setNodeMarkup(raw?.pos ?? 0, undefined, {
        ...raw?.node.attrs,
        value: '<i>',
      }),
    );
    stop();
    expect(current.state.doc).toBe(before);
    expect(notices).toContain('editor.guard.raw');
    expect(markdownOf(current)).toBe('A `<b>`{=html} c.\n');
  });

  it('lets the deletion of a raw node through', () => {
    const current = open('A `<b>`{=html} c.\n');
    const raw = nodesOf(current.state.doc, 'rawInline')[0];
    const view = current.view;
    view.dispatch(view.state.tr.delete(raw?.pos ?? 0, (raw?.pos ?? 0) + 1));
    expect(nodesOf(current.state.doc, 'rawInline')).toHaveLength(0);
  });
});

describe('G8: a move of a raw node is not a change of the raw node', () => {
  const cases = [
    ['a div', '::: {#d .box}\n- Item.\n:::\n\n<div>raw</div>\n\nAfter.\n'],
    ['a block quote', '> - Item.\n\n<div>raw</div>\n\nAfter.\n'],
  ] as const;

  for (const [name, source] of cases) {
    it(`undoes and redoes a move of a raw block into ${name}`, () => {
      const current = open(`Before.\n\n${source}`);
      const start = markdownOf(current);
      select(current, textPos(current.state.doc, 'Item.') + 'Item.'.length);
      typeText(current, 'XY');
      const typed = markdownOf(current);
      const notices: string[] = [];
      const stop = subscribeNotices((key) => notices.push(key));
      // The default command of Delete moves the raw block into the container (a ReplaceAroundStep).
      expect(joinForward(current.state, current.view.dispatch)).toBe(true);
      const moved = markdownOf(current);
      expect(moved).not.toBe(typed);
      expect(nodesOf(current.state.doc, 'rawBlock')[0]?.node.attrs.value).toBe('<div>raw</div>');
      // Undo gives back the text before the move, then the text before the typing.
      current.commands.undo();
      expect(markdownOf(current)).toBe(typed);
      current.commands.undo();
      expect(markdownOf(current)).toBe(start);
      current.commands.redo();
      current.commands.redo();
      expect(markdownOf(current)).toBe(moved);
      stop();
      expect(notices).not.toContain('editor.guard.raw');
    });

    it(`Delete at the end of a list in ${name} selects the raw block and does not move it`, () => {
      const current = open(`Before.\n\n${source}`);
      const start = markdownOf(current);
      select(current, textPos(current.state.doc, 'Item.') + 'Item.'.length);
      typeText(current, 'XY');
      const typed = markdownOf(current);
      expect(pressKey(current, 'Delete')).toBe(true);
      // The first Delete only selects the raw block.
      expect(markdownOf(current)).toBe(typed);
      expect(current.state.selection).toBeInstanceOf(NodeSelection);
      const raw = nodesOf(current.state.doc, 'rawBlock')[0];
      expect(current.state.doc.resolve(raw?.pos ?? 0).depth).toBe(0);
      // The second Delete removes the raw block as one node. Undo gives it back.
      pressKey(current, 'Delete');
      expect(nodesOf(current.state.doc, 'rawBlock')).toHaveLength(0);
      const deleted = markdownOf(current);
      current.commands.undo();
      expect(markdownOf(current)).toBe(typed);
      current.commands.undo();
      expect(markdownOf(current)).toBe(start);
      current.commands.redo();
      current.commands.redo();
      expect(markdownOf(current)).toBe(deleted);
    });
  }

  it('still stops a change of the value of a raw block with an AttrStep', () => {
    const current = open('<div>raw</div>\n');
    const raw = nodesOf(current.state.doc, 'rawBlock')[0];
    const before = current.state.doc;
    const view = current.view;
    view.dispatch(view.state.tr.setNodeAttribute(raw?.pos ?? 0, 'value', '<p>new</p>'));
    expect(current.state.doc).toBe(before);
  });
});

describe('keys next to a table', () => {
  const source = 'Before.\n\n| a | b |\n| --- | --- |\n| cc | dd |\n\nAfter.\n';

  it('Backspace at the start of the block after a table moves the cursor into the last cell', () => {
    const current = open(source);
    select(current, textPos(current.state.doc, 'After.'));
    expect(pressKey(current, 'Backspace')).toBe(true);
    expect(current.state.selection).toBeInstanceOf(TextSelection);
    expect(current.state.selection.empty).toBe(true);
    expect(current.state.selection.$from.parent.textContent).toBe('dd');
    typeText(current, 'Z');
    expect(markdownOf(current)).toBe(
      'Before.\n\n| a | b |\n| --- | --- |\n| cc | ddZ |\n\nAfter.\n',
    );
  });

  it('Delete at the end of the block before a table moves the cursor into the first cell', () => {
    const current = open(source);
    select(current, textPos(current.state.doc, 'Before.') + 'Before.'.length);
    expect(pressKey(current, 'Delete')).toBe(true);
    expect(current.state.selection.empty).toBe(true);
    expect(current.state.selection.$from.parent.textContent).toBe('a');
    typeText(current, 'Z');
    expect(markdownOf(current)).toBe(
      'Before.\n\n| Za | b |\n| --- | --- |\n| cc | dd |\n\nAfter.\n',
    );
  });

  it('Backspace in an empty block after a table removes the block', () => {
    const current = open('| a | b |\n| --- | --- |\n| cc | dd |\n\nAfter.\n');
    const view = current.view;
    const pos = textPos(current.state.doc, 'After.');
    view.dispatch(view.state.tr.delete(pos, pos + 'After.'.length));
    select(current, pos);
    expect(pressKey(current, 'Backspace')).toBe(true);
    expect(current.state.selection.$from.parent.textContent).toBe('dd');
    expect(markdownOf(current)).toBe('| a | b |\n| --- | --- |\n| cc | dd |\n');
  });
});

describe('G9: the depth limit', () => {
  it('stops a transaction that makes the document deeper than 100 levels', () => {
    const current = open('A.\n');
    const schema = current.schema;
    let node: PmNode = schema.nodes.paragraph?.create(null, schema.text('deep')) as PmNode;
    for (let level = 0; level < 110; level += 1) {
      node = schema.nodes.blockquote?.create(null, node) as PmNode;
    }
    const notices: string[] = [];
    const stop = subscribeNotices((key) => notices.push(key));
    const before = current.state.doc;
    const view = current.view;
    view.dispatch(view.state.tr.replace(0, 0, new Slice(Fragment.from(node), 0, 0)));
    stop();
    expect(current.state.doc).toBe(before);
    expect(notices).toContain('editor.guard.depth');
  });

  it('lets a transaction with 20 levels through', () => {
    const current = open('A.\n');
    const schema = current.schema;
    let node: PmNode = schema.nodes.paragraph?.create(null, schema.text('deep')) as PmNode;
    for (let level = 0; level < 20; level += 1) {
      node = schema.nodes.blockquote?.create(null, node) as PmNode;
    }
    const view = current.view;
    view.dispatch(view.state.tr.replace(0, 0, new Slice(Fragment.from(node), 0, 0)));
    expect(nodesOf(current.state.doc, 'blockquote')).toHaveLength(20);
  });
});

describe('G10: tables stay rectangular', () => {
  const table = '| a | b |\n| --- | --- |\n| c | d |\n';

  it('sets colspan 1 on a cell that gets colspan 2', () => {
    const current = open(table);
    const cell = nodesOf(current.state.doc, 'tableCell')[0];
    const view = current.view;
    view.dispatch(
      view.state.tr.setNodeMarkup(cell?.pos ?? 0, undefined, { ...cell?.node.attrs, colspan: 2 }),
    );
    for (const { node } of nodesOf(current.state.doc, 'tableCell')) {
      expect(node.attrs.colspan).toBe(1);
    }
    expect(markdownOf(current)).toBe(table);
  });

  it('adds an empty cell to a row with too few cells', () => {
    const current = open(table);
    const cell = nodesOf(current.state.doc, 'tableCell')[1];
    const view = current.view;
    view.dispatch(
      view.state.tr.delete(cell?.pos ?? 0, (cell?.pos ?? 0) + (cell?.node.nodeSize ?? 0)),
    );
    for (const { node } of nodesOf(current.state.doc, 'tableRow')) {
      expect(node.childCount).toBe(2);
    }
    expect(markdownOf(current)).toBe('| a | b |\n| --- | --- |\n| c |  |\n');
  });
});

describe('G12: a heading and a cell have no line break', () => {
  it('Backspace that joins a paragraph with a line break into a heading gives a space', () => {
    const current = open('## Head\n\nLine one\\\nLine two\n');
    select(current, textPos(current.state.doc, 'Line one'));
    expect(pressKey(current, 'Backspace')).toBe(true);
    expect(nodesOf(current.state.doc, 'hardBreak')).toHaveLength(0);
    expect(current.state.doc.firstChild?.textContent).toBe('HeadLine one Line two');
    expect(markdownOf(current)).toBe('## HeadLine one Line two\n');
  });

  it('a line break that the user types in a heading becomes a space', () => {
    const current = open('## Head one\n');
    select(current, textPos(current.state.doc, ' one'));
    expect(pressKey(current, 'Enter', { shift: true })).toBe(true);
    expect(nodesOf(current.state.doc, 'hardBreak')).toHaveLength(0);
    // The space before "one" stays, and the line break adds no second space.
    expect(current.state.doc.firstChild?.textContent).toBe('Head one');
  });

  it('a line break that the user types in a cell becomes a space with the marks of the text on the two sides', () => {
    const current = open('| a | b |\n| --- | --- |\n| cc | **dd** |\n');
    select(current, textPos(current.state.doc, 'dd') + 1);
    expect(pressKey(current, 'Enter', { shift: true })).toBe(true);
    expect(nodesOf(current.state.doc, 'hardBreak')).toHaveLength(0);
    expect(markdownOf(current)).toBe('| a | b |\n| --- | --- |\n| cc | **d d** |\n');
  });

  it('keeps a line break in a paragraph', () => {
    const current = open('Line one\n');
    select(current, textPos(current.state.doc, ' one'));
    expect(pressKey(current, 'Enter', { shift: true })).toBe(true);
    expect(nodesOf(current.state.doc, 'hardBreak')).toHaveLength(1);
    expect(markdownOf(current)).toBe('Line\\\none\n');
  });
});
