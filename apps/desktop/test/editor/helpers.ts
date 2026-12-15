// Helpers for the editor unit tests.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Editor } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import {
  checkNode,
  mdastToProseMirror,
  nodeFromJson,
  parseMarkdown,
  proseMirrorToMdast,
  writeMarkdown,
  type PmDocJson,
} from '@panelscribe/core';
import { editorExtensions } from '../../src/editor/host';
import { EDITOR_SCHEMA_OPTIONS, schemaExtensions } from '../../src/editor/schema/extensions';
import { REPO_ROOT } from '../helpers';

export const MARKDOWN_FIXTURES = join(REPO_ROOT, 'packages/core/test/fixtures/markdown');

export interface FixtureEntry {
  name: string;
  group: string;
  source?: 'tree' | 'file';
  tags: string[];
}

/** The entries of the Markdown fixture manifest of M2. */
export function fixtureEntries(): FixtureEntry[] {
  const text = readFileSync(join(MARKDOWN_FIXTURES, 'manifest.json'), 'utf8');
  return (JSON.parse(text) as { fixtures: FixtureEntry[] }).fixtures;
}

/** The input text of a fixture. */
export function fixtureInput(entry: FixtureEntry): string {
  return readFileSync(join(MARKDOWN_FIXTURES, entry.group, `${entry.name}.md`), 'utf8');
}

/** Make an editor with only the schema extensions, as the schema test does. */
export function schemaEditor(): Editor {
  return new Editor({
    ...EDITOR_SCHEMA_OPTIONS,
    element: null,
    extensions: schemaExtensions(),
  });
}

/** Parse Markdown body text and load it into the schema with the core loader. */
export function docFromMarkdown(editor: Editor, markdown: string): PmNode {
  const json: PmDocJson = mdastToProseMirror(parseMarkdown(markdown));
  const doc = nodeFromJson(editor.schema, json);
  checkNode(doc);
  return doc;
}

/** Put a document into the editor state (with the plugins of the editor). */
export function setDoc(editor: Editor, doc: PmNode): void {
  const state = EditorState.create({ doc, plugins: editor.state.plugins });
  // An editor with no element has no view. The field is private in the types of Tiptap.
  const mounted = (editor as unknown as { editorView: unknown }).editorView;
  if (!editor.isDestroyed && mounted !== null && mounted !== undefined) {
    editor.view.updateState(state);
  }
}

/** Make an editor with all extensions of the application, in an element of the document. */
export function fullEditor(markdown = ''): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    ...EDITOR_SCHEMA_OPTIONS,
    element,
    extensions: editorExtensions(),
  });
  if (markdown !== '') setDoc(editor, docFromMarkdown(editor, markdown));
  return editor;
}

/** Remove an editor of fullEditor from the document. */
export function destroyEditor(editor: Editor): void {
  const element = editor.view.dom.parentElement;
  editor.destroy();
  element?.remove();
}

/** The Markdown body text of the document of an editor. */
export function markdownOf(editor: Editor): string {
  return writeMarkdown(proseMirrorToMdast(editor.state.doc.toJSON() as PmDocJson));
}

/** The position of the first occurrence of a text in the document (the position of its first character). */
export function textPos(doc: PmNode, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText) {
      const index = (node.text ?? '').indexOf(text);
      if (index >= 0) found = pos + index;
    }
    return true;
  });
  if (found < 0) throw new Error(`The text "${text}" is not in the document.`);
  return found;
}

/** Type text at the selection as a user does: the input rules and the text input handlers run. */
export function typeText(editor: Editor, text: string): void {
  for (const character of text) {
    const view = editor.view;
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (handler) =>
      handler(view, from, to, character, () => view.state.tr.insertText(character, from, to)),
    );
    if (handled !== true) view.dispatch(view.state.tr.insertText(character, from, to));
  }
}

/** Press a key in the editor as a user does: the keymaps of the plugins run (for example "Delete"). */
export function pressKey(
  editor: Editor,
  key: string,
  modifiers: { shift?: boolean; ctrl?: boolean; meta?: boolean; alt?: boolean } = {},
): boolean {
  const view = editor.view;
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey: modifiers.shift ?? false,
    ctrlKey: modifiers.ctrl ?? false,
    metaKey: modifiers.meta ?? false,
    altKey: modifiers.alt ?? false,
    bubbles: true,
    cancelable: true,
  });
  return view.someProp('handleKeyDown', (handler) => handler(view, event)) === true;
}
