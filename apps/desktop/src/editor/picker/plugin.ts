// The "@" picker plugin: open, filter text, close, keyboard and insertion (docs/M3-DESIGN.md Section 5.8).

import { Extension } from '@tiptap/core';
import type { Node as PmNode, ResolvedPos } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';
import { findReservedPrefix, type MdCitationItem } from '@panelscribe/core';
import { QUERY_LIMIT, type PickerScope } from './items';

export interface PickerState {
  active: boolean;
  /** The position of "@", or of the start of the filter text if no "@" was typed. */
  from: number;
  /** True if the document has an "@" at `from`. */
  typed: boolean;
  scope: PickerScope;
  query: string;
  /** True after Shift+Enter: the next item goes into the atom before the cursor. */
  chain: boolean;
  /** The ID of the active option, for aria-activedescendant. */
  activeId: string | null;
}

export const CLOSED: PickerState = {
  active: false,
  from: 0,
  typed: false,
  scope: 'all',
  query: '',
  chain: false,
  activeId: null,
};

type PickerMeta =
  | { type: 'open'; from: number; typed: boolean; scope: PickerScope; chain?: boolean }
  | { type: 'close' }
  | { type: 'active'; id: string | null };

export const pickerKey = new PluginKey<PickerState>('panelscribePicker');

/** The start of the listbox ID of the picker. Each editor gets its own ID (pickerListboxId). */
export const PICKER_LISTBOX_ID = 'ps-picker-listbox';

let pickerCount = 0;

/**
 * The listbox ID of the picker of an editor, for aria-controls. Each editor has a different ID, thus
 * two editors on one screen (M4) do not refer to the list of the other editor.
 */
export function pickerListboxId(state: EditorState): string {
  const spec = pickerKey.get(state)?.spec as { listboxId?: unknown } | undefined;
  return typeof spec?.listboxId === 'string' ? spec.listboxId : PICKER_LISTBOX_ID;
}

/** The ID of an option of the picker list, for aria-activedescendant. */
export function pickerOptionId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`;
}

/** The keys that the picker uses while it is open. */
const PICKER_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Enter',
  'Tab',
  'Escape',
]);

/** The characters after which "@" opens the picker. */
const OPEN_AFTER = /[\s([{"'“‘«‹]/u;

/** The handler of the picker keys. The popup component sets it. */
export interface PickerKeyHandler {
  (key: string, shift: boolean): boolean;
}

let keyHandler: PickerKeyHandler | null = null;

export function setPickerKeyHandler(handler: PickerKeyHandler | null): void {
  keyHandler = handler;
}

/** True if the picker can open at this place: not in code, math, a raw node, a link or read-only. */
export function canOpenAt($pos: ResolvedPos): boolean {
  const parent = $pos.parent;
  if (!parent.isTextblock || parent.type.spec.code === true) return false;
  for (const mark of $pos.marks()) {
    if (mark.type.name === 'code' || mark.type.name === 'link') return false;
  }
  return true;
}

/** True if "@" after this text opens the picker (Section 5.8, "Open"). */
export function opensAfter(textBefore: string): boolean {
  if (textBefore === '') return true;
  const last = textBefore[textBefore.length - 1] ?? '';
  return OPEN_AFTER.test(last);
}

function queryOf(state: EditorState, picker: PickerState): string | null {
  const { selection, doc } = state;
  if (!selection.empty) return null;
  const start = picker.typed ? picker.from + 1 : picker.from;
  const head = selection.head;
  if (head < start) return null;
  const $start = doc.resolve(Math.min(start, doc.content.size));
  const $head = selection.$head;
  if ($start.parent !== $head.parent) return null;
  if (picker.typed && doc.textBetween(picker.from, picker.from + 1, '\n', '￼') !== '@') return null;
  const query = doc.textBetween(start, head, '\n', '￼');
  if (query.startsWith(' ') || query.length > QUERY_LIMIT || /[\n￼]/.test(query)) return null;
  return query;
}

function apply(tr: Transaction, value: PickerState, state: EditorState): PickerState {
  const meta = tr.getMeta(pickerKey) as PickerMeta | undefined;
  if (meta?.type === 'close') return CLOSED;
  let next = value;
  if (meta?.type === 'open') {
    next = {
      ...CLOSED,
      active: true,
      from: meta.from,
      typed: meta.typed,
      scope: meta.scope,
      chain: meta.chain === true,
    };
  } else if (meta?.type === 'active') {
    return value.active ? { ...value, activeId: meta.id } : value;
  } else if (!value.active) {
    return value;
  } else if (tr.docChanged) {
    // With "@", the start is the "@": a text typed before it moves the start. With no "@" (a shortcut
    // or Shift+Enter), the filter starts at `from`: a text typed at `from` is the filter.
    next = { ...value, from: tr.mapping.map(value.from, value.typed ? 1 : -1) };
  }
  const query = queryOf(state, next);
  if (query === null) return CLOSED;
  return query === next.query ? next : { ...next, query };
}

/** Open the picker at the cursor with no "@" (the shortcuts of Section 12). */
export function openPicker(view: EditorView, scope: PickerScope): boolean {
  const { state } = view;
  if (!view.editable || !state.selection.empty || !canOpenAt(state.selection.$from)) return false;
  view.dispatch(
    state.tr.setMeta(pickerKey, { type: 'open', from: state.selection.from, typed: false, scope }),
  );
  return true;
}

export function closePicker(view: EditorView): void {
  if (pickerKey.getState(view.state)?.active === true) {
    view.dispatch(view.state.tr.setMeta(pickerKey, { type: 'close' }));
  }
}

export function setActiveOption(view: EditorView, id: string | null): void {
  const picker = pickerKey.getState(view.state);
  if (picker?.active === true && picker.activeId !== id) {
    view.dispatch(view.state.tr.setMeta(pickerKey, { type: 'active', id }));
  }
}

function itemKind(key: string): 'citation' | 'reference' {
  return findReservedPrefix(key) === null ? 'citation' : 'reference';
}

function citationItem(key: string): MdCitationItem {
  return { key, kind: itemKind(key), suppressAuthor: false, prefix: '', suffix: '' };
}

/** The citation atom before a position that a new item can join, or null. */
function joinTarget(
  doc: PmNode,
  pos: number,
  kind: 'citation' | 'reference',
  chain: boolean,
): { node: PmNode; pos: number } | null {
  const before = doc.resolve(pos).nodeBefore;
  if (before === null || before.type.name !== 'citation') return null;
  const items = before.attrs.items as MdCitationItem[];
  if (items.length === 0 || items.some((item) => item.kind !== kind)) return null;
  if (before.attrs.mode !== 'bracketed' && !chain) return null;
  return { node: before, pos: pos - before.nodeSize };
}

/**
 * Insert an item. The "@" and the filter text become the atom in one transaction, thus one undo
 * step gives them back. `keepOpen` (Shift+Enter) keeps the picker open with an empty filter.
 */
export function insertPickerItem(view: EditorView, key: string, keepOpen: boolean): boolean {
  const { state } = view;
  const picker = pickerKey.getState(state);
  const citation = state.schema.nodes.citation;
  if (picker?.active !== true || citation === undefined) return false;
  const from = picker.from;
  const to = state.selection.head;
  const kind = itemKind(key);
  let tr = state.tr.delete(from, to);
  const target = joinTarget(tr.doc, from, kind, picker.chain);
  let cursor: number;
  if (target !== null) {
    const items = [...(target.node.attrs.items as MdCitationItem[]), citationItem(key)];
    tr = tr.setNodeMarkup(target.pos, undefined, { mode: 'bracketed', items });
    cursor = target.pos + target.node.nodeSize;
  } else {
    const mode = kind === 'reference' ? 'textual' : 'bracketed';
    const node = citation.create({ mode, items: [citationItem(key)] });
    // Two citation atoms with no text between them make a tree that the writer refuses. A space
    // separates the new atom from a citation atom directly before or after it.
    const $at = tr.doc.resolve(from);
    let at = from;
    if ($at.nodeBefore?.type === citation) {
      tr = tr.insertText(' ', at);
      at += 1;
    }
    const spaceAfter = $at.nodeAfter?.type === citation;
    tr = tr.insert(at, node);
    cursor = at + node.nodeSize;
    if (spaceAfter) tr = tr.insertText(' ', cursor);
  }
  tr = tr.setSelection(TextSelection.create(tr.doc, cursor));
  closeHistory(tr);
  if (keepOpen) {
    tr = tr.setMeta(pickerKey, {
      type: 'open',
      from: cursor,
      typed: false,
      scope: picker.scope,
      chain: true,
    });
  } else {
    tr = tr.setMeta(pickerKey, { type: 'close' });
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function pickerPlugin(): Plugin<PickerState> {
  pickerCount += 1;
  const listboxId = `${PICKER_LISTBOX_ID}-${pickerCount}`;
  return new Plugin<PickerState>({
    key: pickerKey,
    listboxId,
    state: {
      init: () => CLOSED,
      apply: (tr, value, _old, state) => apply(tr, value, state),
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== '@' || !view.editable) return false;
        const $from = view.state.doc.resolve(from);
        if (!canOpenAt($from)) return false;
        const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '￼');
        if (!opensAfter(before)) return false;
        const tr = view.state.tr.insertText('@', from, to);
        tr.setMeta(pickerKey, { type: 'open', from, typed: true, scope: 'all' });
        view.dispatch(tr);
        return true;
      },
      handleKeyDown(view, event) {
        const picker = pickerKey.getState(view.state);
        if (picker?.active !== true || !PICKER_KEYS.has(event.key)) return false;
        if (event.key === 'Escape') {
          closePicker(view);
          return true;
        }
        if (keyHandler === null) return false;
        const handled = keyHandler(event.key, event.shiftKey);
        if (handled) event.preventDefault();
        return handled;
      },
      handleDOMEvents: {
        blur(view) {
          closePicker(view);
          return false;
        },
      },
      attributes(state): Record<string, string> {
        const picker = pickerKey.getState(state);
        if (picker?.active !== true) return {};
        // ARIA 1.2 does not permit aria-expanded on a textbox. The popup state is aria-controls.
        const attributes: Record<string, string> = {
          'aria-controls': listboxId,
          'aria-autocomplete': 'list',
        };
        if (picker.activeId !== null) attributes['aria-activedescendant'] = picker.activeId;
        return attributes;
      },
    },
  });
}

export const Picker = Extension.create({
  name: 'panelscribePicker',
  addProseMirrorPlugins: () => [pickerPlugin()],
});
