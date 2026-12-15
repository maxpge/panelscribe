// The Tauri adapter. It calls the Rust commands of docs/IPC.md.
// The Rust side rejects a call with an AdapterError object. The adapter passes the error on with no change.
// All arguments use camelCase. Tauri changes them to the snake_case parameters of the Rust commands.

import type {
  AppInfo,
  BulkChange,
  HistoryInfo,
  HistorySize,
  KeepRecoveredResult,
  ProjectEvent,
  RecentProject,
  RecoveryState,
  RestoreResult,
  SessionInfo,
  SnapshotInfo,
  SnapshotResult,
  TextFile,
  TrashEntry,
  TrashRestoreResult,
  WriteResult,
} from '@panelscribe/core';
import { Channel, invoke } from '@tauri-apps/api/core';
import type { AppEvent, DesktopAdapter, EditorStateFile } from './types';

/** The names of the Tauri commands. Keep them in agreement with docs/IPC.md. */
export const TAURI_COMMANDS = {
  getAppInfo: 'get_app_info',
  selectProjectFolder: 'select_project_folder',
  readProjectFile: 'read_project_file',
  listProjectDir: 'list_project_dir',
  openProject: 'open_project',
  closeProject: 'close_project',
  listRecentProjects: 'list_recent_projects',
  forgetRecentProject: 'forget_recent_project',
  assignNewProjectId: 'assign_new_project_id',
  readProjectText: 'read_project_text',
  writeProjectFile: 'write_project_file',
  recordEdit: 'record_edit',
  createProjectFolder: 'create_project_folder',
  deleteToTrash: 'delete_to_trash',
  listTrash: 'list_trash',
  restoreFromTrash: 'restore_from_trash',
  takeSnapshot: 'take_snapshot',
  saveMilestone: 'save_milestone',
  listSnapshots: 'list_snapshots',
  restoreSnapshot: 'restore_snapshot',
  getHistorySize: 'get_history_size',
  setHistoryLocation: 'set_history_location',
  getRecoveryState: 'get_recovery_state',
  keepRecoveredEdits: 'keep_recovered_edits',
  discardRecoveredEdits: 'discard_recovered_edits',
  dismissInterruptedChange: 'dismiss_interrupted_change',
  beginBulkChange: 'begin_bulk_change',
  endBulkChange: 'end_bulk_change',
  subscribeProjectEvents: 'subscribe_project_events',
  unsubscribeProjectEvents: 'unsubscribe_project_events',
  // M3 (docs/IPC.md, Section "Editor commands").
  takeSnapshotWithText: 'take_snapshot_with_text',
  checkSpelling: 'check_spelling',
  suggestSpelling: 'suggest_spelling',
  readEditorState: 'read_editor_state',
  writeEditorState: 'write_editor_state',
  openExternalLink: 'open_external_link',
  subscribeAppEvents: 'subscribe_app_events',
  unsubscribeAppEvents: 'unsubscribe_app_events',
  confirmClose: 'confirm_close',
} as const;

const C = TAURI_COMMANDS;

/** Call a command that gives null. The promise gives undefined. */
async function invokeVoid(command: string, args: Record<string, unknown>): Promise<void> {
  await invoke<null>(command, args);
}

/** Make the adapter for the Tauri WebView. */
export function createTauriAdapter(): DesktopAdapter {
  return {
    kind: 'tauri',
    getAppInfo: () => invoke<AppInfo>(C.getAppInfo),
    selectProjectFolder: () => invoke<string | null>(C.selectProjectFolder),
    readProjectFile: (projectRoot, relativePath) =>
      invoke<string>(C.readProjectFile, { projectRoot, relativePath }),
    listProjectDir: (projectRoot, relativePath) =>
      invoke<string[] | null>(C.listProjectDir, { projectRoot, relativePath }),

    openProject: (projectRoot) => invoke<SessionInfo>(C.openProject, { projectRoot }),
    closeProject: (sessionId) => invokeVoid(C.closeProject, { sessionId }),
    listRecentProjects: () => invoke<RecentProject[]>(C.listRecentProjects),
    forgetRecentProject: (projectRoot) => invokeVoid(C.forgetRecentProject, { projectRoot }),
    assignNewProjectId: (sessionId) => invoke<SessionInfo>(C.assignNewProjectId, { sessionId }),

    readProjectText: (sessionId, relativePath) =>
      invoke<TextFile>(C.readProjectText, { sessionId, relativePath }),
    writeProjectFile: (sessionId, relativePath, text, condition) =>
      invoke<WriteResult>(C.writeProjectFile, { sessionId, relativePath, text, condition }),
    recordEdit: (sessionId, relativePath, text, baseHash) =>
      invokeVoid(C.recordEdit, { sessionId, relativePath, text, baseHash }),
    createProjectFolder: (sessionId, relativePath) =>
      invokeVoid(C.createProjectFolder, { sessionId, relativePath }),

    deleteToTrash: (sessionId, relativePath) =>
      invoke<TrashEntry>(C.deleteToTrash, { sessionId, relativePath }),
    listTrash: (sessionId) => invoke<TrashEntry[]>(C.listTrash, { sessionId }),
    restoreFromTrash: (sessionId, entryId) =>
      invoke<TrashRestoreResult>(C.restoreFromTrash, { sessionId, entryId }),

    takeSnapshot: (sessionId, kind) => invoke<SnapshotResult>(C.takeSnapshot, { sessionId, kind }),
    saveMilestone: (sessionId, name) =>
      invoke<SnapshotResult>(C.saveMilestone, { sessionId, name }),
    listSnapshots: (sessionId) => invoke<SnapshotInfo[]>(C.listSnapshots, { sessionId }),
    restoreSnapshot: (sessionId, snapshotId) =>
      invoke<RestoreResult>(C.restoreSnapshot, { sessionId, snapshotId }),
    getHistorySize: (sessionId) => invoke<HistorySize>(C.getHistorySize, { sessionId }),
    setHistoryLocation: (sessionId, location) =>
      invoke<HistoryInfo>(C.setHistoryLocation, { sessionId, location }),

    getRecoveryState: (sessionId) => invoke<RecoveryState>(C.getRecoveryState, { sessionId }),
    keepRecoveredEdits: (sessionId, editIds) =>
      invoke<KeepRecoveredResult>(C.keepRecoveredEdits, { sessionId, editIds }),
    discardRecoveredEdits: (sessionId, editIds) =>
      invokeVoid(C.discardRecoveredEdits, { sessionId, editIds }),
    dismissInterruptedChange: (sessionId) => invokeVoid(C.dismissInterruptedChange, { sessionId }),

    beginBulkChange: (sessionId, kind) =>
      invoke<BulkChange>(C.beginBulkChange, { sessionId, kind }),
    endBulkChange: (sessionId) => invoke<SessionInfo>(C.endBulkChange, { sessionId }),

    /**
     * The backend sends the events through a Tauri channel, not through a global event.
     * Thus the frontend needs no core:event permission (docs/IPC.md, Section 8).
     */
    async subscribeProjectEvents(sessionId, onEvent) {
      // Give the handler to the constructor. A channel does not replay a message that came before the handler.
      const channel = new Channel<ProjectEvent>(onEvent);
      const { subscriptionId } = await invoke<{ subscriptionId: string }>(
        C.subscribeProjectEvents,
        { sessionId, onEvent: channel },
      );
      return () => invokeVoid(C.unsubscribeProjectEvents, { sessionId, subscriptionId });
    },

    takeSnapshotWithText: (sessionId, relativePath, text, kind) =>
      invoke<SnapshotResult>(C.takeSnapshotWithText, { sessionId, relativePath, text, kind }),
    async checkSpelling(language, words) {
      const { unknown } = await invoke<{ unknown: number[] }>(C.checkSpelling, {
        language,
        words,
      });
      return unknown;
    },
    async suggestSpelling(language, word) {
      const { suggestions } = await invoke<{ suggestions: string[] }>(C.suggestSpelling, {
        language,
        word,
      });
      return suggestions;
    },
    readEditorState: (sessionId) => invoke<EditorStateFile>(C.readEditorState, { sessionId }),
    writeEditorState: (sessionId, state) => invokeVoid(C.writeEditorState, { sessionId, state }),
    openExternalLink: (url) => invokeVoid(C.openExternalLink, { url }),
    /** The window events also come through a channel (docs/IPC.md, Section "Editor commands"). */
    async subscribeAppEvents(onEvent) {
      const channel = new Channel<AppEvent>(onEvent);
      const { subscriptionId } = await invoke<{ subscriptionId: string }>(C.subscribeAppEvents, {
        onEvent: channel,
      });
      return () => invokeVoid(C.unsubscribeAppEvents, { subscriptionId });
    },
    confirmClose: (close) => invokeVoid(C.confirmClose, { close }),
  };
}
