//! The types of the IPC contract of milestone M1.
//!
//! Each type has the JSON form of the TypeScript type with the same name in
//! `packages/core/src/platform/adapter.ts`. `docs/IPC.md` gives the JSON examples.
//! The test `tests/ipc_contract.rs` reads each JSON example of `docs/IPC.md` into these types.

use serde::{Deserialize, Serialize};

use crate::errors::AdapterError;
use crate::hash::ContentHash;

/// A sync program that keeps a folder in sync with other computers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CloudProvider {
    /// Dropbox.
    Dropbox,
    /// Microsoft OneDrive.
    Onedrive,
    /// Google Drive.
    GoogleDrive,
    /// Apple iCloud Drive.
    IcloudDrive,
    /// Box.
    Box,
    /// Nextcloud or ownCloud.
    Nextcloud,
    /// Syncthing.
    Syncthing,
    /// A different sync program.
    Other,
}

/// The project folder is in a folder that a sync program keeps in sync.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudFolderInfo {
    /// The sync program.
    pub provider: CloudProvider,
    /// The absolute path of the folder that the sync program keeps in sync.
    pub sync_root: String,
}

/// The location of the history store.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HistoryLocation {
    /// `.panelscribe/history/` in the project folder.
    Project,
    /// `<appdata>/projects/<project_id>/history/`.
    AppData,
}

/// Data about the history store of an open project.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryInfo {
    /// The location.
    pub location: HistoryLocation,
    /// False only if the project is in a cloud folder and the user did not answer the offer yet.
    pub location_decided: bool,
    /// The absolute path of the store folder.
    pub path: String,
    /// The absolute path of a damaged store that the backend moved away at open, or `None`.
    pub damaged_store_moved_to: Option<String>,
}

/// Write access to the project.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectAccess {
    /// The session can write.
    ReadWrite,
    /// The session cannot write.
    ReadOnly,
}

/// The reason for read-only access.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadOnlyReason {
    /// `panelscribe.yaml` has a newer format version.
    FormatTooNew,
    /// `panelscribe.yaml` has an older format version.
    FormatNeedsMigration,
    /// `panelscribe.yaml` is not valid.
    ProjectFileInvalid,
    /// A different process has the project open.
    LockedByOtherProcess,
}

/// The data of an open project session.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    /// An opaque ID.
    pub session_id: String,
    /// The canonical absolute path of the project folder.
    pub root: String,
    /// The `project_id`, or `None` if it is not a lowercase UUID.
    pub project_id: Option<String>,
    /// The `format_version`, or `None` if it is not an integer.
    pub format_version: Option<i64>,
    /// The format version that this version of the application writes.
    pub supported_format_version: u32,
    /// Write access.
    pub access: ProjectAccess,
    /// `None` if `access` is `read_write`.
    pub read_only_reason: Option<ReadOnlyReason>,
    /// The cloud folder that contains the project, or `None`.
    pub cloud: Option<CloudFolderInfo>,
    /// `None` if the session has no history store.
    pub history: Option<HistoryInfo>,
    /// False on a file system that ignores the case of letters.
    pub case_sensitive: bool,
    /// The number of recovered edits.
    pub recovered_edit_count: u32,
    /// The interrupted change, or `None`.
    pub interrupted_change: Option<InterruptedChange>,
    /// The conflict copies of sync programs in the project folder.
    pub conflict_copies: Vec<ConflictCopy>,
    /// A different project folder with the same `project_id`, or `None`.
    pub project_id_shared_with: Option<String>,
}

/// A project that the user opened before.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    /// The canonical absolute path of the project folder.
    pub root: String,
    /// The project ID, or `None`.
    pub project_id: Option<String>,
    /// The title at the last open, or `None`.
    pub title: Option<String>,
    /// ISO 8601 UTC time.
    pub last_opened_at: String,
    /// False if the folder does not exist now.
    pub exists: bool,
}

/// A UTF-8 text file and the hash of its bytes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    /// The text.
    pub text: String,
    /// The SHA-256 hash of the bytes.
    pub content_hash: ContentHash,
}

/// The condition for a write.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WriteCondition {
    /// The file must not exist.
    Absent,
    /// The file must exist and have this hash.
    Hash {
        /// The expected hash.
        hash: ContentHash,
    },
    /// No check.
    Any,
}

/// The result of a write.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    /// The hash of the new file.
    pub content_hash: ContentHash,
}

/// A file or a folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    /// A file.
    File,
    /// A folder.
    Folder,
}

/// The reason for a trash entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrashReason {
    /// The user deleted the item.
    Delete,
    /// A snapshot restore moved the item.
    Restore,
}

/// One item in the trash.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    /// The name of the entry folder.
    pub entry_id: String,
    /// The relative path of the item in the project.
    pub original_path: String,
    /// File or folder.
    pub kind: ItemKind,
    /// ISO 8601 UTC time.
    pub deleted_at: String,
    /// The reason.
    pub reason: TrashReason,
    /// The number of files in the item.
    pub file_count: u64,
    /// The total size of the files in bytes.
    pub size: u64,
}

/// The result of a restore from the trash.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashRestoreResult {
    /// The relative path of the restored item.
    pub restored_path: String,
}

/// The kind of a snapshot.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SnapshotKind {
    /// An automatic snapshot.
    Auto,
    /// A named milestone.
    Milestone,
    /// Before an export.
    BeforeExport,
    /// Before an import.
    BeforeImport,
    /// Before a format migration.
    BeforeMigration,
    /// Before a change of many files.
    BeforeBulkRewrite,
    /// Before a restore.
    BeforeRestore,
    /// Before the editor saves a file that is not canonical (`docs/M3-DESIGN.md`, Section 7.6).
    BeforeSave,
    /// Before the editor loads a new version of a file from the disk (`docs/M3-DESIGN.md`, Section 7.5).
    BeforeLoad,
}

impl SnapshotKind {
    /// All kinds.
    pub const ALL: [SnapshotKind; 9] = [
        SnapshotKind::Auto,
        SnapshotKind::Milestone,
        SnapshotKind::BeforeExport,
        SnapshotKind::BeforeImport,
        SnapshotKind::BeforeMigration,
        SnapshotKind::BeforeBulkRewrite,
        SnapshotKind::BeforeRestore,
        SnapshotKind::BeforeSave,
        SnapshotKind::BeforeLoad,
    ];

    /// The text of the kind, for example `before-restore`.
    pub fn as_str(self) -> &'static str {
        match self {
            SnapshotKind::Auto => "auto",
            SnapshotKind::Milestone => "milestone",
            SnapshotKind::BeforeExport => "before-export",
            SnapshotKind::BeforeImport => "before-import",
            SnapshotKind::BeforeMigration => "before-migration",
            SnapshotKind::BeforeBulkRewrite => "before-bulk-rewrite",
            SnapshotKind::BeforeRestore => "before-restore",
            SnapshotKind::BeforeSave => "before-save",
            SnapshotKind::BeforeLoad => "before-load",
        }
    }

    /// Read the text of a kind.
    pub fn parse(text: &str) -> Option<Self> {
        SnapshotKind::ALL
            .into_iter()
            .find(|kind| kind.as_str() == text)
    }

    /// True for the kinds that start with `before-`.
    pub fn is_before(self) -> bool {
        self.as_str().starts_with("before-")
    }
}

/// The kinds that `take_snapshot` accepts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ManualSnapshotKind {
    /// An automatic snapshot.
    Auto,
    /// Before an export.
    BeforeExport,
}

impl From<ManualSnapshotKind> for SnapshotKind {
    fn from(kind: ManualSnapshotKind) -> Self {
        match kind {
            ManualSnapshotKind::Auto => SnapshotKind::Auto,
            ManualSnapshotKind::BeforeExport => SnapshotKind::BeforeExport,
        }
    }
}

/// One snapshot in the history store.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    /// The snapshot ID.
    pub snapshot_id: String,
    /// The kind.
    pub kind: SnapshotKind,
    /// The milestone name, or `None`.
    pub name: Option<String>,
    /// ISO 8601 UTC time.
    pub created_at: String,
    /// The number of project files.
    pub file_count: u64,
    /// The number of stored linked files.
    pub linked_file_count: u64,
}

/// A file that is larger than the large-file limit (50 MiB).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFile {
    /// The relative path.
    pub path: String,
    /// The size in bytes.
    pub size: u64,
    /// False if the snapshot keeps only the hash.
    pub stored: bool,
}

/// The kind of a link in `figure.yaml` or `table.yaml`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum LinkField {
    /// The field `file`.
    #[serde(rename = "file")]
    File,
    /// An entry of the field `source_data`.
    #[serde(rename = "source_data")]
    SourceData,
    /// The field `source.script`.
    #[serde(rename = "source.script")]
    SourceScript,
}

/// The reason why a snapshot does not contain a linked file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkedReason {
    /// The target does not exist.
    Missing,
    /// The target is not a regular file.
    NotAFile,
    /// A security rule refuses the target.
    NotPermitted,
    /// The target is larger than 2 GiB.
    TooLarge,
    /// The read failed.
    ReadFailed,
    /// The target is outside the sync root of the cloud folder of the store.
    OutsideSyncRoot,
}

/// A linked file that a snapshot does not contain.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedFileNotStored {
    /// The relative path of the YAML file.
    pub declared_in: String,
    /// The field.
    pub field: LinkField,
    /// The link as the YAML file gives it.
    pub link: String,
    /// The reason.
    pub reason: LinkedReason,
}

/// The reason why a snapshot does not contain a project file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkipReason {
    /// A symbolic link or a junction.
    SymbolicLink,
    /// A FIFO, a socket or a device file.
    SpecialFile,
    /// The name is not valid Unicode.
    NameNotUnicode,
    /// The read failed, or a different program changed the file during the read.
    ReadFailed,
    /// A sync program keeps the file only in the cloud.
    NotDownloaded,
}

/// A file in the project folder that a snapshot does not contain.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedFile {
    /// The relative path.
    pub path: String,
    /// The reason.
    pub reason: SkipReason,
}

/// The result of `take_snapshot` and `save_milestone`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotResult {
    /// The snapshot.
    pub snapshot: SnapshotInfo,
    /// False if the project did not change after the newest snapshot.
    pub created: bool,
    /// Files larger than 50 MiB.
    pub large_files: Vec<LargeFile>,
    /// Linked files that the snapshot does not contain.
    pub linked_files_not_stored: Vec<LinkedFileNotStored>,
    /// Project files that the snapshot does not contain.
    pub skipped_files: Vec<SkippedFile>,
}

/// A linked file that a restore wrote into the restore folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredLinkedFile {
    /// The relative path of the YAML file.
    pub declared_in: String,
    /// The field.
    pub field: LinkField,
    /// The link.
    pub link: String,
    /// The relative path of the old file in the project, below `.panelscribe/restored/`. `None` for a
    /// project in a cloud folder. Then the old file is in the application data folder, outside the
    /// project folder (`absolute_path`).
    pub restored_path: Option<String>,
    /// The absolute path of the old file.
    pub absolute_path: String,
}

/// The reason why a restore did not write a file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotRestoredReason {
    /// The snapshot keeps only the hash.
    HashOnly,
    /// A different file has the same name with different case.
    CaseCollision,
    /// This operating system does not accept the name.
    NameNotPermitted,
}

/// A file that a restore did not write.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNotRestored {
    /// The relative path.
    pub path: String,
    /// The reason.
    pub reason: NotRestoredReason,
}

/// The result of `restore_snapshot`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    /// The restored snapshot.
    pub restored_snapshot_id: String,
    /// The snapshot of the state before the restore.
    pub before_restore_snapshot_id: String,
    /// The number of written files.
    pub written_file_count: u64,
    /// The files that the restore moved to the trash.
    pub moved_to_trash: Vec<String>,
    /// The linked files in the restore folder.
    pub linked_files: Vec<RestoredLinkedFile>,
    /// The files that the restore did not write.
    pub not_restored: Vec<FileNotRestored>,
}

/// The size of the history store.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySize {
    /// The total size of all files in the store folder.
    pub bytes: u64,
    /// The number of Git objects.
    pub object_count: u64,
    /// The number of snapshots that are not milestones.
    pub snapshot_count: u64,
    /// The number of milestones.
    pub milestone_count: u64,
    /// The location.
    pub location: HistoryLocation,
    /// The absolute path of the store.
    pub path: String,
}

/// An edit from the recovery log that the application did not save.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveredEdit {
    /// The ID of the newest edit record for this file.
    pub edit_id: String,
    /// The relative path.
    pub path: String,
    /// ISO 8601 UTC time of the edit record.
    pub recorded_at: String,
    /// The hash of the file when the edit started, or `None` for a new file.
    pub base_hash: Option<ContentHash>,
    /// The hash of the file on the disk now, or `None`.
    pub disk_hash: Option<ContentHash>,
    /// The size of the text in bytes.
    pub size: u64,
    /// The first 300 characters of the text.
    pub preview: String,
}

/// The kind of a change of many files.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BulkChangeKind {
    /// A format migration.
    Migration,
    /// A change of many files.
    BulkRewrite,
    /// An import.
    Import,
}

impl BulkChangeKind {
    /// The snapshot kind before the change.
    pub fn snapshot_kind(self) -> SnapshotKind {
        match self {
            BulkChangeKind::Migration => SnapshotKind::BeforeMigration,
            BulkChangeKind::BulkRewrite => SnapshotKind::BeforeBulkRewrite,
            BulkChangeKind::Import => SnapshotKind::BeforeImport,
        }
    }
}

/// The kind of an interrupted change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum InterruptedKind {
    /// A format migration.
    Migration,
    /// A change of many files.
    BulkRewrite,
    /// An import.
    Import,
    /// A snapshot restore.
    Restore,
}

impl From<BulkChangeKind> for InterruptedKind {
    fn from(kind: BulkChangeKind) -> Self {
        match kind {
            BulkChangeKind::Migration => InterruptedKind::Migration,
            BulkChangeKind::BulkRewrite => InterruptedKind::BulkRewrite,
            BulkChangeKind::Import => InterruptedKind::Import,
        }
    }
}

/// A change of many files that did not end.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InterruptedChange {
    /// The kind.
    pub kind: InterruptedKind,
    /// ISO 8601 UTC time.
    pub started_at: String,
    /// The snapshot from before the change.
    pub snapshot_id: Option<String>,
}

/// The recovery data of an open project.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryState {
    /// The recovered edits.
    pub edits: Vec<RecoveredEdit>,
    /// The interrupted change.
    pub interrupted_change: Option<InterruptedChange>,
}

/// The result of `keep_recovered_edits`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeepRecoveredResult {
    /// The relative paths of the written files.
    pub written: Vec<String>,
    /// The snapshot before the writes, or `None`.
    pub before_snapshot_id: Option<String>,
}

/// The result of `begin_bulk_change`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkChange {
    /// The kind.
    pub kind: BulkChangeKind,
    /// The snapshot from before the change.
    pub snapshot: SnapshotInfo,
}

/// The file-name pattern of a conflict copy.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictPattern {
    /// `name (<text>conflicted copy<text>).ext`
    DropboxConflictedCopy,
    /// `name (Case Conflict).ext`
    DropboxCaseConflict,
    /// `name (Unicode Encoding Conflict).ext`
    DropboxUnicodeConflict,
    /// `name (conflicted copy YYYY-MM-DD HHMMSS).ext`
    NextcloudConflictedCopy,
    /// `name_conflict-YYYYMMDD-HHMMSS.ext`
    OwncloudConflict,
    /// `name.sync-conflict-YYYYMMDD-HHMMSS-<ID>.ext`
    SyncthingConflict,
    /// `name-<COMPUTER>.ext`
    OnedriveComputerName,
    /// `[Conflict] name.ext`
    GoogleDriveConflict,
    /// `name (n).ext`
    GoogleDriveNumbered,
    /// `name n.ext`
    IcloudNumbered,
}

/// A conflict copy that a sync program made in the project folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictCopy {
    /// The relative path of the copy.
    pub path: String,
    /// The relative path of the original file, or `None` if it does not exist.
    pub original_path: Option<String>,
    /// The pattern.
    pub pattern: ConflictPattern,
    /// The sync program.
    pub provider: CloudProvider,
}

/// The kind of a file change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    /// A new path.
    Created,
    /// A changed file.
    Modified,
    /// A path that does not exist now.
    Removed,
}

/// One change of a file or folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    /// The relative path with `/` separators.
    pub path: String,
    /// The change.
    pub change: ChangeKind,
    /// File or folder.
    pub kind: ItemKind,
    /// The hash of the file now, or `None`.
    pub content_hash: Option<ContentHash>,
}

/// The reason of a `historyChanged` event.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HistoryChangeReason {
    /// A new snapshot or a restore.
    Snapshot,
    /// A retention run removed snapshots.
    Retention,
    /// The location changed.
    Location,
}

/// An event from the backend about an open project.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ProjectEvent {
    /// A different program changed files.
    #[serde(rename_all = "camelCase")]
    FilesChanged {
        /// The session.
        session_id: String,
        /// The changes.
        changes: Vec<FileChange>,
    },
    /// The watcher lost events.
    #[serde(rename_all = "camelCase")]
    Rescan {
        /// The session.
        session_id: String,
    },
    /// The full list of conflict copies changed.
    #[serde(rename_all = "camelCase")]
    ConflictCopies {
        /// The session.
        session_id: String,
        /// The full list.
        copies: Vec<ConflictCopy>,
    },
    /// The history changed.
    #[serde(rename_all = "camelCase")]
    HistoryChanged {
        /// The session.
        session_id: String,
        /// The reason.
        reason: HistoryChangeReason,
    },
    /// The watcher stopped.
    #[serde(rename_all = "camelCase")]
    WatcherFailed {
        /// The session.
        session_id: String,
        /// The error.
        error: AdapterError,
    },
}

/// The result of `subscribe_project_events`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    /// The ID for `unsubscribe_project_events`.
    pub subscription_id: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn enum_values_have_the_spelling_of_the_contract() {
        assert_eq!(
            json!(SnapshotKind::BeforeBulkRewrite),
            json!("before-bulk-rewrite")
        );
        assert_eq!(json!(LinkField::SourceScript), json!("source.script"));
        assert_eq!(json!(LinkField::SourceData), json!("source_data"));
        assert_eq!(json!(CloudProvider::GoogleDrive), json!("google_drive"));
        assert_eq!(json!(HistoryLocation::AppData), json!("app_data"));
        assert_eq!(json!(BulkChangeKind::BulkRewrite), json!("bulk-rewrite"));
        assert_eq!(
            json!(ReadOnlyReason::LockedByOtherProcess),
            json!("locked_by_other_process")
        );
    }

    #[test]
    fn write_condition_uses_the_kind_tag() {
        let hash = ContentHash::of_bytes(b"test");
        assert_eq!(json!(WriteCondition::Absent), json!({ "kind": "absent" }));
        assert_eq!(json!(WriteCondition::Any), json!({ "kind": "any" }));
        assert_eq!(
            json!(WriteCondition::Hash { hash: hash.clone() }),
            json!({ "kind": "hash", "hash": hash.as_str() })
        );
        let bad: Result<WriteCondition, _> =
            serde_json::from_value(json!({ "kind": "hash", "hash": 5 }));
        assert!(bad.is_err());
    }

    #[test]
    fn events_use_the_type_tag_and_camel_case_fields() {
        let event = ProjectEvent::HistoryChanged {
            session_id: "s".into(),
            reason: HistoryChangeReason::Retention,
        };
        assert_eq!(
            json!(event),
            json!({ "type": "historyChanged", "sessionId": "s", "reason": "retention" })
        );
        let event = ProjectEvent::Rescan {
            session_id: "s".into(),
        };
        assert_eq!(json!(event), json!({ "type": "rescan", "sessionId": "s" }));
    }

    #[test]
    fn snapshot_kind_text_reads_back() {
        for kind in SnapshotKind::ALL {
            assert_eq!(SnapshotKind::parse(kind.as_str()), Some(kind));
            assert_eq!(json!(kind), json!(kind.as_str()));
        }
        assert_eq!(SnapshotKind::parse("before"), None);
        assert!(SnapshotKind::BeforeRestore.is_before());
        assert!(SnapshotKind::BeforeSave.is_before());
        assert!(SnapshotKind::BeforeLoad.is_before());
        assert_eq!(json!(SnapshotKind::BeforeSave), json!("before-save"));
        assert_eq!(json!(SnapshotKind::BeforeLoad), json!("before-load"));
        assert!(!SnapshotKind::Milestone.is_before());
    }
}
