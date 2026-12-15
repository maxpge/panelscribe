// The adapter type of the desktop user interface.

import type {
  MigrationStep,
  PlatformAdapter,
  SnapshotResult,
  Unsubscribe,
} from '@panelscribe/core';

/** The spelling languages of M3 (docs/M3-DESIGN.md Section 10.8). */
export type SpellingLanguage = 'en-US' | 'en-GB';

/** The spelling languages in the order of the menu. */
export const SPELLING_LANGUAGES: readonly SpellingLanguage[] = ['en-US', 'en-GB'];

/** The last place of the cursor in a file (FORMAT.md, Section 13.6). */
export interface EditorPlace {
  /** The index of the top-level block, from 0. */
  block: number;
  /** The text offset in the block. */
  offset: number;
  /** FNV-1a (32 bits) of the UTF-8 bytes of the first 200 UTF-16 code units of the block (FORMAT.md 13.6). */
  blockHash: string;
  /** ISO 8601 time in UTC. */
  at: string;
}

/** The content of editor-state.json (FORMAT.md, Section 13.6). */
export interface EditorStateFile {
  formatVersion: 1;
  spellingLanguage: SpellingLanguage | null;
  /** The key is the path relative to the project root. */
  files: Record<string, EditorPlace>;
}

/** An event of the application window (docs/M3-DESIGN.md Section 7.7). */
export type AppEvent = { type: 'closeRequested' };

/** The kinds of takeSnapshotWithText() (docs/M3-DESIGN.md Section 15.1). */
export type TextSnapshotKind = 'before-save' | 'before-load';

/**
 * The platform adapter of the desktop user interface: the core adapter and the M3 commands
 * (docs/M3-DESIGN.md Section 17.2, docs/IPC.md Section "Editor commands").
 * Both adapters have listProjectDir() and subscribeProjectEvents() (docs/IPC.md).
 */
export interface DesktopAdapter extends PlatformAdapter {
  /**
   * The migration steps that the application uses instead of MIGRATIONS from @panelscribe/core.
   * Only the mock adapter has this field, for its scenario "needs-migration". M1 has no real migration step.
   */
  readonly migrationSteps?: readonly MigrationStep[];
  /** A snapshot of the given kind in which relativePath has the given text. The disk does not change. */
  takeSnapshotWithText(
    sessionId: string,
    relativePath: string,
    text: string,
    kind: TextSnapshotKind,
  ): Promise<SnapshotResult>;
  /** Give the indexes of the unknown words. A maximum of 10,000 words. */
  checkSpelling(language: SpellingLanguage, words: readonly string[]): Promise<number[]>;
  /** Give 6 suggestions or fewer. */
  suggestSpelling(language: SpellingLanguage, word: string): Promise<string[]>;
  /** Read editor-state.json of the project. A missing or invalid file gives the empty state. */
  readEditorState(sessionId: string): Promise<EditorStateFile>;
  /** Write editor-state.json of the project. */
  writeEditorState(sessionId: string, state: EditorStateFile): Promise<void>;
  /** Open an http, https or mailto URL with the system. */
  openExternalLink(url: string): Promise<void>;
  /** Receive the events of the application window. */
  subscribeAppEvents(onEvent: (event: AppEvent) => void): Promise<Unsubscribe>;
  /** Answer a "closeRequested" event. close: false keeps the window open (docs/M3-DESIGN.md Section 7.7). */
  confirmClose(close: boolean): Promise<void>;
}

/** The empty editor state (FORMAT.md, Section 13.6). */
export function emptyEditorState(): EditorStateFile {
  return { formatVersion: 1, spellingLanguage: null, files: {} };
}
