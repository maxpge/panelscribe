// The interface between the editor (part A) and the application (part B).
// docs/M3-DESIGN.md Section 17.2 gives the contract. Part B imports only types from this folder,
// except the two dynamic imports of Section 14.3.

import type { AdapterError, ManuscriptWordCount, ValidationIssue } from '@panelscribe/core';
import type { TextKey } from '../text';
import type { DesktopAdapter, EditorPlace, SpellingLanguage } from '../platform/types';

export interface EditorFileRef {
  sessionId: string;
  /** For example "sections/introduction.md" or "results/growth.md". */
  relativePath: string;
  kind: 'section' | 'result';
}

export type ReadOnlyReason =
  | 'session'
  | 'check'
  | 'timeLimit'
  | 'tooDeep'
  | 'tooLarge'
  | 'worker'
  | 'frontMatter'
  | 'exportChange'
  | 'missing'
  | 'readFailed';

export type SaveState =
  | { kind: 'loading' }
  | { kind: 'clean' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'conflict'; removed: boolean }
  | {
      kind: 'cannotSave';
      cause: 'check' | 'worker' | 'snapshot' | 'write';
      error: AdapterError | null;
    }
  | { kind: 'readOnly'; reason: ReadOnlyReason; error: AdapterError | null }
  | { kind: 'missing' };

export interface EditorStatus {
  file: EditorFileRef;
  save: SaveState;
  /** ManuscriptWordCount.text. Null before the first worker result. */
  words: number | null;
  /** False if the file on the disk is not in the canonical form and no save occurred after the open. */
  canonical: boolean;
  spellingLanguage: SpellingLanguage;
  /** The number of marked words. Null while the first spell check runs. */
  spellingProblems: number | null;
  /** The href of the link at the cursor, or null (Section 5.9). The status bar shows it. */
  link?: string | null;
}

export interface OutlineEntry {
  /** WordCountPart.headingIndex. */
  headingIndex: number;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  ownWords: number | null;
  totalWords: number | null;
  /** True if the cursor is in this part. */
  current: boolean;
}

export interface Outline {
  /** ManuscriptWordCount.text. */
  totalWords: number | null;
  entries: OutlineEntry[];
}

export interface ContextItem {
  /** A citation key or a label, for example "smith2020" or "fig:growth.a". */
  key: string;
  /** For a citation: the first author, the year and the start of the title. Else null. */
  detail: string | null;
  /** False for a key that is not in references.lock.json or not in the project. */
  known: boolean;
}

export interface SectionContext {
  cited: ContextItem[];
  figures: ContextItem[];
  tables: ContextItem[];
  otherReferences: ContextItem[];
}

export interface PickerItem {
  /** The key that the atom gets, for example "fig:growth.a" or "smith2020". */
  key: string;
  /** The first line in the list. */
  label: string;
  /** The second line, for example the title. */
  detail: string | null;
}

/** The data of the "@" picker that comes from the project model (part B). */
export interface PickerSource {
  /** The figures and their panels, in story order. Keys "fig:<id>" and "fig:<id>.<panel>". */
  figures(): readonly PickerItem[];
  /** Keys "tab:<id>". */
  tables(): readonly PickerItem[];
  /**
   * The citation keys of references/references.lock.json. In M3 the result is an array.
   * M6 can give a Promise (a search in Zotero). The picker shows the other groups first.
   */
  literature(query: string): readonly PickerItem[] | Promise<readonly PickerItem[]>;
}

export type EditorCommandId =
  | 'bold'
  | 'italic'
  | 'code'
  | 'link'
  | 'open_link'
  | 'remove_link'
  | 'paragraph'
  | 'heading_1'
  | 'heading_2'
  | 'heading_3'
  | 'bullet_list'
  | 'ordered_list'
  | 'quote'
  | 'code_block'
  | 'horizontal_rule'
  | 'insert_reference'
  | 'insert_figure_reference'
  | 'insert_citation'
  | 'inline_math'
  | 'display_math'
  | 'footnote'
  | 'edit_item'
  | 'edit_attributes'
  | 'table_add_row'
  | 'table_add_column'
  | 'table_delete_row'
  | 'table_delete_column'
  | 'undo'
  | 'redo'
  | 'paste_markdown'
  | 'save_now'
  | 'save_without_snapshot'
  | 'next_spelling_problem'
  | 'spelling_suggestions'
  | 'load_new_version'
  | 'keep_my_version'
  | 'compare_versions'
  | 'edit_file'
  | 'show_export_changes';

export interface EditorCommand {
  id: EditorCommandId;
  labelKey: TextKey;
  /** Null for a command with no shortcut. The key gives the text for this system. */
  shortcutKey: TextKey | null;
}

export interface SectionEditorProps {
  adapter: DesktopAdapter;
  file: EditorFileRef;
  /**
   * The name of the section or of the Result, for the accessible name of the text ("Text of
   * Introduction"). With no name, the name has the file path.
   */
  name?: string;
  /** False if the session is read-only. */
  canWrite: boolean;
  /** 'screen': the section screen. 'pane': the Result text pane (Section 5.2). */
  layout: 'screen' | 'pane';
  /** The group order of the "@" picker (Section 5.8). */
  pickerOrder: 'figuresFirst' | 'literatureFirst';
  pickerSource: PickerSource;
  focusMode: boolean;
  spellingLanguage: SpellingLanguage;
  /** The place from editor-state.json. Null: the start of the file. */
  initialPlace: EditorPlace | null;
  onStatus(status: EditorStatus): void;
  onOutline(outline: Outline): void;
  onContext(context: SectionContext): void;
  /** At most one time in 2 s (Section 11). */
  onPlace(place: EditorPlace): void;
  /** The problems of this file. They replace the earlier problems of the file. */
  onProblems(relativePath: string, issues: readonly ValidationIssue[]): void;
  /** Esc in the text with no open popup, while focus mode is on. */
  onLeaveFocusMode(): void;
  /** The commands of this editor changed. The palette reads them again with commands(). */
  onCommandsChange(): void;
}

export interface SectionEditorHandle {
  focus(): void;
  scrollToHeading(headingIndex: number): void;
  /** Select the first citation or reference with this key. */
  selectFirstOccurrence(key: string): void;
  /** The commands that are available now. */
  commands(): readonly EditorCommand[];
  runCommand(id: EditorCommandId): void;
}

/** The sessions module (apps/desktop/src/editor/sessions/index.ts). Part B loads it with import(). */
export interface EditorSessions {
  /** Save each dirty file. Wait a maximum of timeoutMs. Give the paths that still have unsaved changes. */
  flushAll(timeoutMs: number): Promise<{ unsaved: string[] }>;
  /**
   * Read the hash of these open files again and apply Section 7.4. Part B calls it after
   * restore_snapshot ('all'), keep_recovered_edits, restore_from_trash and delete_to_trash.
   */
  recheck(paths: readonly string[] | 'all'): Promise<void>;
  /** Stop all work of the session. Part B calls it after flushAll and before closeProject. */
  dispose(sessionId: string): void;
  /** The word count of each Markdown file (label index), for the navigator and for M8. */
  wordsByPath(): ReadonlyMap<string, ManuscriptWordCount>;
  /** The save state of each open file, for the navigator and the close dialog. */
  saveStateByPath(): ReadonlyMap<string, SaveState>;
  /** Called when wordsByPath or the save state of a file changes. */
  subscribe(listener: () => void): () => void;
  /** True if one or more files have unsaved changes. */
  hasUnsaved(): boolean;
}

export type { DesktopAdapter, EditorPlace, SpellingLanguage };
