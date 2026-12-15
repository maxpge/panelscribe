// The undo groups of the editor (docs/M3-DESIGN.md Section 6.8).

import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { undo } from '@tiptap/pm/history';
import { destroyEditor, fullEditor, markdownOf, pressKey, typeText } from './helpers';

let editor: Editor | null = null;

afterEach(() => {
  if (editor !== null) destroyEditor(editor);
  editor = null;
});

function editorAtEnd(markdown: string): Editor {
  const result = fullEditor(markdown);
  result.view.dispatch(result.state.tr.setSelection(Selection.atEnd(result.state.doc)));
  return result;
}

describe('undo groups (Section 6.8)', () => {
  it('Enter closes the group: one undo removes only the new block and the text after Enter', () => {
    editor = editorAtEnd('Start.\n');
    typeText(editor, 'AAA');
    expect(pressKey(editor, 'Enter')).toBe(true);
    typeText(editor, 'BBB');
    expect(markdownOf(editor)).toBe('Start.AAA\n\nBBB\n');
    undo(editor.state, editor.view.dispatch);
    expect(markdownOf(editor)).toBe('Start.AAA\n');
    undo(editor.state, editor.view.dispatch);
    expect(markdownOf(editor)).toBe('Start.\n');
  });

  it('Enter in a list item closes the group', () => {
    editor = editorAtEnd('- One\n');
    typeText(editor, 'AAA');
    expect(pressKey(editor, 'Enter')).toBe(true);
    typeText(editor, 'BBB');
    expect(markdownOf(editor)).toBe('- OneAAA\n- BBB\n');
    undo(editor.state, editor.view.dispatch);
    expect(markdownOf(editor)).toBe('- OneAAA\n');
  });
});
