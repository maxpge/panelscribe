// The platform adapter isolates the UI from Tauri.
// The desktop build uses the Tauri adapter. Tests and the browser build use the mock adapter.
// Keep this file in agreement with docs/IPC.md. docs/M1-DESIGN.md gives the behaviour.

/** The operating system family. "browser" means the browser build with the mock adapter. */
export type PlatformKind = 'macos' | 'windows' | 'linux' | 'browser';

/** The status of one bundled sidecar program. */
export interface SidecarStatus {
  /** The program name: "pandoc" or "typst". */
  name: 'pandoc' | 'typst';
  /** The pinned version, for example "3.14". */
  pinnedVersion: string;
  /** The version that the program reports, or null if the program is not available. */
  foundVersion: string | null;
}

/** Data about the running application. */
export interface AppInfo {
  name: string;
  version: string;
  platform: PlatformKind;
  sidecars: SidecarStatus[];
}

/** An error that crosses the IPC border. The message key is in the ui-text catalog. */
export interface AdapterError {
  /** A stable error code, for example "path.outside_project". */
  code: string;
  /** A key in the ui-text catalog. */
  messageKey: string;
  /** Values for the placeholders in the message. */
  params?: Record<string, string | number>;
}

// ---------------------------------------------------------------------------
// M1: project session, files, trash, history, recovery and watcher events.
// ---------------------------------------------------------------------------

/** The SHA-256 hash of the bytes of a file: 64 lowercase hexadecimal digits. */
export type ContentHash = string;

/** A sync program that keeps a folder in sync with other computers. */
export type CloudProvider =
  | 'dropbox'
  | 'onedrive'
  | 'google_drive'
  | 'icloud_drive'
  | 'box'
  | 'nextcloud'
  | 'syncthing'
  | 'other';

/** The project folder is in a folder that a sync program keeps in sync. */
export interface CloudFolderInfo {
  provider: CloudProvider;
  /** The absolute path of the folder that the sync program keeps in sync. */
  syncRoot: string;
}

/** The location of the history store. "app_data" is the application data folder on this computer. */
export type HistoryLocation = 'project' | 'app_data';

/** Data about the history store of an open project. */
export interface HistoryInfo {
  location: HistoryLocation;
  /**
   * False only if the project is in a cloud folder and the user did not answer the offer yet.
   * Until the user answers, the history store is in the application data folder.
   */
  locationDecided: boolean;
  /** The absolute path of the history store folder. */
  path: string;
  /**
   * The absolute path of a damaged history store that the backend moved away at open, or null.
   * The backend started a new history store.
   */
  damagedStoreMovedTo: string | null;
}

/** Write access to the project. */
export type ProjectAccess = 'read_write' | 'read_only';

/** The reason for read-only access. */
export type ReadOnlyReason =
  /** panelscribe.yaml has a newer format_version than FORMAT_VERSION (model/types.ts). */
  | 'format_too_new'
  /** panelscribe.yaml has an older format_version. A migration must run first. */
  | 'format_needs_migration'
  /** panelscribe.yaml has a YAML error, no valid project_id or no valid format_version. */
  | 'project_file_invalid'
  /** A different process on this computer has the project open. */
  | 'locked_by_other_process';

/** The data of an open project session. */
export interface SessionInfo {
  /** An opaque ID. Each open project has a new ID. Use it in all session commands. */
  sessionId: string;
  /** The canonical absolute path of the project folder. */
  root: string;
  /** The project_id from panelscribe.yaml, or null if it is not a lowercase UUID. */
  projectId: string | null;
  /** The format_version from panelscribe.yaml, or null if it is not an integer. */
  formatVersion: number | null;
  /** The format version that this version of the application writes. It is FORMAT_VERSION (model/types.ts). */
  supportedFormatVersion: number;
  access: ProjectAccess;
  /** Null if access is "read_write". */
  readOnlyReason: ReadOnlyReason | null;
  /** The cloud folder that contains the project, or null. */
  cloud: CloudFolderInfo | null;
  /** Null if the session has no history store (reasons "project_file_invalid" and "locked_by_other_process"). */
  history: HistoryInfo | null;
  /** False on a file system that ignores the case of letters (the macOS and Windows defaults). */
  caseSensitive: boolean;
  /** The number of recovered edits and the interrupted change. Use getRecoveryState() for the details. */
  recoveredEditCount: number;
  interruptedChange: InterruptedChange | null;
  /** The conflict copies of sync programs in the project folder. */
  conflictCopies: ConflictCopy[];
  /**
   * The absolute path of a different project folder on this computer with the same project_id, or null.
   * The two folders then share the application data of the project. assignNewProjectId() gives this folder a new ID.
   */
  projectIdSharedWith: string | null;
}

/** A project that the user opened before. The backend keeps a maximum of 10 entries. */
export interface RecentProject {
  /** The canonical absolute path of the project folder. */
  root: string;
  projectId: string | null;
  /** The title from panelscribe.yaml at the last open, or null. */
  title: string | null;
  /** ISO 8601 UTC time with milliseconds, for example "2026-12-14T09:30:00.123Z". */
  lastOpenedAt: string;
  /** False if the folder does not exist now. */
  exists: boolean;
}

/** A UTF-8 text file and the hash of its bytes. */
export interface TextFile {
  text: string;
  contentHash: ContentHash;
}

/** The condition for a write. The backend checks it immediately before the write. */
export type WriteCondition =
  /** The file must not exist. */
  | { kind: 'absent' }
  /** The file must exist and have this hash. */
  | { kind: 'hash'; hash: ContentHash }
  /** No check. */
  | { kind: 'any' };

/** The result of a write. */
export interface WriteResult {
  /** The hash of the new file. */
  contentHash: ContentHash;
}

/** One item in the trash. */
export interface TrashEntry {
  /** The name of the trash entry folder, for example "20261214-093000-123-a1b2c3d4". */
  entryId: string;
  /** The relative path of the deleted file or folder in the project, with "/" separators. */
  originalPath: string;
  kind: 'file' | 'folder';
  /** ISO 8601 UTC time with milliseconds. */
  deletedAt: string;
  /** "delete": the user deleted the item. "restore": a snapshot restore moved the file. */
  reason: 'delete' | 'restore';
  /** The number of files in the item. */
  fileCount: number;
  /** The total size of the files in bytes. */
  size: number;
}

/** The result of a restore from the trash. */
export interface TrashRestoreResult {
  /** The relative path of the restored item. It is the original path. */
  restoredPath: string;
}

/** The kind of a snapshot. The commit message of the snapshot stores it. */
export type SnapshotKind =
  | 'auto'
  | 'milestone'
  | 'before-export'
  | 'before-import'
  | 'before-migration'
  | 'before-bulk-rewrite'
  | 'before-restore'
  /** M3: the text on the disk before the editor writes a different text (docs/M3-DESIGN.md Section 7.5, 7.6). */
  | 'before-save'
  /** M3: the text of the user before the editor loads a new version from the disk (docs/M3-DESIGN.md Section 7.5). */
  | 'before-load';

/** The kinds that takeSnapshot() accepts. The other kinds come from saveMilestone(), beginBulkChange() and the backend. */
export type ManualSnapshotKind = 'auto' | 'before-export';

/** One snapshot in the history store. */
export interface SnapshotInfo {
  /** For example "20261214-093000-123-a1b2c3d4" (UTC time, then 8 random hexadecimal digits). */
  snapshotId: string;
  kind: SnapshotKind;
  /** The milestone name. Null for all other kinds. */
  name: string | null;
  /** ISO 8601 UTC time with milliseconds. */
  createdAt: string;
  /** The number of project files in the snapshot. */
  fileCount: number;
  /** The number of linked files from outside the project folder that the snapshot contains. */
  linkedFileCount: number;
}

/** A file that is larger than the large-file limit (50 MiB). */
export interface LargeFile {
  path: string;
  size: number;
  /** True if the snapshot contains the file. False if the snapshot keeps only its hash. */
  stored: boolean;
}

/** The kind of a link in figure.yaml or table.yaml. */
export type LinkField = 'file' | 'source_data' | 'source.script';

/** A linked file outside the project folder that a snapshot does not contain. */
export interface LinkedFileNotStored {
  /** The relative path of the YAML file that contains the link. */
  declaredIn: string;
  field: LinkField;
  /** The link as the YAML file gives it. */
  link: string;
  /**
   * "outside_sync_root": the history store is in the project folder of a project in a cloud folder. The linked file
   * is outside the project folder. The sync program would send the file to the other people of the shared folder.
   * The name of the value stays for compatibility.
   */
  reason:
    'missing' | 'not_a_file' | 'not_permitted' | 'too_large' | 'read_failed' | 'outside_sync_root';
}

/**
 * A file in the project folder that a snapshot does not contain. The manifest gives the same list in "skipped".
 * "not_downloaded": a sync program keeps the file only in the cloud. A read would start a download.
 * "read_failed": the backend cannot read the file, or a different program changed it during the read.
 */
export interface SkippedFile {
  path: string;
  reason: 'symbolic_link' | 'special_file' | 'name_not_unicode' | 'read_failed' | 'not_downloaded';
}

/** The result of takeSnapshot() and saveMilestone(). */
export interface SnapshotResult {
  snapshot: SnapshotInfo;
  /**
   * False if the project did not change after the newest snapshot. Then "snapshot" is the newest snapshot.
   * saveMilestone() always makes a new snapshot.
   */
  created: boolean;
  largeFiles: LargeFile[];
  linkedFilesNotStored: LinkedFileNotStored[];
  /** The files in the project folder that the snapshot does not contain. Empty if "created" is false. */
  skippedFiles: SkippedFile[];
}

/** A linked file that a snapshot restore wrote into the restore folder. */
export interface RestoredLinkedFile {
  declaredIn: string;
  field: LinkField;
  link: string;
  /**
   * The relative path of the old file in the project, below ".panelscribe/restored/". Null for a
   * project in a sync folder. Then the backend writes the old file to the application data folder,
   * outside the project folder (FORMAT.md, Section 12.5).
   */
  restoredPath: string | null;
  /** The absolute path of the old file. The UI shows it to the user. */
  absolutePath: string;
}

/** A file that a snapshot restore did not write. */
export interface FileNotRestored {
  path: string;
  /**
   * "hash_only": the snapshot keeps only the hash of the file.
   * "case_collision": the file system cannot keep two names that differ only in the case of letters.
   * "name_not_permitted": this operating system does not accept the name.
   */
  reason: 'hash_only' | 'case_collision' | 'name_not_permitted';
}

/** The result of restoreSnapshot(). */
export interface RestoreResult {
  restoredSnapshotId: string;
  /** The snapshot of the state before the restore. */
  beforeRestoreSnapshotId: string;
  /** The number of files that the restore wrote. */
  writtenFileCount: number;
  /** The files that the restore moved to the trash, because the snapshot does not contain them. */
  movedToTrash: string[];
  linkedFiles: RestoredLinkedFile[];
  notRestored: FileNotRestored[];
}

/** The size of the history store. */
export interface HistorySize {
  /** The total size of all files in the history store folder. */
  bytes: number;
  /** The number of git objects. */
  objectCount: number;
  /** The number of snapshots that are not milestones. */
  snapshotCount: number;
  milestoneCount: number;
  location: HistoryLocation;
  path: string;
}

/** An edit from the recovery log that the application did not save before it stopped. */
export interface RecoveredEdit {
  /** The ID of the newest edit record for this file. */
  editId: string;
  /** The relative path of the file. */
  path: string;
  /** ISO 8601 UTC time of the edit record. */
  recordedAt: string;
  /** The hash of the file when the edit started, or null for a new file. */
  baseHash: ContentHash | null;
  /** The hash of the file on the disk now, or null if the file does not exist. */
  diskHash: ContentHash | null;
  /** The size of the recovered text in bytes (UTF-8). */
  size: number;
  /** The first 300 characters of the recovered text. */
  preview: string;
}

/** The kind of a change of many files. */
export type BulkChangeKind = 'migration' | 'bulk-rewrite' | 'import';

/** A change of many files that did not end, because the application stopped. */
export interface InterruptedChange {
  kind: BulkChangeKind | 'restore';
  /** ISO 8601 UTC time. */
  startedAt: string;
  /** The snapshot from before the change. Restore it to undo the change. */
  snapshotId: string | null;
}

/** The recovery data of an open project. */
export interface RecoveryState {
  edits: RecoveredEdit[];
  interruptedChange: InterruptedChange | null;
}

/** The result of keepRecoveredEdits(). */
export interface KeepRecoveredResult {
  /** The relative paths of the files that the backend wrote. */
  written: string[];
  /** The snapshot of the state before the backend wrote the files, or null if the backend wrote no file. */
  beforeSnapshotId: string | null;
}

/** The result of beginBulkChange(). */
export interface BulkChange {
  kind: BulkChangeKind;
  /** The snapshot from before the change. */
  snapshot: SnapshotInfo;
}

/** The file-name pattern that identifies a conflict copy. docs/M1-DESIGN.md gives the patterns. */
export type ConflictPattern =
  | 'dropbox_conflicted_copy'
  | 'dropbox_case_conflict'
  | 'dropbox_unicode_conflict'
  | 'nextcloud_conflicted_copy'
  | 'owncloud_conflict'
  | 'syncthing_conflict'
  | 'onedrive_computer_name'
  | 'google_drive_conflict'
  | 'google_drive_numbered'
  | 'icloud_numbered';

/** A conflict copy that a sync program made in the project folder. */
export interface ConflictCopy {
  /** The relative path of the conflict copy. */
  path: string;
  /** The relative path of the original file, or null if the original file does not exist. */
  originalPath: string | null;
  pattern: ConflictPattern;
  provider: CloudProvider;
}

/** One change of a file or folder in the project folder. */
export interface FileChange {
  /** The relative path with "/" separators. */
  path: string;
  change: 'created' | 'modified' | 'removed';
  kind: 'file' | 'folder';
  /** The hash of the file now. Null for a folder, a removed file or a file larger than 64 MiB. */
  contentHash: ContentHash | null;
}

/** An event from the backend about an open project. */
export type ProjectEvent =
  /** A different program changed files. The backend does not send changes from its own writes. */
  | { type: 'filesChanged'; sessionId: string; changes: FileChange[] }
  /** The watcher lost events, for example after a buffer overflow. Load all project data again. */
  | { type: 'rescan'; sessionId: string }
  /** The full list of conflict copies changed. */
  | { type: 'conflictCopies'; sessionId: string; copies: ConflictCopy[] }
  /** The history changed: a snapshot, a retention run or a new location. */
  | {
      type: 'historyChanged';
      sessionId: string;
      reason: 'snapshot' | 'retention' | 'location';
    }
  /** The watcher stopped. Changes from other programs do not show until the project opens again. */
  | { type: 'watcherFailed'; sessionId: string; error: AdapterError };

/** Stop a subscription. */
export type Unsubscribe = () => Promise<void>;

export interface PlatformAdapter {
  readonly kind: 'tauri' | 'mock';
  /** Get data about the application and the sidecars. */
  getAppInfo(): Promise<AppInfo>;
  /**
   * Show a folder dialog. Return the absolute path, or null if the user cancels.
   * If the dialog fails, the promise rejects with an AdapterError with the code "io.failed"
   * and the message key "error.dialog_failed" or "error.path_not_unicode". See docs/IPC.md.
   */
  selectProjectFolder(): Promise<string | null>;
  /**
   * Read one UTF-8 text file in a project.
   * The path is relative to the project root. The backend refuses paths outside the root.
   * The Tauri backend reads only in a root that the user selected with selectProjectFolder in this session,
   * or in a root from the list of recent projects.
   * It reads only regular files of 64 MiB or less. docs/IPC.md gives the error codes and message keys.
   */
  readProjectFile(projectRoot: string, relativePath: string): Promise<string>;
  /**
   * List the names of the files and folders in a project folder. Use "" for the project root.
   * Return null if the path does not exist or is not a folder. The names are in UTF-16 code unit order.
   * The same root rule as readProjectFile applies. M1 adds this command to the Tauri backend (list_project_dir).
   * The method is optional only so that an adapter can exist without it. Both M1 adapters have it.
   */
  listProjectDir?(projectRoot: string, relativePath: string): Promise<string[] | null>;

  /** Open a project session. The root must be a selected root or a recent project. */
  openProject(projectRoot: string): Promise<SessionInfo>;
  /** Close a project session. Make a final automatic snapshot if the project changed. */
  closeProject(sessionId: string): Promise<void>;
  /** Get the recent projects, newest first. */
  listRecentProjects(): Promise<RecentProject[]>;
  /** Remove a project from the list of recent projects. The folder does not change. */
  forgetRecentProject(projectRoot: string): Promise<void>;
  /**
   * Give the project a new random project_id in panelscribe.yaml. The backend changes only the value on the line
   * "project_id:". Then it closes the session and opens the project again. The result is the new session.
   * Use this when SessionInfo.projectIdSharedWith is not null: a copy of a project folder has the same project_id.
   * The backend refuses the command with "project.id_not_editable" if projectIdSharedWith is null or if the
   * session is read-only. The backend moves the pending edits of the recovery log to the new ID.
   */
  assignNewProjectId(sessionId: string): Promise<SessionInfo>;

  /** Read a UTF-8 text file and its hash. */
  readProjectText(sessionId: string, relativePath: string): Promise<TextFile>;
  /** Write a UTF-8 text file atomically. The parent folder must exist. */
  writeProjectFile(
    sessionId: string,
    relativePath: string,
    text: string,
    condition: WriteCondition,
  ): Promise<WriteResult>;
  /** Add an edit to the recovery log. The editor calls this before it saves the file. */
  recordEdit(
    sessionId: string,
    relativePath: string,
    text: string,
    baseHash: ContentHash | null,
  ): Promise<void>;
  /** Make a folder. Each new part of the path must be a valid ID. */
  createProjectFolder(sessionId: string, relativePath: string): Promise<void>;

  /** Move a file or a folder to the trash in .panelscribe/trash/. */
  deleteToTrash(sessionId: string, relativePath: string): Promise<TrashEntry>;
  /** List the trash, newest first. */
  listTrash(sessionId: string): Promise<TrashEntry[]>;
  /** Move an item from the trash back to its original path. The original path must be free. */
  restoreFromTrash(sessionId: string, entryId: string): Promise<TrashRestoreResult>;

  /** Make a snapshot. */
  takeSnapshot(sessionId: string, kind: ManualSnapshotKind): Promise<SnapshotResult>;
  /** Make a milestone: a named snapshot that retention never removes. */
  saveMilestone(sessionId: string, name: string): Promise<SnapshotResult>;
  /** List all snapshots and milestones, newest first. */
  listSnapshots(sessionId: string): Promise<SnapshotInfo[]>;
  /** Restore a snapshot. The backend makes a "before-restore" snapshot first. */
  restoreSnapshot(sessionId: string, snapshotId: string): Promise<RestoreResult>;
  /** Get the size of the history store. */
  getHistorySize(sessionId: string): Promise<HistorySize>;
  /** Set the location of the history store. The backend moves an existing store. This is the answer to the cloud offer. */
  setHistoryLocation(sessionId: string, location: HistoryLocation): Promise<HistoryInfo>;

  /** Get the recovered edits and the interrupted change. */
  getRecoveryState(sessionId: string): Promise<RecoveryState>;
  /** Write the recovered edits into their files. */
  keepRecoveredEdits(sessionId: string, editIds: string[]): Promise<KeepRecoveredResult>;
  /** Remove the recovered edits from the recovery log. The files do not change. */
  discardRecoveredEdits(sessionId: string, editIds: string[]): Promise<void>;
  /** Remove the record of the interrupted change. The files do not change. */
  dismissInterruptedChange(sessionId: string): Promise<void>;

  /** Start a change of many files. The backend makes a snapshot first. */
  beginBulkChange(sessionId: string, kind: BulkChangeKind): Promise<BulkChange>;
  /** End the change of many files. Return the new session data. */
  endBulkChange(sessionId: string): Promise<SessionInfo>;

  /**
   * Receive the events of a project session. Return a function that stops the subscription.
   * Optional: an adapter without events cannot show external changes.
   */
  subscribeProjectEvents?(
    sessionId: string,
    onEvent: (event: ProjectEvent) => void,
  ): Promise<Unsubscribe>;
}

/** Return true if the value has the shape of an AdapterError. */
export function isAdapterError(value: unknown): value is AdapterError {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.code === 'string' && typeof record.messageKey === 'string';
}
