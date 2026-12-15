// The editor host of the editor chunk: one Tiptap editor for all files (docs/M3-DESIGN.md Section 7.8).
//
// The host keeps one editor view. Each open file has its own EditorState with its own undo history.
// A change of file replaces the state of the view. All states use the plugins of the one editor, thus
// a kept state stays valid. The view element moves between the containers of the editor components.

import { Editor, Extension } from '@tiptap/core';
import { Dropcursor, Gapcursor, Placeholder, UndoRedo } from '@tiptap/extensions';
import { closeHistory } from '@tiptap/pm/history';
import { EditorState, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { checkNode, nodeFromJson } from '@panelscribe/core';
import { isApplePlatform } from '../platform/shortcut';
import { t } from '../text';
import { EDITOR_SCHEMA_OPTIONS, schemaExtensions } from './schema/extensions';
import { GuardKeys, Guards } from './plugins/guards';
import { Labels } from './plugins/decorations';
import { Paste } from './plugins/paste';
import { Picker } from './picker/plugin';
import { Spelling } from './spelling/plugin';
import { placeOf, positionOf } from './place';
import { setDocumentHost, type BlockPlace, type DocumentHost } from './sessions';

/** The keyboard shortcuts of the editor commands (Section 12.2). The editor component runs them. */
export interface ShortcutHandler {
  (name: string): boolean;
}

let shortcutHandler: ShortcutHandler | null = null;

export function setShortcutHandler(handler: ShortcutHandler | null): void {
  shortcutHandler = handler;
}

const run = (name: string) => () => shortcutHandler?.(name) ?? false;

/** The shortcuts that the schema extensions do not have (Section 12.2). */
const Shortcuts = Extension.create({
  name: 'panelscribeShortcuts',
  // Before the keymaps of the schema extensions: Enter on a selected atom opens its editor.
  priority: 1000,
  addKeyboardShortcuts() {
    const editItemEnter = run('edit_item_enter');
    return {
      'Mod-s': run('save_now'),
      'Mod-Alt-k': run('link'),
      'Mod-Shift-f': run('insert_figure_reference'),
      'Mod-Shift-c': run('insert_citation'),
      'Mod-Shift-m': run('inline_math'),
      'Mod-Alt-f': run('footnote'),
      'Mod-Alt-Shift-v': run('paste_markdown'),
      'Mod-y': run('redo'),
      'Mod-;': run('next_spelling_problem'),
      F7: run('next_spelling_problem'),
      'Mod-Shift-;': run('spelling_suggestions'),
      'Shift-F10': run('spelling_suggestions'),
      // Section 6.8: Enter closes the history group. The new block and the text after it are
      // the next group.
      Enter: () => {
        this.editor.view.dispatch(closeHistory(this.editor.state.tr));
        return editItemEnter();
      },
      Escape: run('escape'),
    };
  },
});

/**
 * Move the cursor to the start (-1) or to the end (1) of the document. With `extend`, the selection
 * starts at its anchor and goes to the start or the end.
 */
export function selectDocumentEdge(
  state: EditorState,
  side: -1 | 1,
  extend: boolean,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const edge = side < 0 ? Selection.atStart(state.doc) : Selection.atEnd(state.doc);
  const selection = extend ? TextSelection.between(state.selection.$anchor, edge.$head) : edge;
  dispatch?.(state.tr.setSelection(selection).scrollIntoView());
  return true;
}

/**
 * Section 12.2: Ctrl+Home and Ctrl+End (also Cmd+Up and Cmd+Down on macOS) go to the start and the
 * end of the document. The browser does not draw the blocks out of view (`content-visibility`). Thus
 * the native key can stop at the start of the last block, and the text that the user types then goes
 * to a different place.
 */
const DocumentKeys = Extension.create({
  name: 'panelscribeDocumentKeys',
  addKeyboardShortcuts() {
    const edge = (side: -1 | 1, extend: boolean) => () =>
      selectDocumentEdge(this.editor.state, side, extend, this.editor.view.dispatch);
    const keys: Record<string, () => boolean> = {
      'Mod-Home': edge(-1, false),
      'Mod-End': edge(1, false),
      'Shift-Mod-Home': edge(-1, true),
      'Shift-Mod-End': edge(1, true),
    };
    if (isApplePlatform()) {
      keys['Mod-ArrowUp'] = edge(-1, false);
      keys['Mod-ArrowDown'] = edge(1, false);
      keys['Shift-Mod-ArrowUp'] = edge(-1, true);
      keys['Shift-Mod-ArrowDown'] = edge(1, true);
    }
    return keys;
  },
});

/** The extensions of the editor: the schema extensions, then the behaviour. */
export function editorExtensions() {
  return [
    ...schemaExtensions(),
    UndoRedo.configure({ newGroupDelay: 500 }),
    Placeholder.configure({
      placeholder: () => t('editor.placeholder'),
      showOnlyWhenEditable: true,
    }),
    Gapcursor,
    Dropcursor,
    Guards,
    GuardKeys,
    Labels,
    Paste,
    Picker,
    Spelling,
    Shortcuts,
    DocumentKeys,
  ];
}

export class EditorHost implements DocumentHost {
  readonly editor: Editor;
  /** The element that contains the editor view. It moves between the editor components. */
  readonly element: HTMLDivElement;
  /** The file session that the view shows now, or null. */
  owner: unknown = null;

  /** Show the state of a file session in a container. */
  show(owner: unknown, container: HTMLElement, state: EditorState, editable: boolean): void {
    if (this.element.parentElement !== container) container.appendChild(this.element);
    this.owner = owner;
    if (this.view.state !== state) this.view.updateState(state);
    this.editor.setEditable(editable, false);
  }

  /** Remove the view from its container if it shows the file session. */
  hide(owner: unknown): boolean {
    if (this.owner !== owner) return false;
    this.owner = null;
    this.element.remove();
    return true;
  }

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'ps-editor-host';
    this.editor = new Editor({
      ...EDITOR_SCHEMA_OPTIONS,
      element: this.element,
      extensions: editorExtensions(),
      editable: false,
      autofocus: false,
      editorProps: {
        attributes: {
          role: 'textbox',
          'aria-multiline': 'true',
          class: 'ps-editor',
          // Rule S13: no spelling, correction or capital service of the system or the WebView
          // gets or changes the text. Panelscribe has its own spell check (Section 9).
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
          'data-gramm': 'false',
        },
      },
    });
  }

  get view() {
    return this.editor.view;
  }

  /** A new editor state for a file. The core loader checks the JSON (OP8). */
  createState(json: unknown, place: BlockPlace | null): EditorState {
    const schema = this.editor.schema;
    const doc = nodeFromJson(schema, json);
    checkNode(doc);
    let selection: Selection = Selection.atStart(doc);
    if (place !== null) {
      const pos = positionOf(doc, place);
      selection = TextSelection.near(doc.resolve(pos));
    }
    return EditorState.create({ doc, selection, plugins: this.editor.state.plugins });
  }

  docJson(state: unknown): unknown {
    return (state as EditorState).doc.toJSON();
  }

  plainText(state: unknown): string {
    const doc = (state as EditorState).doc;
    return doc.textBetween(0, doc.content.size, '\n\n', '');
  }

  place(state: unknown): BlockPlace | null {
    const editorState = state as EditorState;
    return placeOf(editorState.doc, editorState.selection.head);
  }
}

let host: EditorHost | null = null;

/** The one editor host. The first call makes it and gives it to the sessions module. */
export function getEditorHost(): EditorHost {
  if (host === null) {
    host = new EditorHost();
    setDocumentHost(host);
  }
  return host;
}
