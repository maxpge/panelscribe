// The editor commands of docs/M3-DESIGN.md Section 12.2 (owner A).

import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { closeHistory, redo, undo } from '@tiptap/pm/history';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow } from '@tiptap/pm/tables';
import type { TextKey } from '../text';
import type { FileSession } from './sessions';
import type { EditorCommand, EditorCommandId } from './types';
import { markedWordAt } from './spelling/plugin';

/** The commands with a shortcut have the keys `shortcut.<name>_mac` and `shortcut.<name>_other`. */
const WITH_SHORTCUT = new Set<EditorCommandId>([
  'bold',
  'italic',
  'code',
  'link',
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bullet_list',
  'ordered_list',
  'quote',
  'code_block',
  'insert_reference',
  'insert_figure_reference',
  'insert_citation',
  'inline_math',
  'footnote',
  'edit_item',
  'undo',
  'redo',
  'paste_markdown',
  'save_now',
  'next_spelling_problem',
  'spelling_suggestions',
]);

const ATOM_TYPES = new Set(['citation', 'inlineMath', 'displayMath']);
const ATTRIBUTE_TYPES = new Set(['heading', 'div']);

export function commandOf(id: EditorCommandId, mac: boolean): EditorCommand {
  return {
    id,
    labelKey: `palette.${id}` as TextKey,
    shortcutKey: WITH_SHORTCUT.has(id)
      ? (`shortcut.${id}_${mac ? 'mac' : 'other'}` as TextKey)
      : null,
  };
}

/** The UI actions of the editor component that the commands call. */
export interface CommandContext {
  editor: Editor | null;
  session: FileSession | null;
  mac: boolean;
  openPicker(scope: 'all' | 'figures' | 'literature'): void;
  editItem(): void;
  editLink(): void;
  editAttributes(): void;
  pasteMarkdown(): void;
  openSpellingMenu(next: boolean): void;
  openLink(url: string): void;
  compare(): void;
}

/** The link at the cursor, or null. */
export function linkAt(editor: Editor): { href: string; from: number; to: number } | null {
  const { state } = editor;
  const type = state.schema.marks.link;
  if (type === undefined) return null;
  const { $from } = state.selection;
  const pos = $from.pos;
  const start = $from.start();
  let run: { href: string; from: number; to: number } | null = null;
  let found: { href: string; from: number; to: number } | null = null;
  $from.parent.forEach((child, offset) => {
    if (found !== null) return;
    const from = start + offset;
    const mark = type.isInSet(child.marks);
    if (mark === undefined) {
      if (run !== null && run.from <= pos && pos <= run.to) found = run;
      run = null;
      return;
    }
    const href = String(mark.attrs.href);
    if (run !== null && run.href === href && run.to === from) run.to = from + child.nodeSize;
    else run = { href, from, to: from + child.nodeSize };
  });
  const last = run as { href: string; from: number; to: number } | null;
  if (found === null && last !== null && last.from <= pos && pos <= last.to) found = last;
  return found;
}

/** The selected atom, or null. */
export function selectedAtom(editor: Editor): { name: string; pos: number } | null {
  const selection = editor.state.selection;
  if (!(selection instanceof NodeSelection)) return null;
  const name = selection.node.type.name;
  return ATOM_TYPES.has(name) ? { name, pos: selection.from } : null;
}

/** The heading, the div or the span with attributes at the cursor. */
export function attributeTarget(editor: Editor): { kind: 'node' | 'span'; pos: number } | null {
  const { $from } = editor.state.selection;
  const span = editor.state.schema.marks.span;
  if (span !== undefined && span.isInSet($from.marks())) return { kind: 'span', pos: $from.pos };
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if (ATTRIBUTE_TYPES.has($from.node(depth).type.name))
      return { kind: 'node', pos: $from.before(depth) };
  }
  return null;
}

function inTable(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'table') return true;
  }
  return false;
}

/** The commands that are available now (Section 12.1: a command that is not available is not listed). */
export function availableCommands(context: CommandContext): EditorCommandId[] {
  const { editor, session } = context;
  const ids: EditorCommandId[] = [];
  const status = session?.status.kind;
  const editable = editor !== null && session !== null && session.editable && editor.isEditable;
  if (editable && editor !== null) {
    ids.push(
      'bold',
      'italic',
      'code',
      'link',
      'paragraph',
      'heading_1',
      'heading_2',
      'heading_3',
      'bullet_list',
      'ordered_list',
      'quote',
      'code_block',
      'horizontal_rule',
      'insert_reference',
      'insert_figure_reference',
      'insert_citation',
      'inline_math',
      'display_math',
      'footnote',
    );
    const link = linkAt(editor);
    if (link !== null) ids.push('open_link', 'remove_link');
    if (selectedAtom(editor) !== null) ids.push('edit_item');
    if (attributeTarget(editor) !== null) ids.push('edit_attributes');
    if (inTable(editor)) {
      ids.push('table_add_row', 'table_add_column', 'table_delete_row', 'table_delete_column');
    }
    ids.push('undo', 'redo', 'paste_markdown', 'next_spelling_problem');
    if (markedWordAt(editor.state, editor.state.selection.head) !== null)
      ids.push('spelling_suggestions');
  } else if (editor !== null && session?.state !== null && linkAt(editor) !== null) {
    ids.push('open_link');
  }
  if (session !== null && session.hasUnsavedChanges && status !== 'conflict') ids.push('save_now');
  if (
    status === 'cannotSave' &&
    session?.status.kind === 'cannotSave' &&
    session.status.cause === 'snapshot'
  ) {
    ids.push('save_without_snapshot');
  }
  if (status === 'conflict') ids.push('load_new_version', 'keep_my_version', 'compare_versions');
  if (session?.status.kind === 'readOnly' && session.status.reason === 'exportChange') {
    ids.push('edit_file', 'show_export_changes');
  }
  return ids;
}

function insertNode(editor: Editor, name: string, attrs: Record<string, unknown>): boolean {
  const type = editor.schema.nodes[name];
  if (type === undefined) return false;
  const { state } = editor;
  const node = type.create(attrs);
  const tr = state.tr.replaceSelectionWith(node);
  closeHistory(tr);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** A footnote label that the document does not use. */
export function newFootnoteLabel(editor: Editor): string {
  const used = new Set<string>();
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'footnoteReference' || node.type.name === 'footnoteDefinition') {
      used.add(String(node.attrs.label));
    }
    return true;
  });
  let number = used.size + 1;
  while (used.has(String(number))) number += 1;
  return String(number);
}

/** "Insert a footnote": a reference at the cursor and a definition at the end of the text. */
export function insertFootnote(editor: Editor): boolean {
  const { state, schema } = editor;
  const reference = schema.nodes.footnoteReference;
  const definition = schema.nodes.footnoteDefinition;
  const paragraph = schema.nodes.paragraph;
  if (reference === undefined || definition === undefined || paragraph === undefined) return false;
  const label = newFootnoteLabel(editor);
  let tr = state.tr.replaceSelectionWith(reference.create({ label }), false);
  const end = tr.doc.content.size;
  tr = tr.insert(end, definition.create({ label }, paragraph.create()));
  tr = tr.setSelection(TextSelection.create(tr.doc, end + 2));
  closeHistory(tr);
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function runEditorCommand(id: EditorCommandId, context: CommandContext): boolean {
  const { editor, session } = context;
  if (!availableCommands(context).includes(id)) return false;
  const chain = () => editor?.chain().focus();
  switch (id) {
    case 'bold':
      return chain()?.toggleBold().run() ?? false;
    case 'italic':
      return chain()?.toggleItalic().run() ?? false;
    case 'code':
      return chain()?.toggleCode().run() ?? false;
    case 'link':
      context.editLink();
      return true;
    case 'open_link': {
      const link = editor === null ? null : linkAt(editor);
      if (link !== null) context.openLink(link.href);
      return link !== null;
    }
    case 'remove_link': {
      const link = editor === null ? null : linkAt(editor);
      const type = editor?.schema.marks.link;
      if (editor === null || link === null || type === undefined) return false;
      editor.view.dispatch(editor.state.tr.removeMark(link.from, link.to, type));
      return true;
    }
    case 'paragraph':
      return chain()?.setParagraph().run() ?? false;
    case 'heading_1':
      return chain()?.toggleHeading({ level: 1 }).run() ?? false;
    case 'heading_2':
      return chain()?.toggleHeading({ level: 2 }).run() ?? false;
    case 'heading_3':
      return chain()?.toggleHeading({ level: 3 }).run() ?? false;
    case 'bullet_list':
      return chain()?.toggleBulletList().run() ?? false;
    case 'ordered_list':
      return chain()?.toggleOrderedList().run() ?? false;
    case 'quote':
      return chain()?.toggleBlockquote().run() ?? false;
    case 'code_block':
      return chain()?.toggleCodeBlock().run() ?? false;
    case 'horizontal_rule':
      return chain()?.setHorizontalRule().run() ?? false;
    case 'insert_reference':
      context.openPicker('all');
      return true;
    case 'insert_figure_reference':
      context.openPicker('figures');
      return true;
    case 'insert_citation':
      context.openPicker('literature');
      return true;
    case 'inline_math': {
      if (editor === null) return false;
      const ok = insertNode(editor, 'inlineMath', { latex: 'x' });
      if (ok) {
        const pos = editor.state.selection.from - 1;
        editor.view.dispatch(
          editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)),
        );
        context.editItem();
      }
      return ok;
    }
    case 'display_math': {
      if (editor === null) return false;
      const ok = insertNode(editor, 'displayMath', { latex: 'x', attributes: null });
      if (ok) {
        const pos = editor.state.selection.from - 1;
        editor.view.dispatch(
          editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)),
        );
        context.editItem();
      }
      return ok;
    }
    case 'footnote':
      return editor === null ? false : insertFootnote(editor);
    case 'edit_item':
      context.editItem();
      return true;
    case 'edit_attributes':
      context.editAttributes();
      return true;
    case 'table_add_row':
      return editor === null ? false : addRowAfter(editor.state, editor.view.dispatch);
    case 'table_add_column':
      return editor === null ? false : addColumnAfter(editor.state, editor.view.dispatch);
    case 'table_delete_row':
      return editor === null ? false : deleteRow(editor.state, editor.view.dispatch);
    case 'table_delete_column':
      return editor === null ? false : deleteColumn(editor.state, editor.view.dispatch);
    case 'undo':
      return editor === null ? false : undo(editor.state, editor.view.dispatch);
    case 'redo':
      return editor === null ? false : redo(editor.state, editor.view.dispatch);
    case 'paste_markdown':
      context.pasteMarkdown();
      return true;
    case 'save_now':
      // Section 6.8: the save closes the history group. Undo after the save does not remove the
      // text before the save and the text after the save in one step.
      if (editor !== null) editor.view.dispatch(closeHistory(editor.state.tr));
      void session?.save();
      return true;
    case 'save_without_snapshot':
      void session?.saveWithoutSnapshot();
      return true;
    case 'next_spelling_problem':
      context.openSpellingMenu(true);
      return true;
    case 'spelling_suggestions':
      context.openSpellingMenu(false);
      return true;
    case 'load_new_version':
      void session?.loadNewVersion();
      return true;
    case 'keep_my_version':
      void session?.keepMyVersion();
      return true;
    case 'compare_versions':
      context.compare();
      return true;
    case 'edit_file':
      session?.acceptExportChange();
      return true;
    case 'show_export_changes':
      session?.showExportChanges();
      return true;
    default:
      return false;
  }
}
