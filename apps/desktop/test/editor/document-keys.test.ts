import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { destroyEditor, fullEditor, pressKey, textPos } from './helpers';

const MARKDOWN = '# Title\n\nFirst paragraph.\n\n- Item\n\nLast paragraph[^1].\n\n[^1]: A note.\n';

let editor: Editor | null = null;

afterEach(() => {
  if (editor !== null) destroyEditor(editor);
  editor = null;
});

function cursorAt(text: string): Editor {
  const result = fullEditor(MARKDOWN);
  const pos = textPos(result.state.doc, text);
  result.view.dispatch(
    result.state.tr.setSelection(TextSelection.create(result.state.doc, pos + 2)),
  );
  return result;
}

describe('Ctrl+Home and Ctrl+End (Section 12.2)', () => {
  it('Ctrl+End puts the cursor at the end of the last text of the document (the last note)', () => {
    editor = cursorAt('First');
    expect(pressKey(editor, 'End', { ctrl: true })).toBe(true);
    const { selection } = editor.state;
    expect(selection.empty).toBe(true);
    expect(selection.$head.parent.textContent).toBe('A note.');
    expect(selection.$head.parentOffset).toBe(selection.$head.parent.content.size);
  });

  it('Ctrl+Home puts the cursor at the start of the first text of the document', () => {
    editor = cursorAt('Last');
    expect(pressKey(editor, 'Home', { ctrl: true })).toBe(true);
    const { selection } = editor.state;
    expect(selection.empty).toBe(true);
    expect(selection.$head.parent.textContent).toBe('Title');
    expect(selection.$head.parentOffset).toBe(0);
  });

  it('Ctrl+Shift+End selects from the cursor to the end of the document', () => {
    editor = cursorAt('First');
    const anchor = editor.state.selection.anchor;
    expect(pressKey(editor, 'End', { ctrl: true, shift: true })).toBe(true);
    const { selection } = editor.state;
    expect(selection.anchor).toBe(anchor);
    expect(selection.$head.parent.textContent).toBe('A note.');
    expect(selection.$head.parentOffset).toBe(selection.$head.parent.content.size);
  });

  it('Ctrl+Shift+Home selects from the cursor to the start of the document', () => {
    editor = cursorAt('Last');
    const anchor = editor.state.selection.anchor;
    expect(pressKey(editor, 'Home', { ctrl: true, shift: true })).toBe(true);
    const { selection } = editor.state;
    expect(selection.anchor).toBe(anchor);
    expect(selection.from).toBe(1);
  });
});
