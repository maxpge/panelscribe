// The input rules of the editor, with guards G1 and G7 (docs/M3-DESIGN.md Section 6.7).

import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { destroyEditor, fullEditor, markdownOf, textPos, typeText } from './helpers';

let editor: Editor | null = null;

afterEach(() => {
  if (editor !== null) destroyEditor(editor);
  editor = null;
});

/** Type text into an empty paragraph and give the Markdown of the result. */
function typed(text: string): string {
  editor = fullEditor();
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)));
  typeText(editor, text);
  return markdownOf(editor);
}

/** Type text at a position in a document and give the Markdown of the result. */
function typedAt(markdown: string, find: string, offset: number, text: string): string {
  editor = fullEditor(markdown);
  const pos = textPos(editor.state.doc, find) + offset;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
  typeText(editor, text);
  return markdownOf(editor);
}

describe('block rules', () => {
  it.each([
    ['# Title', '# Title\n'],
    ['## Title', '## Title\n'],
    ['> Quote', '> Quote\n'],
    ['- Item', '- Item\n'],
    ['1. Item', '1. Item\n'],
  ])('"%s" gives the block', (input, output) => {
    expect(typed(input)).toBe(output);
  });

  it('"```" and a space gives a code block', () => {
    typed('``` ');
    expect(editor?.state.doc.firstChild?.type.name).toBe('codeBlock');
  });

  it('"---" gives a horizontal rule', () => {
    typed('---');
    expect(editor?.state.doc.firstChild?.type.name).toBe('horizontalRule');
  });
});

describe('mark rules', () => {
  it.each([
    ['A **bold** ', 'A **bold** \n'],
    ['A *italic* ', 'A *italic* \n'],
    ['A `code` ', 'A `code` \n'],
  ])('"%s" gives the mark', (input, output) => {
    const markdown = typed(input);
    expect(markdown.trimEnd()).toBe(output.trimEnd());
    let marks = 0;
    editor?.state.doc.descendants((node) => {
      if (node.isText) marks += node.marks.length;
      return true;
    });
    expect(marks).toBe(1);
  });
});

describe('G1: no rule in code', () => {
  it.each(['**b** ', '*i* ', '`c` ', '$x$ '])('keeps "%s" as text in a code span', (input) => {
    typedAt('A `code` b.\n', 'code', 4, input);
    const code: string[] = [];
    editor?.state.doc.descendants((node) => {
      if (node.type.name === 'inlineMath') code.push('math');
      if (node.isText && node.marks.some((mark) => mark.type.name === 'code')) {
        code.push(node.text ?? '');
      }
      return true;
    });
    expect(code).toEqual([`code${input}`]);
  });

  it.each(['# ', '> ', '- ', '**b** ', '$x$ '])('keeps "%s" as text in a code block', (input) => {
    const markdown = typedAt('```\nx\n```\n', 'x', 1, input);
    expect(markdown).toBe(`\`\`\`\nx${input}\n\`\`\`\n`);
  });

  it('runs the rules again after the code span', () => {
    const markdown = typedAt('A `code` b.\n', ' b.', 3, ' *i* ');
    expect(markdown).toBe('A `code` b. *i*\n');
  });
});

describe('G7: the inline math rule', () => {
  it('makes inline math from "$x$ "', () => {
    typed('A $x^2$ ');
    let latex: string | null = null;
    editor?.state.doc.descendants((node) => {
      if (node.type.name === 'inlineMath') latex = String(node.attrs.latex);
      return true;
    });
    expect(latex).toBe('x^2');
    expect(markdownOf(editor as Editor)).toBe('A $x^2$\n');
  });

  it.each([
    ['a space before the closing $', 'A $x $ '],
    ['a space after the opening $', 'A $ x$ '],
    ['a digit after the closing $', 'A $x$5'],
    ['a backslash before the opening $', 'A \\$x$ '],
    ['two $ characters', 'A $$x$ '],
    ['an empty TeX text', 'A $$ '],
  ])('gives no math with %s', (_name, input) => {
    typed(input);
    let math = 0;
    editor?.state.doc.descendants((node) => {
      if (node.type.name === 'inlineMath') math += 1;
      return true;
    });
    expect(math).toBe(0);
  });

  it('keeps the typed character after the math', () => {
    typed('A $x$, b');
    expect(editor?.state.doc.textContent).toBe('A , b');
  });
});
