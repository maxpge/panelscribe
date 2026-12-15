# M1 design: project store

**Status:** design for milestone M1. **Owners:** the Rust agent and the TypeScript agent (Section 15).

This document gives the design of the project store. It is the reference for the M1 work.
[`IPC.md`](IPC.md) gives the commands and the JSON shapes. [`FORMAT.md`](FORMAT.md), Sections 12 and 13, give the files on the disk.
If this document and `IPC.md` do not agree, `IPC.md` is correct. Report the difference as a bug.

## 1. Scope

M1 adds these parts:

- Atomic writes with a condition, and a write-ahead recovery log.
- A file watcher that ignores the writes of the application.
- A history store with snapshots, milestones, linked files, retention and restore.
- A project trash.
- A frame for format migrations and for changes of many files.
- A check for cloud folders and for conflict copies.
- A check for names that Windows does not accept.
- The M0 carry-over: the command `list_project_dir`, and new Linux screenshots.

### 1.1 Acceptance criteria

| ID | Criterion | Tests (Section 14) |
|---|---|---|
| A1 | The stop-during-write test passes. | R1 to R5, T1 |
| A2 | An external edit shows in less than 1 s. | R6 to R8, R26, T2, T3, T5, T6 |
| A3 | A restore gives byte-identical files. | R9 to R14, R23, R24, R26, R27 |
| A4 | A restore of a linked figure gives the old image. | R15 to R17, T4 |
| A5 | The application never changes your own `.git` folder. | R18 to R25 |

### 1.2 Not in M1

- The editor and the merge view (M3). In M1, the application loads changed files again. It does not merge.
- A command that empties the trash. A command that deletes or renames a milestone.
- A setting for "keep by hash only" for files from 50 MiB to 2 GiB. M1 shows a warning for such files and keeps them.
- The rules of your `.gitignore` files for snapshots.
- A snapshot before the first save of a file that a different program changed (PLAN.md, Section 13). This comes with the editor in M3.
- A command that sends the project to a different person. Such a command must not include `.panelscribe/`, because the history store can contain linked files from outside the project.

## 2. Differences from PLAN.md

| PLAN.md | M1 design | Reason |
|---|---|---|
| "The application adds `.panelscribe/` to your `.gitignore`." | The backend writes `.panelscribe/.gitignore` with the line `*`. It never changes your own `.gitignore`. | The application does not change files of the user that are not project files. Git ignores the folder with this file. |
| "Then git gc runs." | The backend removes loose objects that no reference uses (Section 6.3). It does not start the `git` program. | `gix` has no garbage collection. A computer of a user possibly has no `git` program. |
| "A file larger than 50 MB (setting) causes a warning." | 50 MiB causes a warning. A file larger than 2 GiB is always "hash only". | Section 1.2. |
| History store in `.panelscribe/history/` | The same. The location `app_data` is possible for all projects, not only for cloud folders. | The user can move the store in the Inspector. |
| "It offers to keep the history in `<appdata>`." | In a cloud folder, the store is in `app_data` until the user answers the offer. This is also true if `.panelscribe/history/` exists. | A store that came through the sync folder can be from a different person. Two computers that write to one store can damage it. |
| "Automatic snapshots: all for 1 day, then one each hour for 1 week." | The `before-*` kinds stay for 7 days. A snapshot that an interrupted change needs stays until the user answers (Section 6.2). | A `before-restore` snapshot is often the only copy of the state before a restore. |
| "At each snapshot, the application writes each linked file into the store." | If the store is in a cloud folder, the backend does not store a linked file from outside the project folder (Section 5.4). | The sync program would copy private files, for example source data, to the other people of the shared folder. |

## 3. Crates

All versions are exact (`=`). The Rust agent adds them to `[workspace.dependencies]`.

### 3.1 Git crate: `gix`

Decision: `gix = { version = "=0.91.0", default-features = false, features = ["sha1"] }`.

| Measurement (Linux, release, scratch program) | `gix` 0.91.0 | `git2` 0.21.0 (`vendored-libgit2`) |
|---|---|---|
| Clean build time | 47 s | 27 s |
| Binary size (base program: 0.31 MB) | 2.41 MB (+2.1 MB) | 1.22 MB (+0.92 MB) |
| New crates in `Cargo.lock` | approximately 57 | approximately 6 |
| C compiler and system libraries | none | C compiler; links the system `libz.so.1` |
| Licences | MIT, Apache-2.0, Zlib (`zlib-rs`), Unlicense or MIT (`jiff`) | MIT or Apache-2.0 for the crate; libgit2 is GPL-2.0 with a linking exception, and the crate metadata does not show this |
| Isolation from the Git configuration of the user | `gix::open::Options::isolated()`, safe code | `git2::opts` functions are `unsafe`; the workspace denies `unsafe_code` |

Reasons for `gix`:

- It is pure Rust. A parser of synced data in C is a security risk.
- The licence scan of `gix` is correct with no override.
- Isolation from the Git configuration of the user needs no `unsafe` code.
- Cargo and other large Rust projects depend on `gix`.
- The size difference (1.2 MB) is small. The installers are 62 MB to 130 MB.

The scratch program verified these operations:

1. `gix::ThreadSafeRepository::init_opts(path, gix::create::Kind::Bare, Default::default(), gix::open::Options::isolated())` makes a bare store.
2. `repo.write_blob`, `repo.write_object(&tree)`, `repo.write_object(&commit)` and `repo.reference(name, id, PreviousValue::MustNotExist, message)` write a snapshot.
3. `repo.references()?.prefixed("refs/panelscribe/")` lists the snapshots. `find_reference(name)?.delete()` removes one.
4. `gix::objs::compute_hash(Kind::Sha1, Kind::Blob, bytes)` gives the blob ID of a file with no store.
5. With `GIT_DIR`, `GIT_WORK_TREE` and `GIT_OBJECT_DIRECTORY` set to a different repository, that repository did not change (SHA-256 of all files before and after).
6. `tree.entries.sort()` gives the Git order (`a-c`, `a.b`, then the tree `a`). `git fsck --strict` found no problem.

Facts that the history module must obey:

- `gix` 0.91.0 does not flush loose objects or references to the disk. The history module does this itself (Section 5.2).
- `repo.write_blob_stream` keeps the full stream in memory. For a file larger than 64 MiB, use `gix::objs::Write::write_stream(&repo.objects, Kind::Blob, size, &mut reader)`.
- `gix` writes each loose object to a temporary file `objects/.tmp*` and then renames it. A crash can leave such files. The prune removes them (Section 6.3).
- On Unix, `gix` gives each loose object the mode `0o444`. On Windows, it sets no read-only attribute.
- `gix` follows a `commondir` file and an `objects/info/alternates` file in the store. The review tested a store with a `commondir` file that contained `../../.git`. A blob write and a reference write then went into the `.git` folder of the user. Thus the backend checks the store layout before it opens a store (Section 5.7). `Options::isolated()` does not stop this.
- `gix` reads the `config` file of the store. `Options::isolated()` stops only the global, system and environment configuration. Section 5.7 replaces the `config` file of the store at each open.

### 3.2 YAML crate: `serde-saphyr`

Decision: `serde-saphyr = { version = "=3.1.0", default-features = false, features = ["deserialize"] }`.
The `include` features stay off. Thus a YAML file cannot read a different file with `!include`.

| Crate | Status | Result |
|---|---|---|
| `serde-saphyr` 3.1.0 | Release on 2026-12-13. Parser: `granit-parser` 3.1.0. | YAML 1.2 (`no` is text). Duplicate keys give an error. The default budget stopped an alias bomb after 59 ms. |
| `serde_yaml` 0.9.34 | Archived in 2024-03 | Not maintained |
| `serde_yml` | RUSTSEC-2025-0068 (unsound, not maintained); `libyml` has RUSTSEC-2025-0067 | Not safe |
| `serde_norway`, `serde_yaml_ng` | Last releases in 2024 | Not maintained |
| `saphyr` 0.4.1, `yaml-rust2` 0.13.2 | Maintained | They expand all aliases before the check. An alias bomb uses all memory. |
| `saphyr-parser` 0.4.1 | Event parser, +0.13 MB | It has no type resolution. We would need our own. |

The binary size increases by approximately 0.9 MB. Use `serde_saphyr::from_str_with_options(text, Options::default())`. Do not change the default budget.
The backend reads YAML only to find the head of `panelscribe.yaml` and the links in `figure.yaml` and `table.yaml`. It never writes YAML, except the line edit of Section 11.3.

### 3.3 Other crates

| Crate | Version | Licence | Use |
|---|---|---|---|
| `notify` | `=9.0.0` | CC0-1.0 | File events |
| `notify-debouncer-full` | `=0.8.0` | MIT or Apache-2.0 | Debounce and rename pairs |
| `sha2` | `=0.11.3` | MIT or Apache-2.0 | Content hash (SHA-256) |
| `crc32fast` | `=1.5.6` | MIT or Apache-2.0 | CRC-32 of the recovery log frames |
| `uuid` | `=1.29.3`, feature `v4` | MIT or Apache-2.0 | New project IDs; check of `project_id` |
| `jiff` | `=1.1.1` | Unlicense or MIT | Time texts (ISO 8601) |
| `unicode-normalization` | `=0.1.26` | (MIT or Apache-2.0) and Unicode-3.0 | NFC names on macOS (Section 5.5) |

The random digits of IDs come from `uuid::Uuid::new_v4()`. `sha2` and `crc32fast` are already in `Cargo.lock`. `jiff` comes with `gix`. File locks use `std::fs::File::try_lock` (Rust 1.89 and later). Thus M1 adds no lock crate.

All crates build on macOS, Windows and Linux with no system library. Run `npm run check:licences` after each change of `Cargo.lock`. Then run `npm run notices`.

The design review verified these facts on 2026-12-14:

- Each version exists on crates.io, and crates.io does not mark it as yanked. The licences agree with the table. `gix` 0.91.0 needs Rust 1.95; `notify` 9.0.0 needs Rust 1.91. The workspace uses Rust 1.97.
- A copy of the workspace with all crates of this section compiled with `cargo check -p panelscribe-backend`. The new pins added approximately 100 crates to `Cargo.lock`. They changed no version that was already in `Cargo.lock`.
- `notify-debouncer-full` 0.8.0 has the signature `new_debouncer_opt(config, handler, cache)`. Use `notify_debouncer_full::Config::default().with_timeout(200 ms).with_tick_rate(50 ms).with_notify_config(...)`.
- The default notify configuration of the debouncer has only `EventKindMask::CORE`. Section 8 gives the configuration.
- On macOS and Windows, `RecommendedCache` is `FileIdMap`. It walks each watched folder when the watch starts. Use `NoCache` on all systems (Section 8).
- `Debouncer::stop()` waits for the event handler to return. `Drop` does not wait (Section 4.3).
- Tauri 2.13.1 does not check the ACL for `plugin:__TAURI_CHANNEL__|fetch` (`src/webview/mod.rs`, line 2234).
- On Windows, stable Rust has no file ID in `Metadata` (`file_index` is not stable). Section 5.1 gives the effect on the snapshot cache.

## 4. Backend modules

### 4.1 Module list

All new modules are in `crates/backend/src/`. They have no Tauri dependency.

| Module | Content |
|---|---|
| `clock.rs` | `Timestamp`, the `Clock` trait, `SystemClock`, `ManualClock` |
| `hash.rs` | `ContentHash` (SHA-256), file hashes, Git blob IDs of files |
| `names.rs` | The Windows name rules (Section 10) |
| `exclude.rs` | The names that snapshots and the watcher ignore (FORMAT.md, Section 12.4) |
| `project_fs.rs` | Reserved paths, `list_project_dir`, read text, write with a condition, make folders |
| `project_head.rs` | The head of `panelscribe.yaml`, the format gate, the `project_id` line edit |
| `appdata.rs` | The application data folder, recent projects, project settings |
| `recovery.rs` | Recovery log frames and pending edits |
| `bulk.rs` | The marker file of a change of many files |
| `trash.rs` | The project trash |
| `history/mod.rs` | `HistoryStore`: the `gix` store |
| `history/layout.rs` | The check of the store layout before each open and each prune (Section 5.7) |
| `history/collect.rs` | The list of project files for a snapshot |
| `history/linked.rs` | Linked files from `figure.yaml` and `table.yaml` |
| `history/manifest.rs` | The types of `snapshot.json` and `restore.json` |
| `history/restore.rs` | The restore plan and its steps |
| `history/retention.rs` | `plan_retention` |
| `history/prune.rs` | Removal of unused objects |
| `watcher.rs` | `ProjectWatcher`, `OwnWrites` |
| `cloud.rs` | `detect_cloud` |
| `conflicts.rs` | Names of conflict copies |
| `types.rs` | The IPC types (serde, camelCase), the same as `adapter.ts` |
| `events.rs` | `ProjectEvent`, the `EventSink` trait |
| `session.rs` | `Session`, `SessionManager` |
| `bin/panelscribe-test-helper.rs` | The helper program for the process tests (Section 7.3) |

### 4.2 Public Rust API

The signatures are the contract between the backend and the Tauri shell. The Rust agent can add private functions. A change of a public signature needs a change of this document.

```rust
// clock.rs
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Timestamp(i64); // milliseconds after 1970-01-01T00:00:00Z
impl Timestamp {
    pub const fn from_millis(ms: i64) -> Self;
    pub const fn as_millis(self) -> i64;
    pub fn to_iso(self) -> String;               // "2026-12-14T09:30:00.123Z"
    pub fn parse_iso(text: &str) -> Option<Self>;
}
pub trait Clock: Send + Sync + std::fmt::Debug {
    fn now(&self) -> Timestamp;
}
#[derive(Debug, Default)]
pub struct SystemClock;
#[derive(Debug)]
pub struct ManualClock { /* Mutex<Timestamp> */ }
impl ManualClock {
    pub fn new(start: Timestamp) -> Self;
    pub fn set(&self, time: Timestamp);
    pub fn advance(&self, by: std::time::Duration);
}

// hash.rs
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ContentHash(String); // 64 lowercase hexadecimal digits
impl ContentHash {
    pub fn of_bytes(bytes: &[u8]) -> Self;
    pub fn parse(text: &str) -> Option<Self>;
    pub fn as_str(&self) -> &str;
}
/// Ok(None) if the file does not exist. Reads in blocks of 1 MiB.
pub fn hash_file(path: &Path) -> io::Result<Option<(ContentHash, u64)>>;
/// The Git blob ID (SHA-1) of a file, with a stream for large files.
pub fn git_blob_id_of_file(path: &Path) -> io::Result<gix::ObjectId>;

// names.rs
pub const MAX_NAME_UTF16: usize = 255;
pub const MAX_RELATIVE_PATH_UTF16: usize = 200;
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NameProblem {
    WindowsReserved,
    InvalidCharacter(char),
    TrailingDotOrSpace,
    NameTooLong,
}
pub fn check_windows_name(name: &str) -> Option<NameProblem>;
/// Checks each part, then the length of the full path. Gives the error of IPC.md, Section 9.2.
pub fn check_windows_path(relative: &str) -> Result<(), AdapterError>;

// exclude.rs
/// True if snapshots and the watcher ignore this relative path. `parts` has no empty part.
pub fn is_excluded(parts: &[&str]) -> bool;

// project_fs.rs
/// The rules of Section 7.5 for the given parts: path.reserved with error.path_reserved or error.path_hidden.
pub fn check_not_reserved(relative: &str) -> Result<(), AdapterError>;
/// Normal form: "/" separators, no "." parts, no empty parts. "" is the root.
pub fn normalize_relative(relative: &str) -> Result<String, AdapterError>;
/// The only way from a frontend path to a file system path (Section 7.5). It applies check_not_reserved
/// to the given path, calls paths::resolve_in_project, and applies check_not_reserved again to the
/// canonical result relative to the canonical root.
pub fn resolve_frontend_path(root: &Path, relative: &str) -> Result<PathBuf, AdapterError>;
/// True for a file that a sync program keeps only in the cloud (Section 5.1). Reads no file data.
pub fn is_cloud_placeholder(metadata: &std::fs::Metadata) -> bool;
pub fn list_project_dir(root: &Path, relative: &str) -> Result<Option<Vec<String>>, AdapterError>;
pub const MAX_TEXT_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_YAML_BYTES: u64 = 1024 * 1024;
pub const MAX_LIST_ENTRIES: usize = 20_000;

// project_head.rs
pub const SUPPORTED_FORMAT_VERSION: u32 = 1;
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectHead { pub format_version: u32, pub project_id: String, pub title: String }
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FormatGate { Current, NeedsMigration { found: u32 }, TooNew { found: u32 }, Invalid }
/// Err(path.not_found) if the file is missing. Ok(None) if the YAML or a head field is not valid.
pub fn read_project_head(root: &Path) -> Result<Option<ProjectHead>, AdapterError>;
pub fn format_gate(found: Option<i64>, supported: u32) -> FormatGate;
/// Replace the UUID on the one top-level line "project_id: <uuid>". None if no single such line exists.
pub fn replace_project_id_line(text: &str, new_id: &str) -> Option<String>;

// appdata.rs
#[derive(Debug, Clone)]
pub struct AppData { /* root folder */ }
impl AppData {
    pub fn new(root: PathBuf) -> Self;
    pub fn project_dir(&self, project_id: &str) -> PathBuf;
    pub fn recent_projects(&self) -> Vec<RecentProjectRecord>;
    pub fn add_recent_project(&self, record: RecentProjectRecord) -> io::Result<()>;
    pub fn forget_recent_project(&self, root: &str) -> io::Result<()>;
    pub fn load_settings(&self, project_id: &str) -> ProjectSettings;
    pub fn save_settings(&self, settings: &ProjectSettings) -> io::Result<()>;
}

// recovery.rs
pub const FRAME_MAGIC: [u8; 4] = *b"PSRL";
pub const FRAME_VERSION: u8 = 1;
pub fn encode_frame(meta: &[u8], data: &[u8]) -> Vec<u8>;
/// Gives the complete frames and the length of the valid start of `bytes`.
pub fn decode_frames(bytes: &[u8]) -> (Vec<Frame>, usize);
#[derive(Debug)]
pub struct RecoveryLog { /* path, file, pending map */ }
impl RecoveryLog {
    /// Reads the log, finds the pending edits of `root`, and writes a compact log.
    pub fn open(
        path: &Path,
        project_id: &str,
        root: &str,
        disk_hash: &dyn Fn(&str) -> Option<ContentHash>,
        root_exists: &dyn Fn(&str) -> bool,
        now: Timestamp,
    ) -> io::Result<(RecoveryLog, Vec<PendingEdit>)>;
    pub fn append_edit(&mut self, path: &str, text: &str, base: Option<&ContentHash>, now: Timestamp)
        -> io::Result<String>;
    pub fn append_saved(&mut self, path: &str, hash: &ContentHash, now: Timestamp) -> io::Result<()>;
    pub fn append_discarded(&mut self, path: &str, now: Timestamp) -> io::Result<()>;
}

// history/layout.rs
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LayoutProblem { NotAFolder(PathBuf), Link(PathBuf), Forbidden(PathBuf) }
/// Section 5.7. Reads only metadata and folder lists. Never follows a link.
pub fn check_store_layout(dir: &Path) -> Result<(), LayoutProblem>;

// history/mod.rs
#[derive(Debug)]
pub struct HistoryStore { /* path; each operation opens the repository with the isolated options of gix */ }
impl HistoryStore {
    /// Calls check_store_layout first, then writes the fixed `config` file (Section 5.7), then opens the store.
    pub fn open_or_create(dir: &Path) -> Result<HistoryStore, HistoryError>;
    /// For a read-only session (`format_too_new`): no write. The `config` file must have the fixed content.
    pub fn open_existing_read_only(dir: &Path) -> Result<HistoryStore, HistoryError>;
    pub fn path(&self) -> &Path;
    pub fn write_snapshot(&self, input: SnapshotInput<'_>) -> Result<SnapshotResult, HistoryError>;
    pub fn list(&self) -> Result<Vec<SnapshotRecord>, HistoryError>;
    pub fn load(&self, snapshot_id: &str) -> Result<SnapshotContent, HistoryError>;
    pub fn read_blob(&self, blob: gix::ObjectId) -> Result<Vec<u8>, HistoryError>;
    pub fn copy_blob_to(&self, blob: gix::ObjectId, target: &mut dyn io::Write) -> Result<u64, HistoryError>;
    pub fn remove_snapshots(&self, ids: &[String]) -> Result<(), HistoryError>;
    /// Section 6.3. `grace` is 10 min for a local store and 14 days for a store in a cloud folder.
    pub fn prune(&self, now: Timestamp, grace: Duration) -> Result<PruneReport, HistoryError>;
    pub fn size(&self) -> Result<StoreSize, HistoryError>;
}
pub struct SnapshotInput<'a> {
    pub root: &'a Path,
    pub kind: SnapshotKind,
    pub name: Option<&'a str>,
    pub project_id: &'a str,
    pub now: Timestamp,
    pub hash_only_above: u64,   // 2 GiB; tests use a small value
    pub warn_above: u64,        // 50 MiB
    pub dedupe: bool,           // true only for "auto"
    pub links: LinkPolicy,      // Section 5.4: root, shared store (rule 6), app data folder, size limit
    pub cache: Option<&'a BlobCache>, // blob IDs of unchanged files (size, times, inode)
}

// history/retention.rs
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RetentionItem { pub snapshot_id: String, pub kind: SnapshotKind, pub created_at: Timestamp }
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RetentionPlan { pub keep: Vec<String>, pub remove: Vec<String> }
/// `pinned` holds the snapshot IDs that must stay, for example the snapshot of bulk-change.json.
pub fn plan_retention(items: &[RetentionItem], pinned: &BTreeSet<String>, now: Timestamp) -> RetentionPlan;

// trash.rs
#[derive(Debug)]
pub struct Trash { /* <root>/.panelscribe/trash */ }
impl Trash {
    pub fn new(project_root: &Path) -> Self;
    pub fn move_in(&self, relative: &str, reason: TrashReason, now: Timestamp) -> Result<TrashEntry, AdapterError>;
    pub fn list(&self) -> Result<Vec<TrashEntry>, AdapterError>;
    pub fn restore(&self, entry_id: &str) -> Result<TrashRestoreResult, AdapterError>;
    pub fn remove_incomplete_entries(&self) -> io::Result<usize>;
}

// watcher.rs
#[derive(Debug)]
pub struct OwnWrites { /* Mutex<Vec<OwnWrite>> */ }
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Expected { File(ContentHash), Absent, Folder }
impl OwnWrites {
    /// A prefix entry matches each path in the folder, but only with the observed state `Absent`.
    pub fn register(&self, relative: &str, expected: Expected, prefix: bool);
    pub fn is_own(&self, relative: &str, observed: &Expected) -> bool;
}
pub struct WatcherConfig { pub debounce: Duration, pub tick: Duration, pub own_write_window: Duration }
pub struct ProjectWatcher { /* the debouncer; stops on drop */ }
impl ProjectWatcher {
    pub fn start(
        root: &Path,
        config: WatcherConfig,
        own: Arc<OwnWrites>,
        on_batch: Box<dyn Fn(WatchBatch) + Send + 'static>,
    ) -> Result<ProjectWatcher, AdapterError>;
}

// cloud.rs
pub struct CloudContext { pub os: Platform, pub home: Option<PathBuf>, pub env: BTreeMap<String, String> }
pub trait FsProbe {
    fn kind(&self, path: &Path) -> Option<FsKind>; // File, Folder or Link
    fn read_to_string(&self, path: &Path) -> Option<String>;
    fn list(&self, path: &Path) -> Option<Vec<String>>;
    fn canonicalize(&self, path: &Path) -> Option<PathBuf>;
}
pub fn detect_cloud(root: &Path, context: &CloudContext, fs: &dyn FsProbe) -> Option<CloudFolderInfo>;

// conflicts.rs
pub struct ConflictContext { pub provider: Option<CloudProvider>, pub computer_name: Option<String> }
/// `exists` answers for a relative path in the same folder.
pub fn classify_conflict_name(name: &str, context: &ConflictContext, exists: &dyn Fn(&str) -> bool)
    -> Option<(ConflictPattern, String)>;
pub fn scan_conflict_copies(root: &Path, context: &ConflictContext) -> Vec<ConflictCopy>;

// events.rs
pub trait EventSink: Send + Sync {
    /// False if the receiver is gone. Then the session removes the subscription.
    fn send(&self, event: &ProjectEvent) -> bool;
}

// session.rs
#[derive(Debug)]
pub struct SessionManager { /* AppData, Arc<dyn Clock>, CloudContext, sessions */ }
impl SessionManager {
    pub fn new(app_data: AppData, clock: Arc<dyn Clock>, cloud: CloudContext) -> Self;
    /// Tests give small limits and waits, and can turn off the watcher.
    pub fn with_options(app_data: AppData, clock: Arc<dyn Clock>, cloud: CloudContext, options: SessionOptions) -> Self;
    pub fn open(&self, root: &Path) -> Result<SessionInfo, AdapterError>;
    pub fn close(&self, session_id: &str) -> Result<(), AdapterError>;
    pub fn session(&self, session_id: &str) -> Result<Arc<Session>, AdapterError>;
    pub fn recent_projects(&self) -> Vec<RecentProject>;
    pub fn forget_recent_project(&self, root: &str) -> Result<(), AdapterError>;
    pub fn assign_new_project_id(&self, session_id: &str) -> Result<SessionInfo, AdapterError>;
    pub fn tick_all(&self);
    pub fn close_all(&self);
}
#[derive(Debug)]
pub struct Session { /* see Section 4.3 */ }
impl Session {
    pub fn info(&self) -> SessionInfo;
    pub fn read_text(&self, relative: &str) -> Result<TextFile, AdapterError>;
    pub fn write_file(&self, relative: &str, text: &str, condition: WriteCondition)
        -> Result<WriteResult, AdapterError>;
    pub fn record_edit(&self, relative: &str, text: &str, base: Option<ContentHash>) -> Result<(), AdapterError>;
    pub fn create_folder(&self, relative: &str) -> Result<(), AdapterError>;
    pub fn delete_to_trash(&self, relative: &str) -> Result<TrashEntry, AdapterError>;
    pub fn list_trash(&self) -> Result<Vec<TrashEntry>, AdapterError>;
    pub fn restore_from_trash(&self, entry_id: &str) -> Result<TrashRestoreResult, AdapterError>;
    pub fn take_snapshot(&self, kind: SnapshotKind, name: Option<&str>) -> Result<SnapshotResult, AdapterError>;
    pub fn list_snapshots(&self) -> Result<Vec<SnapshotInfo>, AdapterError>;
    pub fn restore_snapshot(&self, snapshot_id: &str) -> Result<RestoreResult, AdapterError>;
    pub fn history_size(&self) -> Result<HistorySize, AdapterError>;
    pub fn set_history_location(&self, location: HistoryLocation) -> Result<HistoryInfo, AdapterError>;
    pub fn recovery_state(&self) -> Result<RecoveryState, AdapterError>;
    pub fn keep_recovered_edits(&self, edit_ids: &[String]) -> Result<KeepRecoveredResult, AdapterError>;
    pub fn discard_recovered_edits(&self, edit_ids: &[String]) -> Result<(), AdapterError>;
    pub fn dismiss_interrupted_change(&self) -> Result<(), AdapterError>;
    pub fn begin_bulk_change(&self, kind: BulkChangeKind) -> Result<BulkChange, AdapterError>;
    pub fn end_bulk_change(&self) -> Result<SessionInfo, AdapterError>;
    pub fn subscribe(&self, sink: Box<dyn EventSink>) -> String;
    pub fn unsubscribe(&self, subscription_id: &str);
    /// Called each 60 s: automatic snapshot, retention, prune.
    pub fn tick(&self);
}
```

Some functions are only for the tests and the helper program (`#[doc(hidden)]`):

- `SessionManager::abandon` stops a session as a crash would.
- `Session::set_step_hook` stops `set_history_location` at a step (R27). It also shows the start of a restore (R5).
- `Session::run_retention_now` runs the retention and the prune with no time rule.

`types.rs` has one Rust type for each TypeScript type of `adapter.ts`. Use `#[serde(rename_all = "camelCase")]` for structs. Use `#[serde(rename_all = "snake_case")]` or explicit names for enums, with the exact spelling of `IPC.md`. `ProjectEvent` uses `#[serde(tag = "type", rename_all = "camelCase")]`.

### 4.3 Threads and locks

- `SessionManager` keeps `Mutex<HashMap<String, Arc<Session>>>`. A second `open` of the same canonical root gives the existing session.
- Each `Session` has one `Mutex` for the file state (writes, recovery log, trash, own writes). Each command holds it only for its own work.
- Each `Session` has one history gate (a `Mutex` of the store state: the store, its location and the settings). Snapshot, restore, retention, prune and location changes use it. `tick` uses `try_lock` and skips its work if the gate is not free. A user command waits up to 30 s for the gate. Then it gives `history.busy`. The first snapshot of a large project can take some seconds.
- Restore holds the history gate and the file-state lock. Thus no write occurs during a restore.
- The internal snapshot function takes the gate guard as a parameter. Restore and `begin_bulk_change` give it their guard. Thus the gate never locks two times.
- Lock order: take the history gate first, then the file-state lock. Never take the gate while you hold the file-state lock.
- The watcher callback runs on the debouncer thread. It never takes the file-state lock or the gate. `OwnWrites` and the map of known files have their own small locks. Thus a long restore does not stop the watcher thread.
- `Debouncer::stop()` waits until the event handler returns. Thus `close` stops the watcher before it takes any session lock. The handler holds only a `Weak` reference to the session and a `closed` flag. `Drop` of the debouncer does not wait, so the handler can run one more time after `close`.
- `session.lock` (FORMAT.md, Section 13.3) stops a second process. The single-instance plugin of the app already stops a second app process. Thus the lock is for a different program, for example a future CLI or a development build.
- If `try_lock` fails, the backend tries again each 100 ms for 2 s. Windows releases the lock of a stopped process after a short time, not immediately (documentation of `LockFileEx`). Thus a start after a crash does not open the project read-only.

### 4.4 Error mapping

| `io::Error` | Code | Message key |
|---|---|---|
| `NotFound` | `path.not_found` | `error.path_not_found` |
| `StorageFull` | `io.disk_full` | `error.disk_full` |
| Windows raw error 32 or 33 after all retries | `io.locked` | `error.file_locked` |
| `CrossesDevices` (a trash move of an item on a different volume, for example a mount point in the project) | `io.failed` | `error.io_failed` |
| `InvalidData` from UTF-8 decode | `path.not_utf8` | `error.path_not_utf8` |
| All other errors | `io.failed` | `error.io_failed` |

Each `AdapterError` contains a relative path in `params.path` where possible. It never contains a path of the application data folder, except `error.history_damaged`.

## 5. Snapshots and restore

### 5.1 Snapshot procedure

1. Take the history gate. Clear the time of the first change (Section 11.4). A change during the snapshot sets it again. If the snapshot fails, put back the earlier of the two times.
2. Walk the project folder from the canonical root without recursion. Do not follow symbolic links or junctions (`FileType::is_symlink` is true for both on Windows). Apply the rules of FORMAT.md, Section 12.1.
3. Sort the relative paths by their UTF-8 bytes.
4. For each file, read its metadata. If `is_cloud_placeholder` is true, add the file to `skipped` with the reason `not_downloaded`. Do not open it. A read would start a download of the file.
5. Open each other file and read its size from the open file. If the open or the read fails, add the file to `skipped` with the reason `read_failed`.
   - If the size is larger than `hash_only_above` (2 GiB), stream the SHA-256 hash. Add the file to `hashOnlyFiles`.
   - If the size is 64 MiB or less, read the file into memory and write a blob.
   - If the size is larger than 64 MiB, write the blob with `write_stream`.
   - If the size is larger than `warn_above` (50 MiB), add the file to `largeFiles`.
   - After the read, read the metadata of the open file again. If the size or the modification time changed, a different program wrote the file during the read. Step 7 reads the file one more time. This rule applies to all sizes, because a script can write a figure file while the snapshot reads it.
6. Find the linked files (Section 5.4). Write a blob for each linked file that the rules permit. Use the same read rules as step 5.
7. Check each file that steps 5 and 6 read from the disk. A blob from the cache does not need this check.
   1. Wait one time, until the quiet period (`QUIET_PERIOD`, 500 ms) has passed after the last read. The application measures this time with its own monotonic clock. It does not use the file times.
   2. Calculate the Git blob ID of each file again. Compare it with the ID of the stored blob. The check keeps only the ID, not a second copy of the bytes.
   3. If the ID is different, or if step 5 found a change, read the file one more time. Then do substeps 1 and 2 again for these files.
      - Before this read, read the metadata of the file again (`metadata_again`). The item must be a file, not a link and not a cloud placeholder, with a size of `hash_only_above` or less. The canonical form of its path must be its path, thus no part of the path is a link. A different item gives `read_failed`.
      - Thus a save with a temporary file and a rename after the walk gives the new file, not `read_failed`. The read compares the open file with this metadata, as step 5 compares it with the metadata of the walk.
   4. If a file changes again, add it to `skipped` with the reason `read_failed`. A linked file gets the reason `read_failed` in `linkedFilesNotStored`.
8. Write `.panelscribe/snapshot.json` as a blob. Build the trees from the sorted paths. Sort the entries of each tree with `entries.sort()`.
9. If `dedupe` is true and the root tree is the tree of the newest snapshot, stop. The result is the newest snapshot with `created: false`.
10. Write the commit with no parent and the message of FORMAT.md, Section 12.1.
11. Flush the new objects to the disk (Section 5.2). Then write the reference with `PreviousValue::MustNotExist`. Then flush the reference.
12. Send `historyChanged` with the reason `snapshot`.

**The check after the quiet period (step 7).** A program can write a file in place and stop in the middle of a version. For example, the operating system gives the processor to a different thread. During the stop, the size and the modification time do not change. Thus two fast reads can give the same mix of two versions. CI found such a mix on Windows and on macOS.

The modification time cannot replace the check:

- A stop in the middle of a write changes no metadata.
- FAT32 keeps the modification time in steps of 2 s. HFS+ keeps it in steps of 1 s. Linux uses a coarse clock.
- A network file system can keep old metadata in a cache.
- Assumption, not tested: on Windows, the metadata of a directory entry can show an old modification time while a program keeps the file open.

The quiet period is 500 ms. A loaded computer can stop a thread for one or more time slices. The book "Windows Internals" gives 12 clock ticks (approximately 190 ms) for one time slice on Windows Server. The project did not measure this value. Thus the value of 500 ms is an assumption: it is longer than two such time slices.

The snapshot waits at most two quiet periods, also for a Git checkout that changes many files. The check also reads each file again that steps 5 and 6 read from the disk, and it calculates the SHA-1 blob ID. Thus a snapshot takes up to 1 s more for the waits, plus the time of one more read of these files. A blob from the cache needs no read and no check. In a project with a large linked file, each snapshot reads that file two times.

`SessionOptions::quiet_period` and `write_snapshot_with` take a shorter quiet period for tests. A test of the check uses the full quiet period.

**Limit.** A program can write a file in place and stop in the middle for longer than the quiet period. Then a snapshot can contain a mix of two versions.

A program that saves with a temporary file and a rename is always safe. The snapshot stores the old file or the new file, or it reports `read_failed`. It never stores a mix. Many editors and the application itself (`atomic.rs`) save in this way.

A save during the quiet period gives the new file (substep 3). A save during the second quiet period gives `read_failed`. Then the time of the first change (step 1) makes sure that a later snapshot stores the save.

A file with only a hash (larger than `hash_only_above`) does not get the check. The snapshot does not store its content, and a second read of more than 2 GiB takes a long time.

`is_cloud_placeholder` reads only metadata:

| System | Rule | How CI tests it |
|---|---|---|
| macOS | `st_flags` has `SF_DATALESS` (`0x40000000`), from `std::os::macos::fs::MetadataExt`. iCloud, Dropbox, OneDrive and Google Drive use File Provider, which sets this flag. | A unit test of the flag function with fixed values. CI cannot make a dataless file. |
| Windows | `file_attributes()` has `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` (`0x400000`), `FILE_ATTRIBUTE_RECALL_ON_OPEN` (`0x40000`) or `FILE_ATTRIBUTE_OFFLINE` (`0x1000`). OneDrive Files On-Demand and Dropbox use these attributes. | A unit test of the attribute function with fixed values. |
| Linux | Always false. | Not necessary. |

The watcher uses the same rule. It does not hash a placeholder file. Its `contentHash` is `null`.

A cache in the session keeps the blob ID for each path with a stat key. If the stat key agrees and the store has the object, the snapshot uses the blob ID and does not read the file.

- On Unix, the stat key is the size, the modification time, the change time (`ctime`), the device and the inode. A program cannot set `ctime`. Thus a copy that keeps the old modification time, for example `rsync -t`, changes the key.
- On Windows, the stat key is the size, the modification time and the creation time. Stable Rust gives no file ID on Windows. File system tunnelling can give a new file the creation time of an old file with the same name. Thus the key is weaker than on Unix. Git uses the same weak key on Windows.
- Each watcher event for a path removes the cache entry of that path. A `rescan` clears the cache. Thus a change that keeps the stat key, but that the watcher sees, does not stay hidden.
- The cache does not trust a modification time that is less than 2 s before the start of the snapshot. Some file systems store the time in steps of 1 s or 2 s.
- The snapshot puts a blob ID into the cache only after the check of step 7.
- Linked files do not use the cache. The record of a linked file needs its SHA-256 hash, but the cache keeps only the blob ID. Thus each snapshot reads each linked file. The watcher does not watch linked files.

### 5.2 Flush order

`gix` does not flush to the disk. The history module does these steps itself:

1. Before it writes an object, it calls `repo.has_object(id)`. If the object is new, it keeps the path `objects/xx/<38 digits>`. A stream write does not know the ID before the write. Keep the path of each object that a stream write gives.
2. After all objects of a snapshot, it calls `File::sync_all` on each kept object file. It uses up to 8 threads.
   - On Unix, open the file read-only. `fsync` and `F_FULLFSYNC` operate on a read-only file. The object has the mode `0o444`.
   - On Windows, open the file with write access (`OpenOptions::new().write(true)`). `FlushFileBuffers` needs a handle with write access. The object is not read-only on Windows. If a different program holds the file, use the retry delays of `atomic.rs`.
3. It flushes each new or changed fan-out folder and the `objects` folder (Unix only, as `atomic.rs` does).
4. Then it writes the reference. It flushes the reference file and its folder. If the write made new folders below `refs/`, it also flushes the parent of each new folder.

Thus after a crash, a reference never points to a missing object. A crash can leave objects with no reference. The prune removes them (Section 6.3).
On macOS, `File::sync_all` uses `F_FULLFSYNC`. The first snapshot of a large project can take some seconds. It runs in the background thread of `tick`, not in a command.

Limit: `has_object` can find an object that an earlier process wrote and did not flush, because that process stopped before step 2. The operating system writes such a file later. Only a power loss or a system crash in that time can damage it. A restore then gives `history.damaged`. The tests cannot cut the power (Section 16).

### 5.3 Restore procedure

1. Take the history gate and the file-state lock. A read-only session gives `project.read_only`. A session with the reason `format_needs_migration` is the exception: it can restore the snapshot from before a format change.
2. Load the snapshot: the tree, the manifest and all blob IDs. Read the trees without recursion. Check each tree entry. If a check fails, stop with `history.damaged`. No file changes.
   - The mode is `100644` or `100755` (a file) or `040000` (a tree). A symbolic link (`120000`), a submodule (`160000`) and all other modes fail.
   - The name is valid UTF-8 and not empty. It is not `.` or `..`. It contains no `/`, no `\` and no NUL character.
   - The full path does not break the rules of Section 7.5 for `.git` and `.panelscribe`. The only exception is the subtree `.panelscribe/` at the root, which the restore reads (manifest and linked files) and never writes to its own path.
   - A store can come from a different person (Section 5.7). Thus the restore checks each tree, also from a store that the backend made.
   - If the store does not have a blob, stop with `history.object_missing`.
3. Take a snapshot of the kind `before-restore` (no dedupe).
4. Write `bulk-change.json` with the kind `restore` and the ID of the `before-restore` snapshot.
5. Make the plan:
   - T is the list of files in the snapshot tree, with no `.panelscribe/` entries.
   - C is the list of regular files on the disk now, with the rules of Section 5.1. Symbolic links are not in C. Thus the restore does not move them, with the one exception below.
   - On Windows, remove each T entry with a name that breaks Section 10. Report it in `notRestored` with `name_not_permitted`.
   - On a volume that ignores case, find T entries with the same folded name (Section 5.5). Keep the first in byte order. Report the others with `case_collision`.
6. Align names on a volume that ignores case. Find each C entry with the same folded name as a T entry and a different spelling. Rename it to the T spelling in two steps. Use the temporary name `.panelscribe-case-<8 random hexadecimal digits>` in the same folder.
   - Do not use the prefix `.panelscribe-tmp-`. The open sequence removes files with that prefix (Section 11.1), and this file has the content of the user.
   - A crash between the two renames leaves the file with the temporary name. The marker stays, so the next open offers the restore of the `before-restore` snapshot. That restore moves the file with the temporary name to the trash.
   - A single rename is not sufficient. On Linux, `rename` does nothing on `vfat` if the two names differ only in case.
7. Clear the way. Do these moves before step 8. Use the trash rules of step 9.
   - A file or a symbolic link where T needs a folder: move it to the trash.
   - A folder where T needs a file: move the folder to the trash.
   - A symbolic link or a junction as a part of the parent path of a T entry: move the link to the trash. The rename moves only the link, not its target. Then make a real folder. Thus a write never goes through a link to a location outside the project.
8. Write files. For each T entry, compare the Git blob ID of the disk file with the blob ID in the tree. If they are different, register the write in `OwnWrites` and write the blob with an atomic write. Make missing parent folders. Set the mode `0o755` or `0o644` on Unix.
   - Possibly the `before-restore` snapshot of step 3 does not contain the content of the current item. Then move the item to the trash with the reason `restore` before the write.
   - These items are a symbolic link, a special file and a cloud placeholder. They are also a file in `hashOnlyFiles` or `skipped` of that snapshot with a different size or blob ID.
   - Without this move, the write would remove the only copy. A restore of the `before-restore` snapshot could not bring it back.
   - Do not hash a cloud placeholder. A read would start a download. Move it to the trash.
   - A blob larger than 64 MiB in a loose object goes through a stream. The backend inflates it in parts and writes it with the atomic write. It checks the SHA-1 ID during the write.
   - If the ID is wrong, the target does not change and the restore stops with `history.damaged`. Thus a file near 2 GiB does not need 2 GiB of memory. A blob in a pack file uses the read in memory.
9. Move files to the trash. For each C entry that is not in T, not in `hashOnlyFiles` and not in `skipped`, move it to the trash with the reason `restore`.
   - Before each move, read the folder list again. Move the file only if the list contains its exact name.
10. Examine each path in `hashOnlyFiles`. If the disk file is missing or has a different hash, report it with `hash_only`.
11. Remove the folders that became empty in step 9. Do not remove a folder that was empty before the restore.
12. Write the stored linked files to `.panelscribe/restored/<restoreId>/` and write `restore.json` (FORMAT.md, Section 12.5).
   - If the project is in a cloud folder, write them to `<appdata>/projects/<project_id>/restored/<restoreId>/` instead. Then `restoredPath` is `null` and `absolutePath` gives the location.
   - Reason: a linked file from outside the project folder is possibly private. The sync program would send a file in the project folder to each person who shares the folder.
   - The name of a file is `<n>-<name>`. `name` is the last part of the link after a split at `/` and at `\`. If that part is empty, `.` or `..`, use `file`.
   - Apply the name rules of Section 10 on all systems. Replace each character that breaks a rule with `_`. Replace a dot or a space at the end with `_`.
13. Remove `bulk-change.json`. Set the time of the first change to now. Send `historyChanged` with the reason `snapshot`.

If a step fails, the procedure stops and gives the error. The marker stays. The next open shows the interrupted change with the `before-restore` snapshot.

A restore never writes to a path outside the project folder. It never writes into `.git` or `.panelscribe/history/`. Steps 2 and 7 are the rules that make this true. Each write target must also pass the rules of Section 7.5 for `.git` and `.panelscribe`, and the check of the canonical path. The rule for hidden names does not apply to a restore, because a snapshot can contain your hidden files, for example `.gitignore`.

### 5.4 Linked files

`history/linked.rs` reads each `figures/*/figure.yaml` and each `tables/*/table.yaml` with `serde-saphyr`. It reads only the fields of FORMAT.md, Section 12.2.
It does not stop for a YAML error. A file with an error has no linked files. A YAML file larger than 1 MiB (`MAX_YAML_BYTES`) counts as a file with an error.

For each field value:

1. Ignore a value that is empty, absolute, or a URL (it contains `://`).
2. Join the value to the folder of the YAML file. Make the path canonical. If it does not exist, record `missing`.
3. If the canonical path is in the project folder, it is a project file. Ignore it.
4. If the target is not a regular file, record `not_a_file`. If it is a cloud placeholder (Section 5.1), record `read_failed`.
5. Apply the security rules. If a rule refuses the target, record `not_permitted`.
6. Apply this rule only to a store in the project folder of a project in a cloud folder. Record `outside_sync_root` for each target. Step 3 already ignored the targets in the project folder. The name of the reason stays for compatibility.
7. If the size is larger than 2 GiB, record `too_large`. If the read fails, record `read_failed`.
8. Else write the blob and add the entry `.panelscribe/linked/<n>`.

Rule 6 has this reason. The sync program copies the history store to each person who shares the folder. Without rule 6, a private file from outside the shared folder would go to them, for example source data with patient data. A project from a co-author can also contain a link that the co-author chose.

The rule does not use the sync root. Possibly the user shares a different folder of the same sync account with different persons. The default location in a cloud folder is `app_data` (Section 11.1). Thus rule 6 applies only after the user selected the project folder for the store.

Security rules. A project can come from a different person through a sync folder. A bad link could copy a secret file of the user into the history store. The backend refuses a target in these cases:

- A part of the canonical path starts with a dot.
- The extension is not on the list of FORMAT.md, Section 12.2, for the field `file` and for the field `source.script`.
- For `source_data`, the name agrees with a pattern of the list below (case ignored).

Patterns of key files and password files:

```
id_rsa* id_dsa* id_ecdsa* id_ed25519* *.pem *.key *.p12 *.pfx *.jks *.keystore *.kdbx *.gpg *.asc credentials* *.netrc *.pgpass *.env *secret* *password* *token*
```
- The canonical path is in the application data folder.

The Rust agent adds these rules to `docs/SECURITY.md`.

### 5.5 Case and Unicode names

- At open, the backend tests the case rule of the volume. It reads the metadata of `PANELSCRIBE.YAML`. If the metadata exists and the root list does not contain the exact name `PANELSCRIBE.YAML`, the volume ignores case.
- The folded form of a name is `to_lowercase()` of the name. On macOS, the backend first changes the name to NFC with `unicode-normalization`.
- APFS keeps the normalization of a name, but it finds a name in each normalization. NTFS and APFS ignore case by default. ext4 is exact.
- Windows can set the case rule for each folder. M1 tests only the root folder.

### 5.6 Change of the history location

`set_history_location(location)`:

1. Take the history gate. A read-only session gives `project.read_only`.
2. If the store is already at `location`, save the location in `settings.json` (this sets `locationDecided`). If `oldStore` has a value, do step 7 again. Stop here.
3. If the target folder exists, check its layout (Section 5.7) and open it. If the check or the open fails, rename it to `history-damaged-<time>` in the same parent folder. Report the path in `damagedStoreMovedTo`.
4. If the target folder exists now, merge into it:
   - Find the loose object files and the pack files (`.pack`, `.idx`, `.rev`) that only the source has. Copy each to a temporary name in the target, flush, then rename.
   - Then copy each reference in `refs/panelscribe/` that the target does not have. A snapshot ID contains 8 random digits. Thus two stores never have different snapshots with the same ID.
   - Flush each changed folder.
5. If the target folder does not exist, copy the store to a temporary folder in the parent of the target. Its name is `history.panelscribe-move-<8 random hexadecimal digits>`. Flush each file and each folder. Then rename the temporary folder to the target name.
6. Save the new location in `settings.json`, and the path of the old store in `oldStore`. From this step, the new store is the store of the project.
   - Exception: if the old store is `.panelscribe/history/` and the project is in a cloud folder, do not write `oldStore`. That store can also be the store of a different person who shares the folder. A removal would go to the computer of that person and remove the snapshots there. The old store stays. The user can remove it.
7. Remove the old store folder, then clear `oldStore`. On Windows, if a different program holds a file, try again after a delay. If the removal still fails, log the problem and keep `oldStore`. The next open and the next change of the location try again.
8. Open the new store. Send `historyChanged` with the reason `location`.

A crash before step 6 leaves the old store active and complete. A crash after step 6 leaves the new store active and complete. A crash in step 4 leaves a target with more objects and references, but no reference points to a missing object. The two locations are often on different volumes. Thus the procedure copies and does not rename the store.

The merge in step 4 replaces the folder `history-old-<time>` of the first design. Thus a store with snapshots never moves to a folder that the application does not show.

At each open with write access, the backend removes these left-overs. It never follows a link.

- A folder `history.panelscribe-move-*` in `.panelscribe/` or in `<appdata>/projects/<project_id>/`: the copy of an interrupted step 5.
- The folder in `oldStore`, if `settings.json` has this field. Step 6 wrote it after all snapshots of that store were in the new store. The backend clears the field after the removal. If the removal fails, the field stays.
- In a cloud folder, the age rule of Section 11.1, step 8, applies to the `history.panelscribe-move-*` folders in `.panelscribe/`.

The backend never removes a store only because the settings give the other location. In a cloud folder with the location `app_data`, the store in `.panelscribe/history/` can belong to a different person who shares the folder.

The backend removes the folder in `oldStore` only if it is the store of the location that is not active. Thus a damaged `settings.json` cannot remove the active store. In a cloud folder, `.panelscribe/history/` is never an old store. For other values, the backend clears the field and removes nothing.

`oldStore` contains the display text of the path. On Windows, this text has no `\\?\` prefix, but the path below the canonical root has it. Thus the backend compares the display text of the store path with `oldStore`. It does not compare the two paths, because Rust gives two different prefixes for them.

### 5.7 Trust of `.panelscribe/` and of the store

A project folder can come from a different person, for example through Dropbox. Thus the backend does not trust its `.panelscribe/` folder. The backend applies these rules.

**Links.** At each open with write access, the backend reads the metadata (`symlink_metadata`) of `.panelscribe`, `.panelscribe/history`, `.panelscribe/trash` and `.panelscribe/restored`.

- If one of them is a symbolic link, a junction or a file, the backend renames it to `<name>-damaged-<time>` in the same folder. The rename moves only the link, not its target. Then the backend makes a real folder.
- Each later access in `.panelscribe/` uses `symlink_metadata` and refuses a link. For example, a trash entry folder that is a link is not an entry.

**Store layout.** `check_store_layout(dir)` runs before each open of a store and before each prune. It refuses the store in these cases:

- `dir`, `dir/objects`, `dir/refs` or a folder below them is a symbolic link or a junction.
- One of these files or folders exists: `dir/commondir`, `dir/gitdir`, `dir/objects/info/alternates`, `dir/objects/info/http-alternates`, `dir/worktrees`.
- A file below `objects/` or `refs/` is a symbolic link.

If the check refuses a store, the backend moves it to `history-damaged-<time>` and makes a new store. It reports the path in `damagedStoreMovedTo`.

**Configuration.** After the check, `open_or_create` writes the `config` file of the store with an atomic write. The file has this fixed content:

```ini
[core]
	repositoryformatversion = 0
	bare = true
	filemode = false
	logallrefupdates = false
```

Thus `include.path`, `core.worktree`, `extensions.*` and all other keys of a different person have no effect.

**Ref names.** The list of snapshots uses only references with the form `refs/panelscribe/snapshots/<id>` or `refs/panelscribe/milestones/<id>`. The ID must agree with the ID pattern of FORMAT.md, Section 12. The backend ignores and logs each other reference, and each reference that `gix` cannot read. It does not stop the list. A sync program can make a file such as `<id> (Ada's conflicted copy 2026-12-14)` in `refs/`.

**Text from the store.** The backend reads text from the store only up to a limit. The limit is 64 KiB for a commit message, 100 characters for a milestone name and 16 MiB for `snapshot.json`. A longer value makes that snapshot damaged. The list leaves it out and logs it.

**Trash entries.** `restore_from_trash` reads `originalPath` from `entry.json`. It applies the rules of Section 7.5 for `.git` and `.panelscribe`, and the check of the canonical path, to that path. It applies the Windows name rules to each new part. A path that breaks a rule gives `trash.not_found`. Thus a crafted entry cannot write to `.git/hooks/` or outside the project. The rule for hidden names does not apply, because a restore can move a hidden file to the trash. The entry folder and `content/<name>` must not be links.

## 6. Retention and prune

### 6.1 Clock

All rules use `Clock::now()`. Tests use `ManualClock`. No rule reads the system time directly.

### 6.2 `plan_retention`

`plan_retention(items, pinned, now)` is a pure function. It gives the IDs to keep and the IDs to remove.

1. Keep all milestones and each snapshot in `pinned`.
2. Sort the other snapshots from newest to oldest by `created_at`. If two times are equal, the larger ID is newer.
3. Keep the newest snapshot.
4. For each other snapshot, calculate `age = now - created_at`. A negative age counts as 0.
   - If `age` is 24 h or less, keep it.
   - If the kind starts with `before-` and `age` is 7 days or less, keep it.
   - If `age` is 7 days or less, keep it only if no newer snapshot has the same hour number.
   - Else, keep it only if no newer snapshot has the same day number.

The hour number is `floor(created_at_ms / 3,600,000)`. The day number is `floor(created_at_ms / 86,400,000)`. Both use UTC. Each day contains exactly 24 hour numbers. This is necessary for the third property below.
"Newer snapshot" means each newer snapshot that is not a milestone, kept or not.

The rule for `before-*` kinds has this reason. A `before-restore` snapshot holds the state before a restore. The next automatic snapshot in the same hour holds the restored state. With only the hour rule, the retention removes the state before the restore after 24 h.

`pinned` contains the `snapshotId` of `bulk-change.json`, if the file exists. Thus the snapshot that the interrupted-change dialog offers stays until the user answers. The session gives the set to each call.

Properties that the tests check:

- The function keeps each milestone, each pinned snapshot and the newest snapshot.
- The function is idempotent: `plan(keep(plan(x)))` removes nothing.
- For a fixed `pinned` set, the result does not depend on the steps. Hourly applications from a start time give the same set as one application at the end.
- No two kept snapshots older than 7 days have the same day number, except pinned snapshots.

Example with `now = 2026-12-14T12:00:00Z`:

| Snapshot | Age | Result |
|---|---|---|
| 12-14 11:50 auto | 10 min | keep (newest) |
| 12-13 13:10 auto | 22 h 50 min | keep (24 h) |
| 12-13 10:40 auto | 25 h 20 min | keep (newest in hour 10 of 12-13) |
| 12-13 10:05 auto | 25 h 55 min | remove (12-13 10:40 is newer and in the same hour) |
| 12-10 15:20 before-restore | 3 days 20 h | keep (`before-*`, 7 days or less) |
| 12-10 15:05 auto | 3 days 21 h | remove (12-10 15:20 is newer and in the same hour) |
| 12-05 09:00 auto | 9 days 3 h | keep (newest of 12-05) |
| 12-05 08:00 before-export | 9 days 4 h | remove (12-05 09:00 is newer on the same day) |
| 11-01 08:00 milestone | 43 days | keep (milestone) |

### 6.3 Prune

The prune removes loose objects that no reference uses. It does not start the `git` program.

1. Hold the history gate. Run `check_store_layout` (Section 5.7). If it refuses the store, stop.
2. Mark: start at each reference in `refs/` and at `HEAD` if it resolves. Follow commit parents, trees and blobs. Collect all object IDs.
3. If an object is missing during the mark, stop. Remove nothing. Log the problem. A sync program can copy a reference before its objects.
4. Sweep: examine each file `objects/[0-9a-f]{2}/[0-9a-f]{38}`. Remove it if the mark does not contain its ID and the file is older than the grace time.
5. Also remove each file `objects/.tmp*` and each file `refs/**/*.lock` that is older than the grace time. A crash during a `gix` write leaves such files.
6. Never change files in `objects/pack/` or `objects/info/`. Never follow a link. Skip each entry that is not a regular file.

The age of a file is `now` minus the later of two times. The first time is the modification time. The second time is the change time (`ctime`) on Unix or the creation time on Windows. A sync program keeps the modification time of the other computer. But the change time or the creation time is the time of the copy to this computer. Thus an object that arrived from a different computer one minute ago is not old.

The grace time is 10 min for a store outside a cloud folder. It is 14 days for a store in a cloud folder (location `project` and `cloud` not `null`). The reason is that a sync program can copy the objects of a new snapshot from a different computer hours or days before its reference.

The backend never writes pack files. If a user runs `git gc` in the store, the pack files stay.

### 6.4 When retention and prune run

- `tick` runs retention if `settings.lastRetentionAt` is missing, more than 1 h before now, or after now. A time after now occurs if the user set the clock back.
- If retention removed one or more references, `tick` runs the prune. It runs the prune at most one time each hour (`settings.lastPruneAt`, with the same rule for a time after now).
- `tick` never runs during a change of many files.

## 7. Writes, the recovery log and the stop-during-write test

### 7.1 `write_project_file`

1. Resolve the path with `resolve_frontend_path` (Section 7.5).
2. If the file does not exist, check the Windows name rules for the full relative path. A file that exists keeps its name, also if the name breaks the rules.
3. Check the size (64 MiB). Check the session access.
4. Take the file-state lock.
5. Read the current state of the file (hash or absent). Check the condition. If it is false, give `file.conflict`.
6. Register `Expected::File(hash of the new text)` in `OwnWrites`.
7. Call `atomic_write`.
8. Append a `saved` frame and flush it. If no edit is pending, write a log with only the header.
9. Set the time of the first change if it is empty (Section 11.4).

The time between step 5 and step 7 is short, but a different program can write in this time. A later watcher event then shows the change.

### 7.2 Recovery log

FORMAT.md, Section 13.4, gives the frame format and the rules. More rules:

- The backend flushes after each frame, also after a `saved` frame. The first design did not flush a `saved` frame. Then a power loss could remove the `saved` frame of a text that is newer than the last `edit` frame. The next open would then offer the older text as a recovered edit.
- The new log after a compaction replaces the old log with an atomic rename. The `RecoveryLog` must close its append handle before the rename and open the new file after it. On Unix, an old handle writes to the removed file. Thus the log would not contain the records.
- `record_edit` refuses a text larger than 64 MiB with `error.file_too_large`.
- The session keeps a map from the path to the last edit ID. A `saved` frame or a `discarded` frame removes the path from the map.
- `keep_recovered_edits`: take a `before-restore` snapshot one time. Then write each kept text with the condition `any`. Then append `saved` frames.
- `discard_recovered_edits`: append `discarded` frames. The files do not change.
- The text preview in `RecoveredEdit` has the first 300 characters of the text.
- The editor sends `record_edit` at most one time in 500 ms for each file (M3).

### 7.3 Stop-during-write test

The helper program `crates/backend/src/bin/panelscribe-test-helper.rs` has these subcommands:

| Subcommand | Arguments | Work |
|---|---|---|
| `write-loop` | `<appdata> <root> <file> <rounds>` | For k = 1, 2 and so on: `record_edit` with content k, then `write_project_file` with content k. |
| `all-operations` | `<appdata> <root>` | Opens the project and runs each session operation one time (Section 14, R18). |
| `snapshot-loop` | `<appdata> <root>` | Takes snapshots of the kinds `auto` and `milestone` with no pause. |
| `restore` | `<appdata> <root> <snapshotId>` | Restores one snapshot. |

Content k is 1 MiB: the line `version k` and filler bytes that depend on k.
The test finds the helper with `env!("CARGO_BIN_EXE_panelscribe-test-helper")`.

`crates/backend/tests/stop_during_write.rs`:

1. Make a project in a temporary folder. Write content 0 to the file. Start `write-loop`.
2. Wait a random time from 5 ms to 80 ms. Use a fixed seed and print it. Then stop the process with `Child::kill`. Then call `Child::wait`.
3. Read the file. It must be equal to content k_file for one k_file (0 or more). A mix of two contents is a failure.
4. Open the session. The open must give `read_write` access. It can wait for `session.lock` (Section 4.3). After the open, the folder contains no `.panelscribe-tmp-*` file.
5. The recovery log gives k_log, the content of the newest pending edit, or k_file if no edit is pending. The test checks `k_file <= k_log <= k_file + 1`.
6. If an edit is pending, its text is equal to content k_file + 1.
7. Do steps 1 to 6 for 50 rounds.

The random time includes each step of the loop: the `edit` frame, the atomic write, the `saved` frame and the compaction of the log. Thus the test also stops the process during a compaction.

`Child::kill` sends SIGKILL on Unix and calls `TerminateProcess` on Windows. Thus the test runs on all three CI systems. It does not cut the power. A power loss test is out of scope. The fsync rules are the protection for that case.

### 7.4 Test of the user `.git` folder

The helper program `all-operations` runs with these environment variables. Each variable points to the user repository or to a test home folder:

```
GIT_DIR=<root>/.git
GIT_WORK_TREE=<root>
GIT_OBJECT_DIRECTORY=<root>/.git/objects
GIT_INDEX_FILE=<root>/.git/index
GIT_CONFIG_GLOBAL=<home>/.gitconfig
GIT_CONFIG_SYSTEM=<home>/gitconfig-system
HOME=<home>
```

The `.gitconfig` of the test home sets `core.hooksPath`, `init.templateDir` and `core.fsmonitor`. The test sets the variables only for the child process, because `std::env::set_var` is `unsafe` in edition 2024.
`all-operations` runs these operations:

- Open, write, record an edit, make a folder and close.
- Delete to the trash and restore from the trash.
- Snapshot, milestone, list and restore.
- Retention and prune.
- Move the history store to `app_data` and back to the project.

R18 runs `all-operations` three times, each time on a new copy of the project:

1. A normal project.
2. A project with a crafted store: `.panelscribe/history/commondir` contains `../../.git`, and `objects/info/alternates` contains `../../../.git/objects`.
3. A project with links (Unix: symbolic links; Windows: junctions): `.panelscribe/history` points to `../.git`, and `notes` points to `.git`. The helper also tries `write_project_file` with `notes/config` and `notes/hooks/post-checkout`. Each try must give `path.reserved`.

The `.git` folder of the user must not change in each run. Thus the repository of the user gets no new object and no new reference, for example in `refs/panelscribe/`.

### 7.5 Frontend paths

Each command that takes a relative path from the frontend uses `resolve_frontend_path`. These rules apply. A refusal gives `path.reserved`.

1. **Input.** Split the path at `/` and `\`. Before the comparison, remove the dots and spaces at the end of each part. Windows ignores them (`.git.` and `.git ` are `.git`). Compare without case.
   - Refuse a part `.git` at each level, with the key `error.path_reserved`.
   - Refuse a part with the form `git~<digits>` at each level. It is the Windows short name (8.3 name) of `.git`.
   - Refuse a first part `.panelscribe`, or a first part with the form `panels~<digits>`, with the key `error.path_reserved`.
   - Refuse each other part that starts with a dot, with the key `error.path_hidden`. The project format has no hidden files (FORMAT.md, Section 2), and the validation ignores them. Without this rule, a script in the WebView could write a file such as `.vscode/tasks.json` or `.envrc`. Other programs run such files when the user opens the folder.
2. **Resolution.** Call `paths::resolve_in_project`. It refuses paths outside the root.
   - Before it reads the disk, `paths::split_relative` examines the parts in their sequence. An absolute path, a drive prefix (`C:x`) and a `..` part above the root give `path.outside_project`.
   - On Windows, a part with a character of Section 10, rule 2, gives `path.invalid_name` first. No Windows file has such a name. Without this rule, Windows reads `a:b.md` as a drive-relative path and `a.md:x` as an NTFS stream.
   - Linux and macOS accept these characters. There, the Windows rules apply only to a new name (Section 10). Thus `notes/a:b.md` as a new name gives `path.invalid_name` on all systems.
   - `normalize_relative` applies the same rules. Thus a command that joins a normal path to the root, for example `delete_to_trash`, never joins a drive-relative path.
3. **Canonical path.** Take the canonical result relative to the canonical root. Apply rule 1 again to its parts. This rule finds a link in the project that points to `.git` or `.panelscribe`, for example `notes` → `.git`. On Windows, `canonicalize` gives the long names and the stored case. On macOS, `realpath` gives the stored name of each existing part. The CI tests of R19 run on all three systems.

`list_project_dir` lists the root with the names `.git`, `.panelscribe` and other hidden names, because `validateProjectFolder` must skip them. The backend refuses a list of a hidden folder.

The backend also checks each ID argument from the frontend before it uses the ID. A snapshot ID and a trash entry ID must agree with the ID pattern of FORMAT.md, Section 12. An edit ID has 16 lowercase hexadecimal digits. An ID with a different form gives the "not found" error of the command. Thus an argument such as `../../x` never becomes a part of a path or of a reference name.

## 8. Watcher

- Use `notify_debouncer_full::new_debouncer_opt` with the cache `NoCache` on all systems. The handler does not use rename pairs, because it reads the disk state after the debounce. `FileIdMap` would walk each watched folder at the start, also `.git/objects`.
- The notify configuration is `notify::Config::default().with_follow_symlinks(false).with_event_kinds(EventKindMask::CORE | EventKindMask::ACCESS_CLOSE)`. `ACCESS_CLOSE` gives the event after the last write of a file. The default of the debouncer has only `CORE`.
- The debounce time is 200 ms. The tick is 50 ms. A Linux test measured approximately 201 ms from the write to the event.
- The handler keeps `Create`, `Remove`, `Modify(Data | Name | Any | Other)` and `Access(Close(Write))` events. It ignores `Modify(Metadata)` and other `Access` events.
- The handler removes paths that `is_excluded` refuses, and paths in `.panelscribe/`, `.git/` and `exports/`.
- For each path, it reads the metadata (`symlink_metadata`) after the debounce:
  - A file that exists: hash it if it is 64 MiB or less and not a cloud placeholder (Section 5.1). The change is `created` if the session did not know the path, else `modified`.
  - If a different program holds the file and the read fails, try again after 250 ms, then after 500 ms. Then send the change with `contentHash: null`. Do not wait for a later event, because a later event possibly does not come. The watcher thread does not sleep for the retry. It keeps the path in a queue and continues with the other events. Thus many locked files do not delay the changes of other files.
  - A path that does not exist: the change is `removed`. For a known folder, also send `removed` for each known path in it.
  - A new folder: send `created` for the folder. Walk it and send `created` for each file in it. If it has more than 10,000 entries, send `rescan`.

Watch layout. A recursive watch on the root would also watch `.git/` and `.panelscribe/history/`. Each snapshot writes hundreds of object files there. On Linux, each folder in them uses an inotify watch. On Windows, the events of a snapshot can fill the 64 KiB buffer of `ReadDirectoryChangesW`. Then notify gives the rescan flag, and the frontend loads the full project again after each snapshot. Thus:

| System | Watches |
|---|---|
| Linux, Windows | One watch on the root with `RecursiveMode::NonRecursive`. One recursive watch for each folder at the root, except `.git`, `.panelscribe`, `exports` and the names of FORMAT.md, Section 12.4. A new folder at the root gets a recursive watch. A removed folder loses its watch. Use `Watcher::update_paths` for the changes. |
| macOS | One recursive watch on the root. FSEvents has one stream for each watch, with no cost for each folder. The handler removes the events in the excluded folders. |

On Windows, an open watch handle on a folder can stop a rename of that folder. Thus the backend removes the watch of a folder at the root before it moves that folder to the trash or renames it. It adds the watch again if the folder exists after the operation.

The watcher also runs in a read-only session. In a session with the reason `project_file_invalid`, `format_too_new`, `format_needs_migration` or `locked_by_other_process`, a change of `panelscribe.yaml` is important. The frontend then opens the project again (Section 13.1).
- On a volume that ignores case, read the folder list. Use the exact name from the list. A case-only rename gives `removed` for the old name and `created` for the new name.
- `OwnWrites`: the backend registers each own write before it writes. An entry stays for 5 s. A later event is the own write if the state on the disk is the expected state. Then the handler does not send it. The handler does not remove an entry after one event, because one write can cause many events.
- A folder that the backend moves to the trash has a prefix entry. An event in that folder is an own write only if the path does not exist on the disk. Assume that a different program makes a new folder with the same name in the next 5 s and writes a file into it. That file still gives an event.
- An event with the rescan flag, or an error from `notify`, gives `rescan`. If the watcher stops, the session sends `watcherFailed`. A rescan flag with only paths in excluded folders (for example `.git` or `.panelscribe/history` on macOS) does not give `rescan`.
- The handler sends one `filesChanged` event for each debounce batch. If the set of conflict copies changes, it also sends `conflictCopies`.
- A change from a different program sets the time of the first change (Section 11.4).

Platform notes:

| System | Back end | Notes |
|---|---|---|
| macOS | FSEvents | Events can name a path with a different case. The folder list gives the correct name. |
| Windows | `ReadDirectoryChangesW` | A full buffer (64 KiB for each watch in notify 9.0.0) gives the rescan flag. A sync program can hold a file. Then the hash read fails. The handler tries again two times (see above). |
| Linux | inotify | The limit of watches (`max_user_watches`) can stop the watcher. Then the session sends `watcherFailed`. A file that a program writes in a new folder before the watch of that folder exists gives no event. The walk of each new folder finds such files. |

The latency budget: less than 300 ms in the backend, less than 1 s from the disk to the screen.

## 9. Cloud folders and conflict copies

### 9.1 Cloud detection

`detect_cloud` is a pure function of the canonical root, a `CloudContext` and an `FsProbe`. Tests give their own `FsProbe`. The rules, in this order:

1. Markers. For the root and each parent folder, from the root up:
   - A file `.dropbox`: Dropbox. The sync root is this folder. A folder `.dropbox` is not a marker: the Dropbox program keeps its configuration in `~/.dropbox/` on Linux and macOS. Rule 3 reads that folder.
   - A folder `.stfolder`: Syncthing.
   - A file `.sync_*.db`, `._sync_*.db` or `.owncloudsync.log`: Nextcloud.
   - A file `.megaignore` (MEGA), a folder `.SynologyWorkingDirectory` (Synology Drive) or a folder `.seafile-data` (Seafile): `other`.
2. macOS paths (home is `~`):
   - `~/Library/CloudStorage/<name>/`: Dropbox for `Dropbox*`, OneDrive for `OneDrive*`, Google Drive for `GoogleDrive*`, Box for `Box*`, else `other`.
   - `~/Library/Mobile Documents/<container>/`: iCloud Drive.
   - `~/Desktop/` or `~/Documents/` if `~/Library/Mobile Documents/com~apple~CloudDocs/Desktop` (or `Documents`) exists: iCloud Drive. The sync root is `~/Desktop` or `~/Documents`. UNVERIFIED.
   - `/Volumes/GoogleDrive*/`: Google Drive.
3. Dropbox configuration. Read `info.json` from `~/.dropbox/`, `%APPDATA%\Dropbox\` and `%LOCALAPPDATA%\Dropbox\`. Each `path` value in it is a sync root.
4. Windows environment variables `OneDrive`, `OneDriveConsumer` and `OneDriveCommercial`: OneDrive.
5. Google Drive on Windows: the first folder below a drive root is `My Drive`, `Shared drives` or `Other computers`. Also `%USERPROFILE%\My Drive`.
6. Linux: a path that contains `/gvfs/google-drive:`. Google Drive.
7. Names in the home folder: `~/Dropbox`, `~/Dropbox (*)`, `~/OneDrive`, `~/OneDrive - *`, `~/Google Drive`, `~/My Drive`, `~/iCloudDrive`, `~/Nextcloud`, `~/Box`, `~/Box Sync`. These names give `other`: `~/pCloudDrive`, `~/pCloud Drive`, `~/MEGA`, `~/MEGAsync`, `~/Tresors` (Tresorit), `~/Proton Drive`, `~/Seafile`, `~/SynologyDrive` and `~/Insync`.

The result has the provider and the sync root. The first rule that agrees gives the result. Compare paths after `canonicalize`, with the case rule of the volume.

### 9.2 Test cases for cloud detection

The Rust agent puts these cases in `crates/backend/tests/data/cloud-cases.json`. `exists` lists paths that the test `FsProbe` knows. A path that ends with `/` is a folder.

```json
[
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/Dropbox/.dropbox"], "root": "/home/ada/Dropbox/papers/x", "provider": "dropbox", "syncRoot": "/home/ada/Dropbox" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/data/sync/.stfolder/"], "root": "/data/sync/papers/x", "provider": "syncthing", "syncRoot": "/data/sync" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/cloud/._sync_a1b2c3.db"], "root": "/home/ada/cloud/x", "provider": "nextcloud", "syncRoot": "/home/ada/cloud" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/cloud/.owncloudsync.log"], "root": "/home/ada/cloud/x", "provider": "nextcloud", "syncRoot": "/home/ada/cloud" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": [], "root": "/home/ada/papers/x", "provider": null, "syncRoot": null },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/.dropbox/info.json"], "files": { "/home/ada/.dropbox/info.json": "{\"personal\":{\"path\":\"/srv/db\"}}" }, "root": "/srv/db/x", "provider": "dropbox", "syncRoot": "/srv/db" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": [], "root": "/run/user/1000/gvfs/google-drive:host=example.com,user=ada/x", "provider": "google_drive", "syncRoot": "/run/user/1000/gvfs/google-drive:host=example.com,user=ada" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/OneDrive/"], "root": "/home/ada/OneDrive/x", "provider": "onedrive", "syncRoot": "/home/ada/OneDrive" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Library/CloudStorage/Dropbox/x", "provider": "dropbox", "syncRoot": "/Users/ada/Library/CloudStorage/Dropbox" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Library/CloudStorage/OneDrive-Personal/x", "provider": "onedrive", "syncRoot": "/Users/ada/Library/CloudStorage/OneDrive-Personal" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Library/CloudStorage/GoogleDrive-ada@example.com/My Drive/x", "provider": "google_drive", "syncRoot": "/Users/ada/Library/CloudStorage/GoogleDrive-ada@example.com" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Library/CloudStorage/Box-Box/x", "provider": "box", "syncRoot": "/Users/ada/Library/CloudStorage/Box-Box" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Library/CloudStorage/pCloudDrive/x", "provider": "other", "syncRoot": "/Users/ada/Library/CloudStorage/pCloudDrive" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Library/Mobile Documents/com~apple~CloudDocs/x", "provider": "icloud_drive", "syncRoot": "/Users/ada/Library/Mobile Documents/com~apple~CloudDocs" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": ["/Users/ada/Library/Mobile Documents/com~apple~CloudDocs/Documents"], "root": "/Users/ada/Documents/x", "provider": "icloud_drive", "syncRoot": "/Users/ada/Documents" },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": [], "root": "/Users/ada/Documents/x", "provider": null, "syncRoot": null },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": { "OneDrive": "C:\\Users\\Ada\\OneDrive" }, "exists": [], "root": "C:\\Users\\Ada\\OneDrive\\x", "provider": "onedrive", "syncRoot": "C:\\Users\\Ada\\OneDrive" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": { "OneDriveCommercial": "C:\\Users\\Ada\\OneDrive - Example Org" }, "exists": [], "root": "C:\\Users\\Ada\\OneDrive - Example Org\\x", "provider": "onedrive", "syncRoot": "C:\\Users\\Ada\\OneDrive - Example Org" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": {}, "exists": [], "root": "G:\\My Drive\\x", "provider": "google_drive", "syncRoot": "G:\\My Drive" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": {}, "exists": [], "root": "C:\\Users\\Ada\\iCloudDrive\\x", "provider": "icloud_drive", "syncRoot": "C:\\Users\\Ada\\iCloudDrive" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": { "APPDATA": "C:\\Users\\Ada\\AppData\\Roaming" }, "exists": ["C:\\Users\\Ada\\AppData\\Roaming\\Dropbox\\info.json"], "files": { "C:\\Users\\Ada\\AppData\\Roaming\\Dropbox\\info.json": "{\"business\":{\"path\":\"D:\\\\Dropbox (Example)\"}}" }, "root": "D:\\Dropbox (Example)\\x", "provider": "dropbox", "syncRoot": "D:\\Dropbox (Example)" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": {}, "exists": [], "root": "C:\\Users\\Ada\\Documents\\x", "provider": null, "syncRoot": null },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/.dropbox/", "/home/ada/.dropbox/info.json"], "files": { "/home/ada/.dropbox/info.json": "{\"personal\":{\"path\":\"/home/ada/Dropbox\"}}" }, "root": "/home/ada/papers/x", "provider": null, "syncRoot": null },
  { "os": "macos", "home": "/Users/ada", "env": {}, "exists": ["/Users/ada/.dropbox/"], "root": "/Users/ada/papers/x", "provider": null, "syncRoot": null },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/work/.megaignore"], "root": "/home/ada/work/papers/x", "provider": "other", "syncRoot": "/home/ada/work" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": {}, "exists": ["D:\\Drive\\.SynologyWorkingDirectory\\"], "root": "D:\\Drive\\papers\\x", "provider": "other", "syncRoot": "D:\\Drive" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": ["/home/ada/Seafile/.seafile-data/"], "root": "/home/ada/Seafile/lab/x", "provider": "other", "syncRoot": "/home/ada/Seafile" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": [], "root": "/home/ada/pCloudDrive/x", "provider": "other", "syncRoot": "/home/ada/pCloudDrive" },
  { "os": "windows", "home": "C:\\Users\\Ada", "env": {}, "exists": [], "root": "C:\\Users\\Ada\\Proton Drive\\ada\\x", "provider": "other", "syncRoot": "C:\\Users\\Ada\\Proton Drive" },
  { "os": "linux", "home": "/home/ada", "env": {}, "exists": [], "root": "/home/ada/Insync/ada@example.com/x", "provider": "other", "syncRoot": "/home/ada/Insync" }
]
```

`detect_cloud` takes the system from `CloudContext.os`, not from the build target. It reads the paths as text with the rules of that system: separators, drive letters, the prefix `\\?\` and case. Thus all cases run on all CI systems, also the `windows` cases on Linux. The test prints the number of cases that it ran.

### 9.3 Conflict copies

The backend scans the project folder at open, and the watcher scans new names. Each match becomes a `ConflictCopy`. The frontend shows it as a warning. The scan never changes a file.

| Pattern | Name form | Condition |
|---|---|---|
| `dropbox_conflicted_copy` | `name (<text>conflicted copy<text>).ext` | always |
| `dropbox_case_conflict` | `name (Case Conflict).ext`, `name (Case Conflict 2).ext` | always; UNVERIFIED |
| `dropbox_unicode_conflict` | `name (Unicode Encoding Conflict).ext` | always; UNVERIFIED |
| `nextcloud_conflicted_copy` | `name (conflicted copy YYYY-MM-DD HHMMSS).ext` | always |
| `owncloud_conflict` | `name_conflict-YYYYMMDD-HHMMSS.ext` | always |
| `syncthing_conflict` | `name.sync-conflict-YYYYMMDD-HHMMSS-<ID>.ext` | always |
| `onedrive_computer_name` | `name-<COMPUTER>.ext` | provider OneDrive, the original exists, and the suffix is `%COMPUTERNAME%` or agrees with `(DESKTOP\|LAPTOP)-[A-Z0-9]{7,8}` |
| `google_drive_conflict` | `[Conflict] name.ext` | provider Google Drive; UNVERIFIED |
| `google_drive_numbered` | `name (n).ext` | provider Google Drive and the original exists; UNVERIFIED |
| `icloud_numbered` | `name n.ext` with n of 2 or more | provider iCloud Drive and the original exists |

The rule for `nextcloud_conflicted_copy` comes before the rule for `dropbox_conflicted_copy`. The original name is the name with no conflict text. `originalPath` is the original name in the same folder.

Test cases (`crates/backend/tests/data/conflict-cases.json`):

```json
[
  { "name": "growth (Ada's conflicted copy 2026-12-14).md", "provider": "dropbox", "pattern": "dropbox_conflicted_copy", "original": "growth.md" },
  { "name": "growth (conflicted copy 2026-12-14).md", "provider": null, "pattern": "dropbox_conflicted_copy", "original": "growth.md" },
  { "name": "growth (Case Conflict).md", "provider": "dropbox", "pattern": "dropbox_case_conflict", "original": "growth.md" },
  { "name": "growth (Case Conflict 2).md", "provider": "dropbox", "pattern": "dropbox_case_conflict", "original": "growth.md" },
  { "name": "growth (Unicode Encoding Conflict).md", "provider": "dropbox", "pattern": "dropbox_unicode_conflict", "original": "growth.md" },
  { "name": "growth (conflicted copy 2018-04-10 093612).md", "provider": "nextcloud", "pattern": "nextcloud_conflicted_copy", "original": "growth.md" },
  { "name": "growth_conflict-20160101-153110.md", "provider": null, "pattern": "owncloud_conflict", "original": "growth.md" },
  { "name": "growth.sync-conflict-20261214-093000-ABCDEFG.md", "provider": "syncthing", "pattern": "syncthing_conflict", "original": "growth.md" },
  { "name": "figure.sync-conflict-20261214-093000-ABCDEFG.yaml", "provider": null, "pattern": "syncthing_conflict", "original": "figure.yaml" },
  { "name": "growth-DESKTOP-AB12CD3.md", "provider": "onedrive", "originalExists": true, "pattern": "onedrive_computer_name", "original": "growth.md" },
  { "name": "growth-DESKTOP-AB12CD3.md", "provider": "onedrive", "originalExists": false, "pattern": null },
  { "name": "growth-DESKTOP-AB12CD3.md", "provider": "dropbox", "originalExists": true, "pattern": null },
  { "name": "growth-LAB1.md", "provider": "onedrive", "computerName": "LAB1", "originalExists": true, "pattern": "onedrive_computer_name", "original": "growth.md" },
  { "name": "[Conflict] growth.md", "provider": "google_drive", "pattern": "google_drive_conflict", "original": "growth.md" },
  { "name": "growth (1).md", "provider": "google_drive", "originalExists": true, "pattern": "google_drive_numbered", "original": "growth.md" },
  { "name": "growth (1).md", "provider": null, "originalExists": true, "pattern": null },
  { "name": "growth 2.md", "provider": "icloud_drive", "originalExists": true, "pattern": "icloud_numbered", "original": "growth.md" },
  { "name": "growth 1.md", "provider": "icloud_drive", "originalExists": true, "pattern": null },
  { "name": "growth 2.md", "provider": "dropbox", "originalExists": true, "pattern": null },
  { "name": "x-up.md", "provider": "dropbox", "pattern": null },
  { "name": "conflict.md", "provider": null, "pattern": null }
]
```

## 10. Windows names

`names.rs` and the TypeScript core use the same rules. The shared file `crates/backend/tests/data/windows-name-cases.json` has the test cases. The Rust tests and `packages/core/test` read it.

Rules for one name (one part of a path):

1. Device names, with or without an extension (case ignored). The device names are `CON`, `PRN`, `AUX`, `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9`, `COM¹`, `COM²`, `COM³`, `LPT¹`, `LPT²`, `LPT³`, `CONIN$`, `CONOUT$`. The part before the first dot is the device name.
2. The characters `< > : " / \ | ? *` and the control characters U+0000 to U+001F.
3. A name that ends with a dot or a space.
4. A name with more than 255 UTF-16 code units.

Rule for a relative path: more than 200 UTF-16 code units. This leaves space for a project folder path in the 260-character limit of many Windows programs.

The backend refuses a new name that breaks a rule (`path.invalid_name`). On Windows, rule 2 also applies to each part of each frontend path, before the resolution (Section 7.5, rule 2). The TypeScript check (`validateProjectFolder`) gives a warning for each project file with such a name. The problem code is `name.windows`. The message keys are the keys of `IPC.md`, Section 9.2.

```json
{
  "names": [
    { "name": "growth.md", "problem": null },
    { "name": "con", "problem": "windows_reserved" },
    { "name": "CON", "problem": "windows_reserved" },
    { "name": "con.txt", "problem": "windows_reserved" },
    { "name": "Nul.tar.gz", "problem": "windows_reserved" },
    { "name": "com0", "problem": "windows_reserved" },
    { "name": "COM9.md", "problem": "windows_reserved" },
    { "name": "lpt¹", "problem": "windows_reserved" },
    { "name": "CONIN$", "problem": "windows_reserved" },
    { "name": "conout$.log", "problem": "windows_reserved" },
    { "name": "console.md", "problem": null },
    { "name": "con-figure", "problem": null },
    { "name": "auxiliary.md", "problem": null },
    { "name": "com10", "problem": null },
    { "name": "lpt", "problem": null },
    { "name": "a<b.md", "problem": "invalid_character", "character": "<" },
    { "name": "a>b.md", "problem": "invalid_character", "character": ">" },
    { "name": "a:b.md", "problem": "invalid_character", "character": ":" },
    { "name": "a\"b.md", "problem": "invalid_character", "character": "\"" },
    { "name": "a|b.md", "problem": "invalid_character", "character": "|" },
    { "name": "a?b.md", "problem": "invalid_character", "character": "?" },
    { "name": "a*b.md", "problem": "invalid_character", "character": "*" },
    { "name": "a\u0001b.md", "problem": "invalid_character", "character": "\u0001" },
    { "name": "a\u001fb.md", "problem": "invalid_character", "character": "\u001f" },
    { "name": "notes.", "problem": "trailing_dot_or_space" },
    { "name": "notes ", "problem": "trailing_dot_or_space" },
    { "name": " notes", "problem": null },
    { "name": "Ünïcödé.md", "problem": null },
    { "repeat": "a", "count": 255, "problem": null },
    { "repeat": "a", "count": 256, "problem": "name_too_long" },
    { "repeat": "é", "count": 255, "problem": null },
    { "repeat": "😀", "count": 128, "problem": "name_too_long" }
  ],
  "paths": [
    { "repeatPart": "abcdefghi", "parts": 20, "problem": null },
    { "repeatPart": "abcdefghi", "parts": 21, "problem": "path_too_long" }
  ]
}
```

`repeat` makes a name with `count` copies of the text. `repeatPart` makes a path with `parts` copies of the part, separated by `/`. 20 parts of 9 characters and 19 separators give 199 code units. 21 parts give 209 code units.

The ID rule of M0 (`ids.rs`) does not contain `com0` and `lpt0`. Thus `com0` is a valid ID, but `create_project_folder` refuses it with `path.invalid_name`.

## 11. Session lifecycle

### 11.1 Open sequence

`SessionManager::open(root)`:

1. Make the root canonical. If a session has this root, give that session.
2. If `panelscribe.yaml` does not exist, give `project.file_missing`.
3. Read the head (1 MiB or less). If the YAML, `project_id` or `format_version` is not valid, open read-only with `project_file_invalid` and no history. Go to step 14.
   - `project_id` must agree with `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`. The backend uses it in the path `<appdata>/projects/<project_id>/`. Thus a value such as `../x` must never pass.
4. Apply the format gate. `TooNew` gives read-only with `format_too_new`. `NeedsMigration` gives read-only with `format_needs_migration`.
5. Find copies. Examine each other root in `settings.knownRoots`. The first root that exists and has the same `project_id` goes into `projectIdSharedWith`.
6. Take `session.lock` with `try_lock` and the retry of Section 4.3. If it fails, open read-only with `locked_by_other_process` and no history. Go to step 14.
7. Find the cloud folder (Section 9.1). Then find the history location:
   - A value in the settings wins.
   - Else, a cloud folder gives `app_data` with `locationDecided: false`. This is also true if `.panelscribe/history/` exists. That store can come from a different person, and two computers can write to it at the same time.
   - Else the location is `project`.
8. In a session with write access, check the links of `.panelscribe/` (Section 5.7). Remove each `.panelscribe-tmp-*` file in the project, at all levels, except in excluded folders. Do not remove `.panelscribe-case-*` files (Section 5.3). Remove the left-overs of Section 5.6.
   - In a cloud folder, remove only the left-overs that are older than 24 h. Use the age rule of Section 6.3. The sync program can show a temporary file of a different person who writes at this time. A removal would go back to that person and stop the write.
9. Test the case rule (Section 5.5).
10. Write `.panelscribe/.gitignore` if it is missing or different. Remove incomplete trash entries. In a cloud folder, remove only the incomplete entries that are older than 24 h. A sync program can send `entry.json` before the content of the entry.
11. Open the recovery log. Read `bulk-change.json`.
12. Open the history store (Section 5.7). If the layout check or the open fails, move the store to `history-damaged-<time>` in the same parent folder. Then make a new store. Set `damagedStoreMovedTo`.
13. Add the root to `knownRoots` and to the recent projects.
14. Scan for conflict copies. Start the watcher (Section 8). These two steps run in each session, also in a read-only session.
   - If the watcher cannot start, for example because of the inotify watch limit, the open continues. The session sends `watcherFailed` to each subscriber.
   - At a tick 60 s or more after the last failed start, the session tries to start the watcher again. After a start, it sends `rescan`.

Steps 8 to 12 need `session.lock`. They run in each session that holds it: `read_write`, and the reasons `format_too_new` and `format_needs_migration`. A newer version of the application can write a store that this version does not know. Thus in a session with the reason `format_too_new`, step 12 does not change the store. If the layout check fails, that session lists no snapshots.

### 11.2 Close

`close` makes a final `auto` snapshot (with dedupe) if the project changed after the newest snapshot. Then it stops the watcher, ends the subscriptions, writes the settings and releases `session.lock`.
The Tauri shell calls `SessionManager::close_all` at `RunEvent::Exit`.

### 11.3 Copies of a project folder

A copy of a project folder has the same `project_id`. The two folders then share the application data folder of the project.
`assign_new_project_id` does these steps:

1. Refuse the command with `project.id_not_editable` and the key `error.project_id_not_shared` if `projectIdSharedWith` is `null`. A new ID moves the folder away from its recovery log, its settings and a history store in `app_data`. Thus a script in the WebView must not start this change without a reason.
2. Refuse it with `project.read_only` in a read-only session. The first design permitted it with the reason `locked_by_other_process`. But then a different process with the same root keeps the old ID in memory and writes to the old application data folder.
3. Copy the pending edits of this root from the old recovery log to the recovery log of the new ID. Flush the new log.
4. Change the line `project_id: <uuid>` with `replace_project_id_line`. Write the file with an atomic write and the condition `hash`.
5. Append `discarded` frames for the copied edits to the old log.
6. Close the session and open the root again.

A crash before step 4 leaves the old ID and the old log with the edits. A crash after step 4 leaves the new ID and the new log with the edits. Thus the backend keeps each pending edit.

The history store stays with the old ID if its location is `app_data`. Thus the folder with the new ID starts with a new store. The folder with the old ID keeps the old store. The UI text of `problem.project_id_shared` tells the user to use the command if this folder is the copy. The button asks for a confirmation first (`problem.assign_new_id_confirm`). The question tells the user that snapshots in a history store on this computer stay with the old ID.

`replace_project_id_line` accepts only one line at the start of the file content that agrees with `^project_id:[ \t]*(["']?)<uuid>\1[ \t]*(#.*)?$`. All other bytes stay the same.

- The line can end with `\n` or with `\r\n`. The `\r` is not a part of the match and stays.
- A byte order mark at the start of the file stays. The first line can start after it.

### 11.4 Automatic snapshots

- The session keeps the time of the first change after the newest snapshot. An own write or a change from a different program sets it.
- A snapshot clears this time before its walk (Section 5.1, step 1), not after its end. Thus a change during the snapshot sets the time again, and a later snapshot stores the change. The snapshot can read a file before such a change, or skip the file with `read_failed`.
- `tick` (each 60 s, on a thread of the Tauri shell) takes an `auto` snapshot if this time is 10 min or more before now.
- At open, if the history store has no snapshot, `tick` takes the first snapshot.
- `tick` does nothing in a read-only session.
- `before-export` comes from the export (M6). M1 has the command and a test.

### 11.5 Migration frame

The backend part:

- `format_gate(found, supported)`: `found < supported` gives `NeedsMigration`. `found > supported` gives `TooNew`. A missing value, a value less than 1 or a value that is not an integer gives `Invalid`.
- `begin_bulk_change(kind)`: take a snapshot of the kind `before-<kind>`. Write `bulk-change.json`. For the kind `migration` in a session with `format_needs_migration`, the file commands can write until `end_bulk_change`.
- `end_bulk_change`: remove the marker. Read the head again. Calculate the access again. Give the new `SessionInfo`.

The TypeScript part is in `packages/core/src/migrate/`. YAML writes must use the `yaml` Document API to keep comments. Thus the migrations are in TypeScript.

```ts
export interface MigrationStep {
  from: number;            // format version before the step
  to: number;              // from + 1
  /** Gives the new text for each changed file. panelscribe.yaml must be the last change. */
  run(files: MigrationFiles): Promise<FileChange[]>;
}
export interface FileChange { path: string; text: string; baseHash: string | null }
export const MIGRATIONS: readonly MigrationStep[] = [];
export function planMigration(found: number, current?: number, steps?: readonly MigrationStep[]): MigrationStep[] | null;
export async function runMigration(adapter: PlatformAdapter, session: SessionInfo, steps: MigrationStep[]): Promise<SessionInfo>;
```

`current` is `FORMAT_VERSION` from `model/types.ts`. `planMigration` gives `null` if a step is missing.
`runMigration` calls `beginBulkChange('migration')`, runs the steps, and writes each change with the condition `hash` (or `absent`). Then it calls `endBulkChange`.
If a step fails, `runMigration` calls `endBulkChange` and gives the error with the snapshot ID. The UI then offers the restore of that snapshot.
M1 has no real migration step. The tests use a test step from version 1 to version 2 with `current = 2`.

## 12. IPC and the Tauri shell

`IPC.md` gives the full contract. The Tauri shell does these things:

- `apps/desktop/src-tauri/src/session_commands.rs`: one thin command for each new command of `IPC.md`. Each command runs the backend function with `spawn_blocking`.
- `main.rs`: `.manage(SessionManager)` with `AppData::new(app.path().app_local_data_dir())`. Start the `tick` thread in `setup`. Call `close_all` at `RunEvent::Exit`.
- `project_roots.rs`: add each root from `list_recent_projects` and from `open_project` to the permitted roots.
- `build.rs`: add the 27 new commands to `COMMANDS`.
- `capabilities/default.json`: add `allow-<command>` for each new command. Add no `core:event` permission.
- `subscribe_project_events` takes `on_event: tauri::ipc::Channel<ProjectEvent>`. Wrap it in an `EventSink`. `Channel::send` gives an error if the webview does not exist anymore. Then `send` gives `false`.
- Each command checks its ID arguments (Section 7.5) and its paths (`resolve_frontend_path`) in the backend, not in the shell. Thus the Rust tests of the backend cover the checks.
- Tauri 2.13.1 exempts `plugin:__TAURI_CHANNEL__|fetch` from the capability check (`src/webview/mod.rs`). Thus a channel needs no permission. The M0 test that refuses `plugin:event|listen` stays.

The Tauri adapter (`apps/desktop/src/platform/tauri-adapter.ts`) makes the channel:

```ts
const channel = new Channel<ProjectEvent>();
channel.onmessage = onEvent;
const { subscriptionId } = await invoke<{ subscriptionId: string }>('subscribe_project_events', { sessionId, onEvent: channel });
return () => invoke('unsubscribe_project_events', { sessionId, subscriptionId });
```

## 13. User interface in M1

### 13.1 Behaviour

1. **Start screen.** It shows the recent projects (maximum 10). Each entry has "Open" and "Remove from the list". An entry with `exists: false` shows `recent.missing`.
2. **Open.** The app calls `openProject`. The app has one open project at a time. It closes the current session before it opens a different project.
3. **Read-only.** If `access` is `read_only`, a bar at the top of the work area shows the `error.project_read_only_*` text of the reason. Write commands are not available. If a `filesChanged` event contains `panelscribe.yaml`, the app closes the session and opens the project again. Thus a correction of `panelscribe.yaml` in a different editor shows without a new open by the user.
4. **Migration.** For `format_needs_migration`, the bar has the button `migration.start`. It runs `runMigration`.
5. **Cloud offer.** If `cloud` is not null and `locationDecided` is false, a bar shows the offer with two buttons. It is not a modal dialog (requirement R6 of PLAN.md). The answer calls `setHistoryLocation`.
6. **Recovery.** If `recoveredEditCount` is more than 0, a dialog shows the edits. Each edit has "Keep" and "Discard". If `diskHash` is not `baseHash`, the edit shows `recovery.disk_changed`.
   - The preview box can get the keyboard focus. If the preview has only the start of the edit, the dialog shows `recovery.preview_note`.
   - In a read-only session, "Keep" is not available and the dialog shows `recovery.read_only`. "Discard" stays available, because it does not change the project files.
7. **Interrupted change.** If `interruptedChange` is not null, a dialog shows `interrupted.text`. The buttons call `restoreSnapshot(snapshotId)` or `dismissInterruptedChange`. The restore is available in a read-write session and in a session with the reason `format_needs_migration` (IPC.md, Section 7). In other read-only sessions, the dialog shows `interrupted.read_only`.
8. **External changes.** The app subscribes to the project events. For `filesChanged`, it loads the project again after 100 ms with no new event. The status bar shows `change.reloaded` for 3 s. For `rescan`, it loads the project again and shows `change.rescan`.
   - The app keeps a cache of the file texts and the folder lists that the last load read. A `filesChanged` event removes each changed path, and the list of its parent folder, from the cache. Then `validateProjectFolder` runs with a reader that uses the cache first. Thus a change of one file reads one file, not the full project. A full load of a project with 100 figures can take up to 2 s (PLAN.md, R7). That is more than the 1 s of acceptance criterion A2.
   - A `rescan` clears the cache.
9. **Conflict copies.** The problem list shows each conflict copy as a warning.
10. **History.** The Inspector tab "History" shows the milestones, then the snapshots, newest first. It has "Save milestone" (also Ctrl+Shift+S, or Cmd+Shift+S on macOS, and the command palette). Each snapshot has "Restore" with a confirmation dialog. After the restore, the app loads the project again and shows the result.
11. **History store.** The History tab shows the size, the location and a button to move the store.
12. **Trash.** A new Inspector tab "Trash" lists the trash entries with "Restore". The screen of a Result has "Move to the trash". The story still uses the Result, thus the button asks for a confirmation first (`result.move_to_trash_confirm`).
13. **Status bar.** It shows the last milestone, for example `Last milestone: Sent to PI (Dec 14, 2026)`.
14. **Shared project ID.** If `projectIdSharedWith` is not null, the problem list shows `problem.project_id_shared` with the button `problem.assign_new_id`. The button opens a confirmation dialog.
15. **Watcher failure.** `watcherFailed` shows `error.watcher_failed` in a bar.

Times use `Intl.DateTimeFormat` with the locale of the catalog (`en`).

### 13.2 Catalog keys (`packages/core/src/ui-text/en/app.json`)

The catalog has these M1 keys. The error keys are already in `common.json`. A catalog key cannot contain a hyphen (`CATALOG_KEY_PATTERN`). Thus the key of a kind changes each `-` to `_`, for example `before-export` to `history.kind.before_export`.

| Key | Text |
|---|---|
| `recent.title` | Recent projects |
| `recent.empty` | You did not open a project yet. |
| `recent.open` | Open |
| `recent.forget` | Remove from the list |
| `recent.forget_title` | Remove the project from this list. The folder does not change. |
| `recent.missing` | The folder does not exist. |
| `recent.last_opened` | Last opened: {time} |
| `session.read_only` | Read-only |
| `cloud.offer_title` | This project is in a sync folder of {provider}. |
| `cloud.offer_text` | Sync programs can damage the history store. The application can keep the history store on this computer, outside the project folder. |
| `cloud.offer_app_data` | Keep the history store on this computer |
| `cloud.offer_project` | Keep the history store in the project folder |
| `provider.dropbox` | Dropbox |
| `provider.onedrive` | OneDrive |
| `provider.google_drive` | Google Drive |
| `provider.icloud_drive` | iCloud Drive |
| `provider.box` | Box |
| `provider.nextcloud` | Nextcloud |
| `provider.syncthing` | Syncthing |
| `provider.other` | a cloud service |
| `recovery.title` | Recovered edits |
| `recovery.intro` | The application stopped before it saved these edits. Keep an edit to write it to the file. Discard an edit to remove it. If you close this dialog, the application shows the edits again at the next open of the project. |
| `recovery.keep` | Keep |
| `recovery.discard` | Discard |
| `recovery.keep_all` | Keep all |
| `recovery.discard_all` | Discard all |
| `recovery.recorded_at` | Recorded: {time} |
| `recovery.disk_changed` | A different program changed this file after the edit. If you keep the edit, the application replaces that change. Before it writes the edit, it saves the current files in the snapshot "Before restore". |
| `recovery.read_only` | The project is read-only. The application cannot write the edits now. See the message at the top of the work area. |
| `recovery.preview_note` | The box shows the first 300 characters of the edit. |
| `interrupted.title` | A change did not complete |
| `interrupted.text` | The application stopped during this change: {kind}. Some files possibly have only a part of the change. The snapshot from {time} has the state before the change. |
| `interrupted.no_snapshot` | The application stopped during this change: {kind}. Some files possibly have only a part of the change. The application has no snapshot from before the change. |
| `interrupted.restore` | Restore the snapshot |
| `interrupted.keep` | Keep the files as they are |
| `interrupted.kind.migration` | format change |
| `interrupted.kind.bulk_rewrite` | change of many files |
| `interrupted.kind.import` | import |
| `interrupted.kind.restore` | restore |
| `interrupted.read_only` | The project is read-only. The application cannot restore the snapshot now. See the message at the top of the work area. |
| `migration.title` | This project has an old format |
| `migration.text` | This project uses format version {found}. This version of Panelscribe can change only projects with format version {supported}. The application makes a snapshot before the format change. |
| `migration.start` | Change the format |
| `migration.done` | The project now has format version {supported}. |
| `migration.failed` | The format change did not complete. Restore the snapshot from before the change. |
| `migration.not_available` | This version of Panelscribe cannot change format version {found}. Install a newer version of Panelscribe. |
| `history.save_milestone` | Save milestone |
| `history.take_snapshot` | Save a snapshot now |
| `history.milestone_dialog_title` | Save a milestone |
| `history.milestone_name_label` | Name |
| `history.milestone_name_placeholder` | For example: Sent to PI |
| `history.milestone_save` | Save |
| `history.cancel` | Cancel |
| `dialog.close` | Close |
| `dialog.cancel` | Cancel |
| `shortcut.milestone_mac` | Cmd+Shift+S |
| `shortcut.milestone_other` | Ctrl+Shift+S |
| `palette.save_milestone` | Save milestone |
| `palette.show_history` | Show the history |
| `palette.show_trash` | Show the trash |
| `history.milestones` | Milestones |
| `history.snapshots` | Snapshots |
| `history.empty` | The history store has no snapshots. |
| `history.not_available` | The history is not available for this project. See the message at the top of the work area. |
| `history.kind.auto` | Automatic snapshot |
| `history.kind.milestone` | Milestone |
| `history.kind.before_export` | Before export |
| `history.kind.before_import` | Before import |
| `history.kind.before_migration` | Before format change |
| `history.kind.before_bulk_rewrite` | Before change of many files |
| `history.kind.before_restore` | Before restore |
| `history.file_count` | Files: {count} |
| `history.restore` | Restore |
| `history.restore_title` | Restore the snapshot from {time} |
| `history.restore_confirm` | The application first makes a snapshot of the current state. Then it changes the project files to the state of this snapshot. It moves files that are not in the snapshot to the trash. |
| `history.restore_button` | Restore the snapshot |
| `history.restored` | The application restored the snapshot. Number of changed files: {count}. |
| `history.moved_to_trash` | Files that the restore moved to the trash: {count} |
| `history.not_restored` | The application did not restore these files: |
| `history.not_restored.hash_only` | The file is larger than 2 GiB. The history store has only its hash, not its content. |
| `history.not_restored.case_collision` | A different file in the snapshot has the same name with different uppercase and lowercase letters. |
| `history.not_restored.name_not_permitted` | Windows does not accept this name. |
| `history.restore_linked` | The application wrote the old linked files to this folder. Your original files did not change. |
| `history.size` | Size of the history store: {size} |
| `history.location_project` | The history store is in the project folder. |
| `history.location_app_data` | The history store is on this computer, outside the project folder. |
| `history.move_to_app_data` | Move the history store to this computer |
| `history.move_to_project` | Move the history store to the project folder |
| `history.large_file` | The file {path} is larger than 50 MiB. Each version of this file makes the history store larger. |
| `history.damaged_moved` | The history store had damage. The application moved it to {path} and started a new history store. |
| `history.snapshot_saved` | The application saved a snapshot. |
| `history.no_change` | The project did not change after the last snapshot. |
| `statusbar.last_milestone` | Last milestone: {name} ({time}) |
| `inspector.trash` | Trash |
| `inspector.tabs_label` | Sections of the Inspector |
| `inspector.no_project_data` | Open a project to see this information. |
| `trash.empty` | The trash is empty. |
| `trash.restore` | Restore |
| `trash.deleted_at` | Deleted: {time} |
| `trash.reason.delete` | You deleted this file or folder. |
| `trash.reason.restore` | A restore moved this file or folder to the trash. |
| `trash.restored` | The application restored {path}. |
| `trash.moved` | The application moved {path} to the trash. |
| `result.move_to_trash` | Move to the trash |
| `result.move_to_trash_confirm` | Move the file to the trash? The story uses the Result {id}. The check then shows an error. |
| `change.reloaded` | The application loaded the changes from a different program. |
| `change.rescan` | The project folder had many changes. The application loaded the full project again. |
| `problem.conflict_copy` | The file {path} is a conflict copy of {original} from {provider}. Compare the two files. Then delete the file that you do not need. |
| `problem.conflict_copy_no_original` | The file {path} is possibly a conflict copy from {provider}. Examine the file. |
| `problem.project_id_shared` | The folder {path} has the same project ID as this folder. The two folders share the recovery log, the settings and a history store on this computer. If this folder is the copy, give it a new project ID. |
| `problem.assign_new_id` | Give this folder a new project ID |
| `problem.assign_new_id_confirm` | Give this folder a new project ID? Snapshots in a history store on this computer stay with the old ID. |
| `problem.linked_file_not_kept` | The snapshot does not contain the linked file {link} from {path}. {reason} |
| `linked_reason.missing` | The file does not exist. |
| `linked_reason.not_a_file` | The link does not go to a file. |
| `linked_reason.not_permitted` | For security, the application does not copy this file into the history store. |
| `linked_reason.too_large` | The file is larger than 2 GiB. |
| `linked_reason.read_failed` | The application cannot read the file. |
| `linked_reason.outside_sync_root` | The history store is in a sync folder. The application does not copy files from outside the project folder into it. To keep such files, move the history store to this computer. |
| `history.not_downloaded` | The sync program keeps some files only in the cloud. The snapshot does not contain these files. Number of files: {count}. |

The existing key `inspector.history` stays. The key `statusbar.save_title` stays until M3.

For `history.not_downloaded`, the UI counts the entries of `SnapshotResult.skippedFiles` with the reason `not_downloaded` (IPC.md, Section 6).

### 13.3 Mock adapter

The mock adapter keeps all M1 state in memory: sessions, files, snapshots, the trash and the recovery state.

- `?mockScenario=<name>` in the URL selects a start state: `recovery`, `interrupted`, `cloud`, `too-new`, `needs-migration`, `conflict-copy`, `shared-id`, `read-only-locked`.
- `window.__panelscribeMock` has `externalWrite(path, text)`, `externalDelete(path)`, `addConflictCopy(path, originalPath, provider, pattern)`, `writeLinkedFile(absolutePath, text)`, `readFile(path)`, `readLinkedFile(absolutePath)` and `readRestoredFile(path)`. The first three functions send the matching event after 50 ms. `readRestoredFile` takes the `restoredPath` of a restored linked file, or its `absolutePath` in the scenario `cloud`.
- The mock adapter exists only in the browser build. The Tauri build does not contain `__panelscribeMock`.

## 14. Test plan

R is a Rust test (`cargo test --workspace`). T is a TypeScript test (Vitest or Playwright). CI runs the Rust tests of the backend crate on macOS, Windows and Linux. The other tests run only on Linux: Vitest, Playwright in Chromium and WebKit, and the tests of the Tauri shell.

| ID | Criterion | Test | Location |
|---|---|---|---|
| R1 | A1 | Stop the helper during `write-loop` for 50 rounds (Section 7.3). | `crates/backend/tests/stop_during_write.rs` |
| R2 | A1 | Cut the recovery log at each byte of the last frame. The reader gives all earlier frames. A bad CRC stops the reader. | `recovery.rs` unit tests |
| R3 | A1 | Pending edits: saved, discarded, hash equal to the disk, records of a different root, records of a root that does not exist. The compact log keeps only pending edits. | `recovery.rs` unit tests |
| R4 | A1 | Stop the helper during `snapshot-loop`. The store opens. Each reference points to a complete commit. | `crates/backend/tests/stop_during_snapshot.rs` |
| R5 | A1 | Stop the helper during `restore`. The next open gives `interruptedChange` with the `before-restore` snapshot. | `crates/backend/tests/stop_during_restore.rs` |
| T1 | A1 | Recovery dialog with the mock scenario `recovery`: keep one edit, discard one edit. | `apps/desktop/e2e/recovery.spec.ts` |
| R6 | A2 | Watcher: write, create, delete and rename from a different thread. Each event comes in less than 1 s. The test prints the time. | `crates/backend/tests/watcher.rs` |
| R7 | A2 | Own writes: `write_project_file`, restore and trash moves give no event. A different content in the same file within 5 s gives an event. | `crates/backend/tests/watcher.rs` |
| R8 | A2 | Case-only rename on a volume that ignores case gives `removed` and `created`. The test runs on the macOS and Windows CI systems; on Linux it checks the case probe. | `crates/backend/tests/watcher.rs` |
| T2 | A2 | Mock: `externalWrite` changes a Result. The new title shows in less than 1 s. | `apps/desktop/e2e/external-change.spec.ts` |
| T3 | A2 | The Tauri adapter sends the channel to `subscribe_project_events` and gives each event to the callback. | `apps/desktop/test/adapters.test.ts` |
| R9 | A3 | Random project trees with a fixed seed: text, binary and empty files, the execute bit, Unicode names, nested folders. Snapshot, change, restore, compare each byte. | `crates/backend/tests/restore.rs` |
| R10 | A3 | A file of 70 MiB goes through `write_stream` and restores byte for byte. | `crates/backend/tests/restore.rs` |
| R11 | A3 | Hash-only files (small `hash_only_above` in the test) give `notRestored` with `hash_only`. | `crates/backend/tests/restore.rs` |
| R12 | A3 | The restore moves extra files to the trash. `restore_from_trash` brings them back. | `crates/backend/tests/restore.rs` |
| R13 | A3 | Case collision and case alignment on a volume that ignores case. | `crates/backend/tests/restore.rs` |
| R14 | A3 | CI: `git --git-dir=<store> fsck --strict` finds no problem. CI sets `PANELSCRIBE_REQUIRE_GIT=1`, then the test fails if `git` is missing. | `crates/backend/tests/store_fsck.rs` |
| R15 | A4 | A figure links to `../../../analysis/fig2.png` outside the project. Save a milestone, change the image and restore the milestone. Then the restored file has the old bytes, and the original file has the new bytes. | `crates/backend/tests/linked_files.rs` |
| R16 | A4 | Links to a hidden folder, to `secrets.pem` and to a file with a wrong extension give `not_permitted`. | `crates/backend/tests/linked_files.rs` |
| R17 | A4 | Missing link, link to a folder and a link that is too large (small limit in the test). | `crates/backend/tests/linked_files.rs` |
| T4 | A4 | Mock: the restore result shows the folder of the restored linked files. | `apps/desktop/e2e/history.spec.ts` |
| T5 | A2 | Send one `filesChanged` event for one file. Then the reload reads only that file and the list of its folder through the adapter. Count the adapter calls. | `apps/desktop/test/load-project.test.ts` |
| T6 | A2 | Mock scenario `too-new`: an `externalWrite` of `panelscribe.yaml` with the supported version closes and opens the session. The read-only bar goes away. | `apps/desktop/e2e/external-change.spec.ts` |
| R18 | A5 | Make a user repository in the project folder. Record the path, size, modification time, SHA-256 and permission bits (the full mode on Unix) of each item in `.git`. Run `all-operations` with the Git variables of Section 7.4 and compare. Do the three runs of Section 7.4: normal, crafted store, links. | `crates/backend/tests/user_git_untouched.rs` |
| R19 | A5 | All file commands refuse `.git/config`, `.GIT/HEAD`, `sub/.git/x`, `.git./config`, `.git /config`, `GIT~1/config`, `.panelscribe/history/HEAD`, `.Panelscribe/x` and `PANELS~1/x` with `path.reserved`. With a link `notes` → `.git`, they refuse `notes/config`. They refuse `.vscode/tasks.json` with `error.path_hidden`. | `project_fs.rs` unit tests, `crates/backend/tests/frontend_paths.rs` |
| R20 | A5 | A snapshot contains no `.git` folder and no `.git` file (a submodule link). | `crates/backend/tests/restore.rs` |
| R21 | A5 | The watcher sends no event for a change in `.git`. On Linux, the inotify watches do not include `.git/` and `.panelscribe/` at the root (read the watches through `/proc/self/fdinfo`). A `.git` folder below a folder at the root is in the recursive watch of that folder; the handler removes its events. | `crates/backend/tests/watcher.rs` |
| R22 | A5 | `check_store_layout` refuses `commondir`, `gitdir`, `objects/info/alternates`, a linked `objects` folder and a linked fan-out folder. The open then moves the store to `history-damaged-*`. The prune refuses such a store. | `history/layout.rs`, `crates/backend/tests/session.rs` |
| R23 | A3, A5 | A crafted store (made with `gix` in the test) has a tree with `..`, `.git`, `a\b`, a mode `120000` entry and a mode `160000` entry. Each restore gives `history.damaged` and changes no file. | `crates/backend/tests/restore.rs` |
| R24 | A3, A5 | The disk has a link `results` → a folder outside the project. A restore of a snapshot with `results/growth.md` moves the link to the trash and writes a real folder. The outside folder does not change. | `crates/backend/tests/restore.rs` |
| R25 | A5 | A crafted trash entry with `originalPath` `../x`, `.git/hooks/post-checkout` or `notes/x` (link to `.git`) gives `trash.not_found` and changes no file. | `crates/backend/tests/trash.rs` |
| R26 | A2, A3 | A thread writes a file in blocks while a snapshot reads it. The snapshot contains a complete version or reports `read_failed`. It never contains a mix. | `crates/backend/tests/restore.rs` |
| R27 | A3 | Interrupt `set_history_location` at each step with a test hook. The next open has all snapshots, and no `history.panelscribe-move-*` folder stays. | `crates/backend/tests/session.rs` |

More tests:

| Test | Location |
|---|---|
| `plan_retention` properties of Section 6.2 with `ManualClock` and seeded random snapshot lists, with and without pinned IDs, with `before-*` kinds | `history/retention.rs` |
| Prune: removes unused loose objects. Keeps used objects and new objects (grace time). Keeps an object with an old modification time and a new change time. Removes old `objects/.tmp*` and `refs/**/*.lock` files. Never changes `objects/pack`. Never follows a link. | `history/prune.rs` |
| `is_cloud_placeholder` flag and attribute functions with fixed values | `project_fs.rs` |
| Recovery log: the append handle writes to the new file after a compaction | `recovery.rs` |
| `assign_new_project_id`: refused with no copy, refused in a read-only session, pending edits move to the new ID, CRLF line and byte order mark stay | `crates/backend/tests/session.rs` |
| ID arguments: `../x`, an empty ID and an ID with uppercase digits give the "not found" error of each command | `crates/backend/tests/session.rs` |
| Cloud cases (Section 9.2) and conflict cases (Section 9.3) | `cloud.rs`, `conflicts.rs` |
| Windows name cases (Section 10) in Rust and in TypeScript | `names.rs`, `packages/core/test/windows-names.test.ts` |
| `format_gate`, `replace_project_id_line`, head with a YAML alias bomb and duplicate keys | `project_head.rs` |
| `planMigration` and `runMigration` with a test step and the mock adapter | `packages/core/test/migrate.test.ts` |
| Open sequence: read-only reasons, lock from a second process, damaged store, cloud offer, copy of a project folder | `crates/backend/tests/session.rs` |
| JSON contract: each JSON example in `IPC.md` reads into the Rust type and writes back to the same JSON | `crates/backend/tests/ipc_contract.rs` |
| IPC: each new command is in `build.rs` and in the capability file; `plugin:event\|listen` stays refused | `apps/desktop/src-tauri/src/ipc_tests.rs` |
| Mock adapter: all methods, all scenarios | `apps/desktop/test/mock-adapter.test.ts` |
| `list_project_dir`: order, hidden reserved content, more than 20,000 entries, `null` for a file | `project_fs.rs`, `apps/desktop/test/load-project.test.ts` |

## 15. Work split

### 15.1 Rust agent

Owns `crates/backend/**`, `apps/desktop/src-tauri/**`, `Cargo.toml`, `Cargo.lock`, `docs/SECURITY.md` and `THIRD_PARTY_NOTICES.md`.

1. Add the crates of Section 3. Run `npm run check:licences` and `npm run notices`.
2. Write `types.rs` and the JSON contract test first. The TypeScript agent works against `adapter.ts` in the same time.
3. Write the modules of Section 4 with their unit tests.
4. Write the helper program and the process tests R1, R4, R5 and R18.
5. Write the Tauri commands, `build.rs`, the capability file and the IPC tests.
6. Add the security rules of Sections 5.4, 5.7 and 7.5 to `docs/SECURITY.md`.

### 15.2 TypeScript agent

Owns `packages/core/src/**` except `adapter.ts` and `common.json`, and `packages/core/test/**`, `apps/desktop/src/**`, `apps/desktop/test/**`, `apps/desktop/e2e/**`, `apps/desktop/README.md`, `packages/core/src/ui-text/en/app.json` and `fixtures/**`.

1. Write `packages/core/src/migrate/` (Section 11.5) and export it from `index.ts`.
2. Add the Windows name check to `validateProjectFolder` (problem `name.windows`, warning). Read the shared cases file in the tests.
3. Implement all M1 methods in the mock adapter (Section 13.3).
4. Implement all M1 methods in the Tauri adapter, with `listProjectDir` and `subscribeProjectEvents`. Change the M0 test "has no folder list command" to the M1 contract.
5. Remove `apps/desktop/src/platform/not-implemented.ts` and its two uses.
6. Write the UI of Section 13 and the keys of Section 13.2.
7. Write the tests T1 to T4 and the TypeScript tests of Section 14.
8. Add the problem code `name.windows` to `docs/FORMAT.md`, Section 5, through the lead.
9. Add no npm production dependency in M1. If one is necessary, tell the lead. `npm run notices` writes `THIRD_PARTY_NOTICES.md` from npm and Cargo together, and the Rust agent owns that file.

### 15.3 Lead

Owns `README.md`, `package.json`, `package-lock.json`, the commits and the integration. The lead updates the status line of `docs/FORMAT.md` and the sentence about links in FORMAT.md, Section 1.

After the integration, the lead takes new native Linux screenshots with `xvfb-run` (M0 carry-over 2). This step needs the Tauri shell of the Rust agent and the UI of the TypeScript agent. Thus neither build agent can do it alone. Save the screenshots as `docs/screenshots/m1-linux-*.png`. Remove `docs/screenshots/m0-linux-*.png`, because they show old text. The browser screenshots `m0-start-*.png` and `m0-project-*.png` are not part of this carry-over.

### 15.4 Interfaces between the agents

| Interface | Owner | Rule |
|---|---|---|
| `adapter.ts` and `IPC.md` | Design | Both agents read them. A change needs both agents. |
| `common.json` error keys | Design | The Rust agent uses the keys of `IPC.md`, Section 9.2. |
| `crates/backend/tests/data/windows-name-cases.json` | Rust agent | The TypeScript tests read it. The Rust agent writes it first, from Section 10. |

## 16. Open issues

- UNVERIFIED: the Dropbox patterns `Case Conflict` and `Unicode Encoding Conflict`, and both Google Drive patterns. The design could not read the help pages of the providers.
- UNVERIFIED: the iCloud rule for Desktop and Documents. Examine it on macOS 26 with "Desktop & Documents Folders" on.
- The first snapshot of a large project on macOS can take some seconds (`F_FULLFSYNC` for each object). Measure it on the macOS CI system with the fixture of 100 figures. If it takes more than 10 s, change step 2 of Section 5.2. Use `fsync` for the objects and one `F_FULLFSYNC` at the end.
- The trash has no size limit in M1.
- Two copies of a project folder share the history store if the location is `app_data`. The problem `problem.project_id_shared` tells the user that the two folders share a history store on this computer.
- `F_FULLFSYNC` and `FlushFileBuffers` protect against power loss only if the disk obeys them. The tests cannot cut the power.
- A project folder in a sync folder that two computers open at the same time has no lock between the computers. `session.lock` is local. With the default location `app_data`, each computer has its own store. Conflict copies show as problems.
- A project can contain a large data folder. M1 stores each file of 2 GiB or less. A folder of raw data can make the history store very large. The "keep by hash only" setting (Section 1.2) is the solution. Until then, the warning `history.large_file` is the only protection.
- A project from a different person can contain many links to large files outside the project. With the location `app_data`, they do not leave the computer, but they use disk space. M1 has no limit for the number of linked files.
- On Windows, the snapshot cache has no file ID (Section 5.1). Watcher events and the stat key protect the cache. Assume that a program changes a file while the application does not run, and the size and the times stay the same. Then the cache hides the change until the next change of the file.
- `realpath` on macOS: Section 7.5 expects the stored name of each part. R19 tests this on the macOS CI system. If the test fails, compare each part with the folder list instead.
- A store in `.panelscribe/history/` in a cloud folder stays after a move to `app_data` (Section 5.6). The UI does not tell the user that the old folder stays. M2 can add a message.
