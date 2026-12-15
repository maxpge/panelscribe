//! Project sessions (`docs/M1-DESIGN.md`, Sections 4.3 and 11).
//!
//! Locks of a session, in the order of use:
//! 1. The history gate (`gate`). Snapshot, restore, retention, prune and location changes use it. A
//!    user command waits up to 30 s for it. `tick` uses `try_lock`.
//! 2. The file-state lock (`state`): writes, the recovery log, the trash.
//! 3. Small leaf locks: the session information, the subscriptions, the time of the first change.
//!
//! Never take the gate while you hold the file-state lock. The watcher callback takes only leaf locks.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use crate::appdata::{AppData, ProjectSettings, RecentProjectRecord};
use crate::atomic::{TEMP_FILE_PREFIX, atomic_write, sync_folder};
use crate::bulk::{BulkChangeRecord, read_bulk, remove_bulk, write_bulk};
use crate::clock::{Clock, Timestamp, is_time_id};
use crate::cloud::{CloudContext, RealFs, detect_cloud};
use crate::conflicts::{ConflictContext, scan_conflict_copies};
use crate::editor_state::{EditorState, editor_state_bytes, read_editor_state, write_editor_state};
use crate::errors::{AdapterError, ErrorCode, message_keys};
use crate::events::EventSink;
use crate::exclude::is_excluded;
use crate::hash::{ContentHash, hash_file};
use crate::history::collect::{BlobCache, QUIET_PERIOD};
use crate::history::linked::LinkPolicy;
use crate::history::manifest::check_milestone_name;
use crate::history::restore::{LinkedFolder, RestoreContext, restore_files};
use crate::history::retention::{RetentionItem, plan_retention};
use crate::history::transfer::{StepHook, copy_store, merge_store, remove_move_leftovers};
use crate::history::{
    HASH_ONLY_ABOVE, HistoryError, HistoryStore, ReplacedFile, SnapshotInput, WARN_ABOVE,
};
use crate::names::check_windows_path;
use crate::project_fs::{
    MAX_TEXT_BYTES, canonical_root, check_not_reserved, display_path, ensure_real_folder,
    normalize_relative, read_text_file, resolve_frontend_item, resolve_frontend_path,
};
use crate::project_head::{
    FormatGate, PROJECT_FILE, SUPPORTED_FORMAT_VERSION, format_gate, is_project_id, new_project_id,
    read_head_fields, replace_project_id_line,
};
use crate::recovery::{PendingEdit, RecoveryLog, is_edit_id};
use crate::trash::Trash;
use crate::types::{
    BulkChange, BulkChangeKind, CloudFolderInfo, ConflictCopy, HistoryChangeReason, HistoryInfo,
    HistoryLocation, HistorySize, InterruptedKind, KeepRecoveredResult, ProjectAccess,
    ProjectEvent, ReadOnlyReason, RecentProject, RecoveredEdit, RecoveryState, RestoreResult,
    SessionInfo, SnapshotInfo, SnapshotKind, SnapshotResult, TextFile, TrashEntry, TrashReason,
    TrashRestoreResult, WriteCondition, WriteResult,
};
use crate::watcher::{Expected, OwnWrites, ProjectWatcher, WatchBatch, WatcherConfig};

/// The settings of the sessions. Tests use small values.
#[derive(Clone, Debug)]
pub struct SessionOptions {
    /// A snapshot keeps only the hash of a file larger than this limit (2 GiB).
    pub hash_only_above: u64,
    /// Files larger than this limit go into `largeFiles` (50 MiB).
    pub warn_above: u64,
    /// The time that a user command waits for the history gate (30 s).
    pub gate_wait: Duration,
    /// The time that the open waits for `session.lock` (2 s).
    pub lock_wait: Duration,
    /// True: start the watcher.
    pub watch: bool,
    /// The settings of the watcher.
    pub watcher: WatcherConfig,
    /// The quiet period of a snapshot (`collect::QUIET_PERIOD`, 500 ms). Tests use a short value. A
    /// test of the check after the quiet period must use the full value.
    pub quiet_period: Duration,
}

impl Default for SessionOptions {
    fn default() -> Self {
        SessionOptions {
            hash_only_above: HASH_ONLY_ABOVE,
            warn_above: WARN_ABOVE,
            gate_wait: Duration::from_secs(30),
            lock_wait: Duration::from_secs(2),
            watch: true,
            watcher: WatcherConfig::default(),
            quiet_period: QUIET_PERIOD,
        }
    }
}

/// The time between automatic snapshots: 10 min after the first change.
const AUTO_SNAPSHOT_AFTER: Duration = Duration::from_secs(600);
/// The retention and the prune run at most one time each hour.
const HOUR: Duration = Duration::from_secs(3600);
/// The grace time of the prune for a local store.
const GRACE_LOCAL: Duration = Duration::from_secs(600);
/// The grace time of the prune for a store in a cloud folder.
const GRACE_CLOUD: Duration = Duration::from_secs(14 * 24 * 3600);
/// In a cloud folder, the open removes only left-overs older than 24 h.
const CLOUD_LEFTOVER_AGE: Duration = Duration::from_secs(24 * 3600);
/// The length of the text preview of a recovered edit.
const PREVIEW_CHARACTERS: usize = 300;

/// A test hook. `set_history_location` calls it before each step (R27). `restore_snapshot` calls it
/// with `restore-started` after it writes `bulk-change.json` (R5). An error stops the operation.
pub type TestStepHook = Arc<dyn Fn(&str) -> io::Result<()> + Send + Sync>;

/// All sessions of the application.
pub struct SessionManager {
    app_data: AppData,
    clock: Arc<dyn Clock>,
    cloud: CloudContext,
    options: SessionOptions,
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    opening: Mutex<()>,
}

impl std::fmt::Debug for SessionManager {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SessionManager")
            .field("app_data", &self.app_data)
            .field("clock", &self.clock)
            .finish_non_exhaustive()
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

fn new_session_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn read_only_error(reason: ReadOnlyReason, found: Option<i64>) -> AdapterError {
    let supported = i64::from(SUPPORTED_FORMAT_VERSION);
    match reason {
        ReadOnlyReason::FormatTooNew => AdapterError::with_message_key(
            ErrorCode::ProjectReadOnly,
            message_keys::READ_ONLY_FORMAT_TOO_NEW,
        )
        .with_param("found", found.unwrap_or(0))
        .with_param("supported", supported),
        ReadOnlyReason::FormatNeedsMigration => AdapterError::with_message_key(
            ErrorCode::ProjectReadOnly,
            message_keys::READ_ONLY_NEEDS_MIGRATION,
        )
        .with_param("found", found.unwrap_or(0))
        .with_param("supported", supported),
        ReadOnlyReason::ProjectFileInvalid => AdapterError::with_message_key(
            ErrorCode::ProjectReadOnly,
            message_keys::READ_ONLY_FILE_INVALID,
        ),
        ReadOnlyReason::LockedByOtherProcess => AdapterError::with_message_key(
            ErrorCode::ProjectReadOnly,
            message_keys::READ_ONLY_LOCKED,
        ),
    }
}

impl SessionManager {
    /// The manager with the default options.
    pub fn new(app_data: AppData, clock: Arc<dyn Clock>, cloud: CloudContext) -> Self {
        SessionManager::with_options(app_data, clock, cloud, SessionOptions::default())
    }

    /// The manager with options.
    pub fn with_options(
        app_data: AppData,
        clock: Arc<dyn Clock>,
        cloud: CloudContext,
        options: SessionOptions,
    ) -> Self {
        SessionManager {
            app_data,
            clock,
            cloud,
            options,
            sessions: Mutex::new(HashMap::new()),
            opening: Mutex::new(()),
        }
    }

    /// The application data folder.
    pub fn app_data(&self) -> &AppData {
        &self.app_data
    }

    /// Open a project (Section 11.1). A second open of the same canonical root gives the same session.
    pub fn open(&self, root: &Path) -> Result<SessionInfo, AdapterError> {
        let _opening = lock(&self.opening);
        let canonical = canonical_root(root)?;
        let existing = lock(&self.sessions)
            .values()
            .find(|session| session.root == canonical)
            .cloned();
        if let Some(session) = existing {
            return Ok(session.info());
        }
        let session = Session::open(
            canonical,
            self.app_data.clone(),
            Arc::clone(&self.clock),
            &self.cloud,
            self.options.clone(),
        )?;
        let info = session.info();
        lock(&self.sessions).insert(info.session_id.clone(), session);
        Ok(info)
    }

    /// Close a session (Section 11.2).
    pub fn close(&self, session_id: &str) -> Result<(), AdapterError> {
        let session = lock(&self.sessions)
            .remove(session_id)
            .ok_or_else(AdapterError::session_not_found)?;
        session.close();
        Ok(())
    }

    /// Stop a session as a crash would: no final snapshot and no settings. Only for tests.
    #[doc(hidden)]
    pub fn abandon(&self, session_id: &str) {
        if let Some(session) = lock(&self.sessions).remove(session_id) {
            session.abandon();
        }
    }

    /// The session with this ID.
    pub fn session(&self, session_id: &str) -> Result<Arc<Session>, AdapterError> {
        lock(&self.sessions)
            .get(session_id)
            .cloned()
            .ok_or_else(AdapterError::session_not_found)
    }

    /// The recent projects, newest first.
    pub fn recent_projects(&self) -> Vec<RecentProject> {
        self.app_data
            .recent_projects()
            .into_iter()
            .map(|record| RecentProject {
                exists: Path::new(&record.root).is_dir(),
                root: record.root,
                project_id: record.project_id,
                title: record.title,
                last_opened_at: record.last_opened_at,
            })
            .collect()
    }

    /// Remove a root from the recent projects. The folder does not change.
    pub fn forget_recent_project(&self, root: &str) -> Result<(), AdapterError> {
        self.app_data
            .forget_recent_project(root)
            .map_err(|error| AdapterError::from_io(&error, "recent-projects.json"))
    }

    /// Write a new project ID for a copy of a project folder (Section 11.3).
    pub fn assign_new_project_id(&self, session_id: &str) -> Result<SessionInfo, AdapterError> {
        let session = self.session(session_id)?;
        let root = session.assign_new_project_id()?;
        self.close(session_id)?;
        self.open(&root)
    }

    /// Run `tick` for each session.
    pub fn tick_all(&self) {
        let sessions: Vec<Arc<Session>> = lock(&self.sessions).values().cloned().collect();
        for session in sessions {
            session.retry_watcher();
            session.tick();
        }
    }

    /// Close all sessions. The Tauri shell calls this at `RunEvent::Exit`.
    pub fn close_all(&self) {
        let sessions: Vec<Arc<Session>> = lock(&self.sessions).drain().map(|(_, s)| s).collect();
        for session in sessions {
            session.close();
        }
    }
}

/// The state behind the history gate.
struct HistoryState {
    store: Option<HistoryStore>,
    location: HistoryLocation,
    settings: Option<ProjectSettings>,
}

/// The state behind the file-state lock.
struct FileState {
    recovery: Option<RecoveryLog>,
    recovered: BTreeMap<String, PendingEdit>,
    bulk: Option<BulkChangeRecord>,
}

/// One open project.
pub struct Session {
    root: PathBuf,
    root_text: String,
    app_data: AppData,
    clock: Arc<dyn Clock>,
    options: SessionOptions,
    project_dir: Option<PathBuf>,
    cloud: Option<CloudFolderInfo>,
    trash: Trash,
    gate: Mutex<HistoryState>,
    state: Mutex<FileState>,
    info: Mutex<SessionInfo>,
    own: Arc<OwnWrites>,
    cache: Arc<BlobCache>,
    subscribers: Mutex<Vec<(String, Box<dyn EventSink>)>>,
    watcher: Mutex<Option<ProjectWatcher>>,
    /// The error if the watcher could not start, and the time of the last attempt.
    watcher_failed: Mutex<Option<(AdapterError, Instant)>>,
    lock_file: Mutex<Option<File>>,
    first_change: Mutex<Option<Timestamp>>,
    needs_first_snapshot: AtomicBool,
    closed: AtomicBool,
    step_hook: Mutex<Option<TestStepHook>>,
}

impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Session")
            .field("root", &self.root)
            .finish_non_exhaustive()
    }
}

/// The path rule of `take_snapshot_with_text`: a Markdown file directly in `sections/` or `results/`
/// (`docs/M3-DESIGN.md`, Section 15.1). Return the normal path. A path that the snapshot walk
/// excludes is also refused.
fn editor_text_path(relative: &str) -> Result<String, AdapterError> {
    check_not_reserved(relative)?;
    let normal = normalize_relative(relative)?;
    let parts: Vec<&str> = normal.split('/').collect();
    let valid = match parts.as_slice() {
        [folder, name] => {
            matches!(*folder, "sections" | "results") && name.len() > 3 && name.ends_with(".md")
        }
        _ => false,
    };
    if !valid || is_excluded(&parts) {
        return Err(AdapterError::input_invalid("relativePath"));
    }
    Ok(normal)
}

/// Take `session.lock` with `try_lock`. Try again each 100 ms until `wait` ends. Windows releases the
/// lock of a stopped process after a short time, not immediately.
fn take_session_lock(project_dir: &Path, wait: Duration) -> Option<File> {
    fs::create_dir_all(project_dir).ok()?;
    let path = project_dir.join("session.lock");
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
        .ok()?;
    let end = Instant::now() + wait;
    loop {
        match file.try_lock() {
            Ok(()) => return Some(file),
            Err(fs::TryLockError::WouldBlock) if Instant::now() < end => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return None,
        }
    }
}

/// True if the volume ignores case (Section 5.5): the metadata of `PANELSCRIBE.YAML` exists, and the
/// root list does not contain that exact name.
fn volume_ignores_case(root: &Path) -> bool {
    let upper = PROJECT_FILE.to_uppercase();
    if fs::symlink_metadata(root.join(&upper)).is_err() {
        return false;
    }
    let names = fs::read_dir(root)
        .map(|items| {
            items
                .flatten()
                .filter_map(|item| item.file_name().into_string().ok())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    !names.contains(&upper)
}

/// Remove each `.panelscribe-tmp-*` file in the project, at all levels, except in excluded folders.
/// The walk never follows a link. `min_age` keeps newer files (cloud folders).
fn remove_temporary_files(root: &Path, now: Timestamp, min_age: Duration) {
    let mut folders = vec![String::new()];
    let mut count = 0usize;
    while let Some(relative) = folders.pop() {
        let folder = if relative.is_empty() {
            root.to_path_buf()
        } else {
            root.join(&relative)
        };
        let Ok(items) = fs::read_dir(&folder) else {
            continue;
        };
        for item in items.flatten() {
            count += 1;
            if count > 1_000_000 {
                return;
            }
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let Ok(kind) = item.file_type() else {
                continue;
            };
            let child = if relative.is_empty() {
                name.clone()
            } else {
                format!("{relative}/{name}")
            };
            if kind.is_file() && name.starts_with(TEMP_FILE_PREFIX) {
                let old_enough = min_age.is_zero()
                    || item
                        .metadata()
                        .ok()
                        .and_then(|m| crate::history::prune::arrival_time(&m))
                        .is_some_and(|time| {
                            let time = Timestamp::from_system_time(time);
                            time < now && now.since(time) > min_age
                        });
                if old_enough {
                    let _ = fs::remove_file(item.path());
                }
                continue;
            }
            if !kind.is_dir() {
                continue;
            }
            let parts: Vec<&str> = child.split('/').collect();
            if !is_excluded(&parts) {
                folders.push(child);
            }
        }
    }
}

impl Session {
    fn open(
        root: PathBuf,
        app_data: AppData,
        clock: Arc<dyn Clock>,
        cloud_context: &CloudContext,
        options: SessionOptions,
    ) -> Result<Arc<Session>, AdapterError> {
        let now = clock.now();
        let root_text = display_path(&root);
        // Steps 2 and 3.
        let fields = read_head_fields(&root)?;
        let gate = if fields.yaml_valid {
            format_gate(fields.format_version, SUPPORTED_FORMAT_VERSION)
        } else {
            FormatGate::Invalid
        };
        let project_id = fields.project_id.clone().filter(|_| fields.yaml_valid);
        let mut access = ProjectAccess::ReadWrite;
        let mut reason = None;
        // Step 4.
        match (&gate, &project_id) {
            (FormatGate::Invalid, _) | (_, None) => {
                access = ProjectAccess::ReadOnly;
                reason = Some(ReadOnlyReason::ProjectFileInvalid);
            }
            (FormatGate::TooNew { .. }, _) => {
                access = ProjectAccess::ReadOnly;
                reason = Some(ReadOnlyReason::FormatTooNew);
            }
            (FormatGate::NeedsMigration { .. }, _) => {
                access = ProjectAccess::ReadOnly;
                reason = Some(ReadOnlyReason::FormatNeedsMigration);
            }
            (FormatGate::Current, Some(_)) => {}
        }
        let cloud = detect_cloud(&root, cloud_context, &RealFs);
        let mut info = SessionInfo {
            session_id: new_session_id(),
            root: root_text.clone(),
            project_id: project_id.clone(),
            format_version: fields.format_version,
            supported_format_version: SUPPORTED_FORMAT_VERSION,
            access,
            read_only_reason: reason,
            cloud: cloud.clone(),
            history: None,
            case_sensitive: true,
            recovered_edit_count: 0,
            interrupted_change: None,
            conflict_copies: Vec::new(),
            project_id_shared_with: None,
        };
        let mut lock_file = None;
        let mut history = HistoryState {
            store: None,
            location: HistoryLocation::Project,
            settings: None,
        };
        let mut file_state = FileState {
            recovery: None,
            recovered: BTreeMap::new(),
            bulk: None,
        };
        let mut needs_first_snapshot = false;
        let project_dir = project_id.as_deref().map(|id| app_data.project_dir(id));

        if let (Some(id), Some(dir)) = (project_id.as_deref(), project_dir.as_deref())
            && reason != Some(ReadOnlyReason::ProjectFileInvalid)
        {
            // Step 5: copies of the project folder.
            let mut settings = app_data.load_settings_at(id, now);
            for known in &settings.known_roots {
                if known == &root_text || !Path::new(known).is_dir() {
                    continue;
                }
                let same = read_head_fields(Path::new(known))
                    .ok()
                    .and_then(|other| other.project_id)
                    .is_some_and(|other| other == id);
                if same {
                    info.project_id_shared_with = Some(known.clone());
                    break;
                }
            }
            // Step 6.
            lock_file = take_session_lock(dir, options.lock_wait);
            if lock_file.is_none() {
                info.access = ProjectAccess::ReadOnly;
                info.read_only_reason = Some(ReadOnlyReason::LockedByOtherProcess);
            } else {
                // Step 7.
                let location = settings.history_location.unwrap_or(if cloud.is_some() {
                    HistoryLocation::AppData
                } else {
                    HistoryLocation::Project
                });
                let in_cloud = cloud.is_some();
                let min_age = if in_cloud {
                    CLOUD_LEFTOVER_AGE
                } else {
                    Duration::ZERO
                };
                // Step 8.
                let panelscribe = root.join(".panelscribe");
                if fs::symlink_metadata(&panelscribe).is_err() {
                    let _ = fs::create_dir(&panelscribe);
                }
                let _ = ensure_real_folder(&panelscribe, now);
                for name in ["history", "trash", "restored"] {
                    let path = panelscribe.join(name);
                    if fs::symlink_metadata(&path).is_ok() {
                        let _ = ensure_real_folder(&path, now);
                    }
                }
                remove_temporary_files(&root, now, min_age);
                remove_move_leftovers(&panelscribe, now, min_age);
                remove_move_leftovers(dir, now, Duration::ZERO);
                // Section 5.6, step 7, of an interrupted change. Step 13 saves the settings.
                finish_old_store_removal(&mut settings, &root, dir, location, in_cloud);
                // Step 9.
                info.case_sensitive = !volume_ignores_case(&root);
                // Step 10.
                let gitignore = panelscribe.join(".gitignore");
                if fs::read(&gitignore).ok().as_deref() != Some(b"*\n".as_slice()) {
                    let _ = atomic_write(&gitignore, b"*\n");
                }
                let trash = Trash::new(&root);
                let _ = trash.remove_incomplete_entries(now, min_age);
                // Step 11.
                let root_for_hash = root.clone();
                let disk_hash = move |relative: &str| -> Option<ContentHash> {
                    let normal = normalize_relative(relative).ok()?;
                    check_not_reserved(&normal).ok()?;
                    hash_file(&root_for_hash.join(&normal))
                        .ok()
                        .flatten()
                        .map(|(hash, _)| hash)
                };
                let root_exists = |other: &str| Path::new(other).exists();
                let (log, pending) = RecoveryLog::open(
                    &dir.join("recovery.log"),
                    id,
                    &root_text,
                    &disk_hash,
                    &root_exists,
                    now,
                )
                .map_err(|error| AdapterError::from_io(&error, "recovery.log"))?;
                file_state.recovery = Some(log);
                for edit in pending {
                    file_state.recovered.insert(edit.id.clone(), edit);
                }
                info.recovered_edit_count = file_state.recovered.len() as u32;
                info.interrupted_change = read_bulk(dir).map(|record| record.interrupted());
                // Step 12.
                let store_dir = store_path(&root, dir, location);
                let mut damaged_moved = None;
                let store = if info.read_only_reason == Some(ReadOnlyReason::FormatTooNew) {
                    HistoryStore::open_existing_read_only(&store_dir).ok()
                } else {
                    match HistoryStore::open_or_create(&store_dir) {
                        Ok(store) => Some(store),
                        Err(HistoryError::Layout(_)) | Err(HistoryError::Damaged(_)) => {
                            let moved = move_damaged_store(&store_dir, now);
                            damaged_moved = moved.as_ref().map(|path| display_path(path));
                            HistoryStore::open_or_create(&store_dir).ok()
                        }
                        Err(error) => {
                            log::warn!("history: cannot open the store: {error}");
                            None
                        }
                    }
                };
                if let Some(store) = &store {
                    needs_first_snapshot =
                        store.list().map(|list| list.is_empty()).unwrap_or(false);
                }
                info.history = Some(HistoryInfo {
                    location,
                    location_decided: settings.history_location.is_some(),
                    path: display_path(&store_dir),
                    damaged_store_moved_to: damaged_moved,
                });
                history.store = store;
                history.location = location;
                // Step 13.
                settings.add_known_root(&root_text);
                let _ = app_data.save_settings(&settings);
                history.settings = Some(settings);
            }
        }
        let _ = app_data.add_recent_project(RecentProjectRecord {
            root: root_text.clone(),
            project_id: project_id.clone(),
            title: fields.title.clone(),
            last_opened_at: now.to_iso(),
        });
        // Step 14.
        let conflict_context = ConflictContext::current(cloud.as_ref().map(|c| c.provider));
        info.conflict_copies = scan_conflict_copies(&root, &conflict_context);

        let session = Arc::new(Session {
            trash: Trash::new(&root),
            root,
            root_text,
            app_data,
            clock,
            options,
            project_dir,
            cloud,
            gate: Mutex::new(history),
            state: Mutex::new(file_state),
            info: Mutex::new(info),
            own: Arc::new(OwnWrites::default()),
            cache: Arc::new(BlobCache::default()),
            subscribers: Mutex::new(Vec::new()),
            watcher: Mutex::new(None),
            watcher_failed: Mutex::new(None),
            lock_file: Mutex::new(lock_file),
            first_change: Mutex::new(None),
            needs_first_snapshot: AtomicBool::new(needs_first_snapshot),
            closed: AtomicBool::new(false),
            step_hook: Mutex::new(None),
        });
        if session.options.watch
            && let Err(error) = session.start_watcher()
        {
            // For example the limit of inotify watches. The project opens without the watcher. Each
            // new subscription gets `watcherFailed`, and `tick` tries the start again (Section 8).
            log::warn!("watcher: the start failed: {error}");
            *lock(&session.watcher_failed) = Some((error, Instant::now()));
        }
        Ok(session)
    }

    /// Try to start the watcher again after a failed start. The attempt comes
    /// `WatcherConfig::retry_after` after the last failure. On success, send `rescan`, because the frontend
    /// possibly did not see changes in the time without a watcher.
    fn retry_watcher(self: &Arc<Self>) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        let due = lock(&self.watcher_failed)
            .as_ref()
            .is_some_and(|(_, last)| last.elapsed() >= self.options.watcher.retry_after);
        if !due {
            return;
        }
        match self.start_watcher() {
            Ok(()) => {
                *lock(&self.watcher_failed) = None;
                self.cache.clear();
                self.emit(ProjectEvent::Rescan {
                    session_id: self.session_id(),
                });
            }
            Err(error) => *lock(&self.watcher_failed) = Some((error, Instant::now())),
        }
    }

    /// The error of a failed watcher start, if the session has no watcher.
    pub fn watcher_error(&self) -> Option<AdapterError> {
        lock(&self.watcher_failed)
            .as_ref()
            .map(|(error, _)| error.clone())
    }

    fn start_watcher(self: &Arc<Self>) -> Result<(), AdapterError> {
        let weak: Weak<Session> = Arc::downgrade(self);
        let mut config = self.options.watcher.clone();
        config.case_sensitive = lock(&self.info).case_sensitive;
        let watcher = ProjectWatcher::start(
            &self.root,
            config,
            Arc::clone(&self.own),
            Box::new(move |batch| {
                if let Some(session) = weak.upgrade() {
                    session.on_batch(batch);
                }
            }),
        )?;
        *lock(&self.watcher) = Some(watcher);
        Ok(())
    }

    /// The watcher callback. It takes only leaf locks.
    fn on_batch(&self, batch: WatchBatch) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        let session_id = lock(&self.info).session_id.clone();
        for path in &batch.paths {
            self.cache.invalidate(&self.root.join(path));
        }
        if batch.rescan {
            self.cache.clear();
            self.emit(ProjectEvent::Rescan {
                session_id: session_id.clone(),
            });
        }
        if let Some(error) = batch.failed {
            self.emit(ProjectEvent::WatcherFailed {
                session_id: session_id.clone(),
                error,
            });
        }
        if !batch.changes.is_empty() {
            self.mark_changed();
            self.emit(ProjectEvent::FilesChanged {
                session_id: session_id.clone(),
                changes: batch.changes,
            });
        }
        if batch.names_changed || batch.rescan {
            let provider = self.cloud.as_ref().map(|cloud| cloud.provider);
            let copies = scan_conflict_copies(&self.root, &ConflictContext::current(provider));
            let changed = {
                let mut info = lock(&self.info);
                if info.conflict_copies != copies {
                    info.conflict_copies = copies.clone();
                    true
                } else {
                    false
                }
            };
            if changed {
                self.emit(ProjectEvent::ConflictCopies { session_id, copies });
            }
        }
    }

    /// Send an event to each subscription. A subscription with no receiver goes away.
    fn emit(&self, event: ProjectEvent) {
        let mut subscribers = lock(&self.subscribers);
        subscribers.retain(|(_, sink)| sink.send(&event));
    }

    /// Set the time of the first change after the newest snapshot, if it is empty.
    fn mark_changed(&self) {
        let mut first = lock(&self.first_change);
        if first.is_none() {
            *first = Some(self.clock.now());
        }
    }

    fn session_id(&self) -> String {
        lock(&self.info).session_id.clone()
    }

    /// The session information.
    pub fn info(&self) -> SessionInfo {
        lock(&self.info).clone()
    }

    /// The canonical root.
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn check_open(&self) -> Result<(), AdapterError> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(AdapterError::session_not_found());
        }
        Ok(())
    }

    /// File commands: a read-write session, or a session with the reason `format_needs_migration`
    /// during a migration (Section 11.5).
    fn check_file_access(&self, state: &FileState) -> Result<(), AdapterError> {
        self.check_open()?;
        let info = lock(&self.info);
        match (info.access, info.read_only_reason) {
            (ProjectAccess::ReadWrite, _) => Ok(()),
            (_, Some(ReadOnlyReason::FormatNeedsMigration))
                if state
                    .bulk
                    .as_ref()
                    .is_some_and(|bulk| bulk.kind == InterruptedKind::Migration) =>
            {
                Ok(())
            }
            (_, Some(reason)) => Err(read_only_error(reason, info.format_version)),
            (_, None) => Err(read_only_error(
                ReadOnlyReason::ProjectFileInvalid,
                info.format_version,
            )),
        }
    }

    /// History commands that write: a read-write session, or a session with the reason
    /// `format_needs_migration` (the snapshot before a migration and its restore).
    fn check_history_access(&self) -> Result<(), AdapterError> {
        self.check_open()?;
        let info = lock(&self.info);
        match (info.access, info.read_only_reason) {
            (ProjectAccess::ReadWrite, _) => Ok(()),
            (_, Some(ReadOnlyReason::FormatNeedsMigration)) => Ok(()),
            (_, Some(reason)) => Err(read_only_error(reason, info.format_version)),
            (_, None) => Err(read_only_error(
                ReadOnlyReason::ProjectFileInvalid,
                info.format_version,
            )),
        }
    }

    fn check_read_write(&self) -> Result<(), AdapterError> {
        self.check_open()?;
        let info = lock(&self.info);
        match (info.access, info.read_only_reason) {
            (ProjectAccess::ReadWrite, _) => Ok(()),
            (_, reason) => Err(read_only_error(
                reason.unwrap_or(ReadOnlyReason::ProjectFileInvalid),
                info.format_version,
            )),
        }
    }

    /// Wait up to `gate_wait` for the history gate. Then give `history.busy`.
    fn lock_gate(&self) -> Result<MutexGuard<'_, HistoryState>, AdapterError> {
        let end = Instant::now() + self.options.gate_wait;
        loop {
            match self.gate.try_lock() {
                Ok(guard) => return Ok(guard),
                Err(std::sync::TryLockError::Poisoned(error)) => return Ok(error.into_inner()),
                Err(std::sync::TryLockError::WouldBlock) => {
                    if Instant::now() >= end {
                        return Err(AdapterError::history_busy());
                    }
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        }
    }

    fn store_label(&self, history: &HistoryState) -> String {
        history
            .store
            .as_ref()
            .map(|store| display_path(store.path()))
            .or_else(|| lock(&self.info).history.as_ref().map(|h| h.path.clone()))
            .unwrap_or_default()
    }

    /// Resolve a path for a write. Gives the path and the normal relative text. If the resolution
    /// fails with an input or output error and the path breaks a Windows name rule, the result is the
    /// name error: Linux and macOS give `ENAMETOOLONG` for a name with more than 255 bytes before the
    /// name rules run.
    ///
    /// The rules for reserved and hidden names come first, as in the other commands (Section 7.5).
    /// Thus each command gives the same error for the same path.
    fn resolve_for_write(&self, relative: &str) -> Result<(PathBuf, String), AdapterError> {
        check_not_reserved(relative)?;
        let normal = normalize_relative(relative)?;
        match resolve_frontend_path(&self.root, relative) {
            Ok(path) => Ok((path, normal)),
            Err(error) if error.code == ErrorCode::IoFailed => {
                check_windows_path(&normal)?;
                Err(error)
            }
            Err(error) => Err(error),
        }
    }

    /// Read a UTF-8 text file and its hash.
    pub fn read_text(&self, relative: &str) -> Result<TextFile, AdapterError> {
        self.check_open()?;
        read_text_file(&self.root, relative)
    }

    /// Write a text file with a condition (Section 7.1).
    pub fn write_file(
        &self,
        relative: &str,
        text: &str,
        condition: WriteCondition,
    ) -> Result<WriteResult, AdapterError> {
        self.check_open()?;
        let (path, normal) = self.resolve_for_write(relative)?;
        if fs::symlink_metadata(&path).is_err() {
            check_windows_path(&normal)?;
        }
        if text.len() as u64 > MAX_TEXT_BYTES {
            return Err(AdapterError::file_too_large(relative, 64));
        }
        let mut state = lock(&self.state);
        self.check_file_access(&state)?;
        self.write_locked(&mut state, &path, &normal, relative, text, condition)
    }

    fn write_locked(
        &self,
        state: &mut FileState,
        path: &Path,
        normal: &str,
        relative: &str,
        text: &str,
        condition: WriteCondition,
    ) -> Result<WriteResult, AdapterError> {
        if fs::symlink_metadata(path).is_ok_and(|m| m.is_dir()) {
            return Err(AdapterError::not_a_file(relative));
        }
        // The parent folder must exist (IPC.md, Section 4). The error has the parent path.
        if let Some((parent, _)) = crate::project_fs::split_last(normal)
            && !parent.is_empty()
            && !path.parent().is_some_and(Path::is_dir)
        {
            return Err(AdapterError::not_found(parent));
        }
        let current = hash_file(path)
            .map_err(|error| AdapterError::from_io(&error, relative))?
            .map(|(hash, _)| hash);
        let holds = match &condition {
            WriteCondition::Absent => current.is_none(),
            WriteCondition::Hash { hash } => current.as_ref() == Some(hash),
            WriteCondition::Any => true,
        };
        if !holds {
            return Err(AdapterError::file_conflict(relative));
        }
        let hash = ContentHash::of_bytes(text.as_bytes());
        self.own
            .register(normal, Expected::File(hash.clone()), false);
        atomic_write(path, text.as_bytes())
            .map_err(|error| AdapterError::from_io(&error, relative))?;
        self.cache.invalidate(path);
        let now = self.clock.now();
        if let Some(log) = state.recovery.as_mut() {
            log.append_saved(normal, &hash, now)
                .map_err(|error| AdapterError::from_io(&error, "recovery.log"))?;
        }
        let before = state.recovered.len();
        state.recovered.retain(|_, edit| edit.path != normal);
        if state.recovered.len() != before {
            lock(&self.info).recovered_edit_count = state.recovered.len() as u32;
        }
        self.mark_changed();
        Ok(WriteResult { content_hash: hash })
    }

    /// Add an edit record to the recovery log. The file does not change.
    pub fn record_edit(
        &self,
        relative: &str,
        text: &str,
        base: Option<ContentHash>,
    ) -> Result<(), AdapterError> {
        self.check_open()?;
        resolve_frontend_path(&self.root, relative)?;
        let normal = normalize_relative(relative)?;
        if text.len() as u64 > MAX_TEXT_BYTES {
            return Err(AdapterError::file_too_large(relative, 64));
        }
        let mut state = lock(&self.state);
        self.check_file_access(&state)?;
        let now = self.clock.now();
        let log = state
            .recovery
            .as_mut()
            .ok_or_else(|| read_only_error(ReadOnlyReason::LockedByOtherProcess, None))?;
        log.append_edit(&normal, text, base.as_ref(), now)
            .map_err(|error| AdapterError::from_io(&error, "recovery.log"))?;
        Ok(())
    }

    /// Make a folder and each missing parent. Each new part must be a valid ID.
    pub fn create_folder(&self, relative: &str) -> Result<(), AdapterError> {
        self.check_open()?;
        check_not_reserved(relative)?;
        let normal = normalize_relative(relative)?;
        if normal.is_empty() {
            return Err(AdapterError::path_exists(relative));
        }
        let state = lock(&self.state);
        self.check_file_access(&state)?;
        let parts: Vec<&str> = normal.split('/').collect();
        let mut first_missing = None;
        for index in 0..parts.len() {
            let prefix = parts[..=index].join("/");
            let (path, _) = self.resolve_for_write(&prefix)?;
            match fs::symlink_metadata(&path) {
                Ok(metadata) if metadata.is_dir() => {}
                Ok(_) => {
                    return Err(if index + 1 == parts.len() {
                        AdapterError::path_exists(relative)
                    } else {
                        AdapterError::not_found(&prefix)
                    });
                }
                Err(_) => {
                    first_missing = Some(index);
                    break;
                }
            }
        }
        let Some(first_missing) = first_missing else {
            return Err(AdapterError::path_exists(relative));
        };
        for part in &parts[first_missing..] {
            if let Some(reason) = crate::ids::explain_invalid_id(part) {
                return Err(AdapterError::id_invalid(part, reason));
            }
        }
        check_windows_path(&normal)?;
        for index in first_missing..parts.len() {
            let prefix = parts[..=index].join("/");
            let path = resolve_frontend_path(&self.root, &prefix)?;
            self.own.register(&prefix, Expected::Folder, false);
            fs::create_dir(&path).map_err(|error| AdapterError::from_io(&error, relative))?;
            if let Some(parent) = path.parent() {
                let _ = sync_folder(parent);
            }
        }
        drop(state);
        self.mark_changed();
        Ok(())
    }

    fn watcher_unwatch(&self, relative: &str) {
        if let Some(watcher) = lock(&self.watcher).as_ref() {
            watcher.unwatch_top(relative);
        }
    }

    fn watcher_rewatch(&self, relative: &str) {
        if let Some(watcher) = lock(&self.watcher).as_ref() {
            watcher.rewatch_top(relative);
        }
    }

    /// Move a file or a folder to the trash.
    pub fn delete_to_trash(&self, relative: &str) -> Result<TrashEntry, AdapterError> {
        self.check_open()?;
        let (path, normal) = resolve_frontend_item(&self.root, relative)?;
        if normal.is_empty() {
            return Err(AdapterError::path_reserved(relative));
        }
        let state = lock(&self.state);
        self.check_file_access(&state)?;
        fs::symlink_metadata(&path).map_err(|error| AdapterError::from_io(&error, relative))?;
        self.watcher_unwatch(&normal);
        self.own.register(&normal, Expected::Absent, true);
        let result = self
            .trash
            .move_in(&normal, TrashReason::Delete, self.clock.now());
        self.watcher_rewatch(&normal);
        drop(state);
        self.cache.invalidate(&path);
        let entry = result?;
        self.mark_changed();
        Ok(entry)
    }

    /// The trash entries, newest first.
    pub fn list_trash(&self) -> Result<Vec<TrashEntry>, AdapterError> {
        self.check_open()?;
        self.trash.list()
    }

    /// Move a trash entry back to its original path.
    pub fn restore_from_trash(&self, entry_id: &str) -> Result<TrashRestoreResult, AdapterError> {
        self.check_open()?;
        if !is_time_id(entry_id) {
            return Err(AdapterError::trash_not_found(entry_id));
        }
        let state = lock(&self.state);
        self.check_file_access(&state)?;
        let entry = self
            .trash
            .list()?
            .into_iter()
            .find(|entry| entry.entry_id == entry_id)
            .ok_or_else(|| AdapterError::trash_not_found(entry_id))?;
        let content = self
            .trash
            .dir()
            .join(entry_id)
            .join("content")
            .join(entry.original_path.rsplit('/').next().unwrap_or(""));
        self.register_tree(&content, &entry.original_path);
        let result = self.trash.restore(entry_id)?;
        drop(state);
        self.mark_changed();
        Ok(result)
    }

    /// Register the files and folders of an item that a move brings into the project.
    fn register_tree(&self, source: &Path, relative: &str) {
        let Ok(metadata) = fs::symlink_metadata(source) else {
            return;
        };
        if metadata.is_dir() {
            self.own.register(relative, Expected::Folder, false);
            let Ok(walk) = crate::history::collect::walk_project(source, "", Some(100_000)) else {
                return;
            };
            for item in walk.items {
                let target = format!("{relative}/{}", item.relative);
                match item.kind {
                    crate::history::collect::WalkKind::Folder => {
                        self.own.register(&target, Expected::Folder, false);
                    }
                    crate::history::collect::WalkKind::File => {
                        if let Ok(Some((hash, _))) = hash_file(&source.join(&item.relative)) {
                            self.own.register(&target, Expected::File(hash), false);
                        }
                    }
                }
            }
        } else if let Ok(Some((hash, _))) = hash_file(source) {
            self.own.register(relative, Expected::File(hash), false);
        }
    }

    /// The internal snapshot function. The caller gives its gate guard (Section 4.3).
    fn snapshot_locked(
        &self,
        history: &mut HistoryState,
        kind: SnapshotKind,
        name: Option<&str>,
        dedupe: bool,
    ) -> Result<SnapshotResult, AdapterError> {
        self.snapshot_locked_with(history, kind, name, dedupe, None)
    }

    /// The internal snapshot function with a file that has given bytes (`docs/M3-DESIGN.md`,
    /// Section 15.1). The caller gives its gate guard.
    fn snapshot_locked_with(
        &self,
        history: &mut HistoryState,
        kind: SnapshotKind,
        name: Option<&str>,
        dedupe: bool,
        replace: Option<ReplacedFile<'_>>,
    ) -> Result<SnapshotResult, AdapterError> {
        let label = self.store_label(history);
        let store = history
            .store
            .as_ref()
            .ok_or_else(|| AdapterError::history_damaged(&label))?;
        let project_id = lock(&self.info).project_id.clone().unwrap_or_default();
        let shared_store = self.cloud.is_some() && history.location == HistoryLocation::Project;
        let input = SnapshotInput {
            root: &self.root,
            kind,
            name,
            project_id: &project_id,
            now: self.clock.now(),
            hash_only_above: self.options.hash_only_above,
            warn_above: self.options.warn_above,
            dedupe,
            links: LinkPolicy {
                root: self.root.clone(),
                shared_store,
                app_data: fs::canonicalize(self.app_data.root()).ok(),
                max_size: self.options.hash_only_above,
            },
            cache: Some(&self.cache),
            replace,
        };
        // Clear the time of the first change before the walk (Section 11.4). A write or a watcher
        // event during the snapshot then sets a new time, and a later snapshot stores that change. A
        // clear after the snapshot removes that time. Then the change can stay out of the history:
        // the snapshot can read the file before the change, or skip it with `read_failed`.
        let first_change = lock(&self.first_change).take();
        let result = match store.write_snapshot_with(input, self.options.quiet_period) {
            Ok(result) => result,
            Err(error) => {
                // Put the time back. The first change is the earlier of the two times.
                let mut first = lock(&self.first_change);
                *first = match (*first, first_change) {
                    (Some(newer), Some(older)) => Some(newer.min(older)),
                    (newer, older) => newer.or(older),
                };
                return Err(error.to_adapter(&label));
            }
        };
        self.needs_first_snapshot.store(false, Ordering::SeqCst);
        if result.created {
            self.emit(ProjectEvent::HistoryChanged {
                session_id: self.session_id(),
                reason: HistoryChangeReason::Snapshot,
            });
        }
        Ok(result)
    }

    /// Take a snapshot of the kind `auto` (with dedupe), `milestone` or a `before-*` kind.
    pub fn take_snapshot(
        &self,
        kind: SnapshotKind,
        name: Option<&str>,
    ) -> Result<SnapshotResult, AdapterError> {
        self.check_history_access()?;
        let name = match kind {
            SnapshotKind::Milestone => Some(check_milestone_name(name.unwrap_or(""))?),
            _ => None,
        };
        let mut history = self.lock_gate()?;
        self.snapshot_locked(
            &mut history,
            kind,
            name.as_deref(),
            kind == SnapshotKind::Auto,
        )
    }

    /// Take a snapshot of the kind `before-save` or `before-load` in which `relative` has the given
    /// text (`docs/M3-DESIGN.md`, Section 15.1). The file on the disk does not change. The path must
    /// be a Markdown file in `sections/` or `results/`. It can be absent on the disk. The snapshot has
    /// no dedupe.
    ///
    /// Errors: `input.invalid` for a different kind (field `kind`), a text larger than 64 MiB (field
    /// `text`) or a different path (field `relativePath`); the `path.*` errors of the path rules;
    /// `io.failed` with the key `error.not_a_file` if the path or a parent on the disk is of a
    /// different type; the errors of `take_snapshot`.
    pub fn take_snapshot_with_text(
        &self,
        relative: &str,
        text: &str,
        kind: SnapshotKind,
    ) -> Result<SnapshotResult, AdapterError> {
        self.check_history_access()?;
        if !matches!(kind, SnapshotKind::BeforeSave | SnapshotKind::BeforeLoad) {
            return Err(AdapterError::input_invalid("kind"));
        }
        if text.len() as u64 > MAX_TEXT_BYTES {
            return Err(AdapterError::input_invalid("text"));
        }
        let normal = editor_text_path(relative)?;
        // A folder in place of the file, or a file in place of a parent folder, gives a tree with two
        // entries of the same name.
        let parts: Vec<&str> = normal.split('/').collect();
        for end in 1..=parts.len() {
            let prefix = parts[..end].join("/");
            if let Ok(metadata) = fs::symlink_metadata(self.root.join(&prefix)) {
                let wrong = if end == parts.len() {
                    metadata.is_dir()
                } else {
                    metadata.is_file()
                };
                if wrong {
                    return Err(AdapterError::not_a_file(&prefix));
                }
            }
        }
        let mut history = self.lock_gate()?;
        let replace = ReplacedFile {
            path: &normal,
            bytes: text.as_bytes(),
        };
        self.snapshot_locked_with(&mut history, kind, None, false, Some(replace))
    }

    /// The folder of `editor-state.json`: the folder of the project in the application data folder.
    /// `None` if the project has no valid project ID.
    fn editor_state_folder(&self) -> Option<&Path> {
        let valid = lock(&self.info)
            .project_id
            .as_deref()
            .is_some_and(is_project_id);
        if valid {
            self.project_dir.as_deref()
        } else {
            None
        }
    }

    /// Read `editor-state.json` of the project (`docs/M3-DESIGN.md`, Section 11). A project with no
    /// valid project ID gives the empty state.
    pub fn read_editor_state(&self) -> Result<EditorState, AdapterError> {
        self.check_open()?;
        match self.editor_state_folder() {
            Some(folder) => read_editor_state(folder),
            None => Ok(EditorState::empty()),
        }
    }

    /// Write `editor-state.json` of the project. A read-only session can also write it, because the
    /// file is not in the project folder. For a project with no valid project ID, the function checks
    /// the state and writes nothing.
    ///
    /// Errors: `input.invalid` with the field `state` for an invalid state or a state larger than
    /// 256 KiB; `io.failed`.
    pub fn write_editor_state(&self, state: serde_json::Value) -> Result<(), AdapterError> {
        self.check_open()?;
        let state =
            EditorState::from_value(state).ok_or_else(|| AdapterError::input_invalid("state"))?;
        match self.editor_state_folder() {
            Some(folder) => write_editor_state(folder, &state),
            None => editor_state_bytes(&state).map(|_| ()),
        }
    }

    /// The snapshots, newest first.
    pub fn list_snapshots(&self) -> Result<Vec<SnapshotInfo>, AdapterError> {
        self.check_open()?;
        let history = self.lock_gate()?;
        let label = self.store_label(&history);
        match &history.store {
            Some(store) => Ok(store
                .list()
                .map_err(|error| error.to_adapter(&label))?
                .into_iter()
                .map(|record| record.info)
                .collect()),
            None => Ok(Vec::new()),
        }
    }

    /// Restore a snapshot (Section 5.3).
    pub fn restore_snapshot(&self, snapshot_id: &str) -> Result<RestoreResult, AdapterError> {
        self.check_open()?;
        if !is_time_id(snapshot_id) {
            return Err(AdapterError::snapshot_not_found(snapshot_id));
        }
        self.check_history_access()?;
        let mut history = self.lock_gate()?;
        let _state = lock(&self.state);
        let label = self.store_label(&history);
        let store = history
            .store
            .clone()
            .ok_or_else(|| AdapterError::history_damaged(&label))?;
        // Step 2. No file changes before this check.
        let content = store
            .load(snapshot_id)
            .map_err(|error| error.to_adapter(&label))?;
        // Step 3.
        let before =
            self.snapshot_locked(&mut history, SnapshotKind::BeforeRestore, None, false)?;
        // Step 4.
        let now = self.clock.now();
        let project_dir = self
            .project_dir
            .clone()
            .ok_or_else(|| AdapterError::history_damaged(&label))?;
        write_bulk(
            &project_dir,
            &BulkChangeRecord {
                format_version: 1,
                kind: InterruptedKind::Restore,
                root: self.root_text.clone(),
                started_at: now.to_iso(),
                snapshot_id: Some(before.snapshot.snapshot_id.clone()),
            },
        )
        .map_err(|error| AdapterError::from_io(&error, "bulk-change.json"))?;
        let hook = lock(&self.step_hook).clone();
        if let Some(hook) = hook {
            hook("restore-started").map_err(|error| AdapterError::from_io(&error, "history"))?;
        }
        // Steps 5 to 12.
        let unwatch = |relative: &str| self.watcher_unwatch(relative);
        let rewatch = |relative: &str| self.watcher_rewatch(relative);
        let not_saved: HashSet<String> = before
            .skipped_files
            .iter()
            .map(|file| file.path.clone())
            .chain(
                before
                    .large_files
                    .iter()
                    .filter(|file| !file.stored)
                    .map(|file| file.path.clone()),
            )
            .collect();
        // In a cloud folder, the old linked files go to the local application data folder. The sync
        // program would send them from the project folder to each person who shares the folder.
        let linked_folder = if self.cloud.is_some() {
            LinkedFolder::Local(project_dir.join("restored"))
        } else {
            LinkedFolder::Project
        };
        let context = RestoreContext {
            root: &self.root,
            store: &store,
            content: &content,
            trash: &self.trash,
            own: &self.own,
            case_sensitive: lock(&self.info).case_sensitive,
            windows_names: cfg!(windows),
            now,
            not_saved: &not_saved,
            linked_folder: &linked_folder,
            before_move: &unwatch,
            after_move: &rewatch,
        };
        let outcome = restore_files(&context)?;
        self.cache.clear();
        // Step 13.
        remove_bulk(&project_dir)
            .map_err(|error| AdapterError::from_io(&error, "bulk-change.json"))?;
        *lock(&self.first_change) = Some(self.clock.now());
        self.emit(ProjectEvent::HistoryChanged {
            session_id: self.session_id(),
            reason: HistoryChangeReason::Snapshot,
        });
        Ok(RestoreResult {
            restored_snapshot_id: snapshot_id.to_owned(),
            before_restore_snapshot_id: before.snapshot.snapshot_id,
            written_file_count: outcome.written,
            moved_to_trash: outcome.moved_to_trash,
            linked_files: outcome.linked,
            not_restored: outcome.not_restored,
        })
    }

    /// The size of the history store.
    pub fn history_size(&self) -> Result<HistorySize, AdapterError> {
        self.check_open()?;
        let history = self.lock_gate()?;
        let label = self.store_label(&history);
        let store = history
            .store
            .as_ref()
            .ok_or_else(|| AdapterError::history_damaged(&label))?;
        let size = store.size().map_err(|error| error.to_adapter(&label))?;
        let list = store.list().map_err(|error| error.to_adapter(&label))?;
        let milestones = list
            .iter()
            .filter(|record| record.info.kind == SnapshotKind::Milestone)
            .count() as u64;
        Ok(HistorySize {
            bytes: size.bytes,
            object_count: size.object_count,
            snapshot_count: list.len() as u64,
            milestone_count: milestones,
            location: history.location,
            path: label,
        })
    }

    /// Set the test hook. Only for tests and the helper program.
    #[doc(hidden)]
    pub fn set_step_hook(&self, hook: Option<TestStepHook>) {
        *lock(&self.step_hook) = hook;
    }

    /// Change the history location (Section 5.6).
    pub fn set_history_location(
        &self,
        location: HistoryLocation,
    ) -> Result<HistoryInfo, AdapterError> {
        self.check_read_write()?;
        let mut history = self.lock_gate()?;
        let project_dir = self
            .project_dir
            .clone()
            .ok_or_else(|| read_only_error(ReadOnlyReason::ProjectFileInvalid, None))?;
        let hook = lock(&self.step_hook).clone();
        let call_hook = |step: &str| -> io::Result<()> {
            match &hook {
                Some(hook) => hook(step),
                None => Ok(()),
            }
        };
        let step: StepHook<'_> = &call_hook;
        let io_error = |error: io::Error| AdapterError::from_io(&error, "history");
        let now = self.clock.now();
        let target = store_path(&self.root, &project_dir, location);

        let in_cloud = self.cloud.is_some();
        // Step 2.
        if history.location == location && history.store.is_some() {
            if let Some(settings) = history.settings.as_mut() {
                settings.history_location = Some(location);
                // The open did not remove the old store of an interrupted change. Try again.
                finish_old_store_removal(settings, &self.root, &project_dir, location, in_cloud);
                self.app_data.save_settings(settings).map_err(io_error)?;
            }
            let mut info = lock(&self.info);
            if let Some(history_info) = info.history.as_mut() {
                history_info.location_decided = true;
            }
            return info
                .history
                .clone()
                .ok_or_else(|| AdapterError::history_damaged(""));
        }
        // Step 3.
        step("check").map_err(io_error)?;
        let mut damaged_moved = None;
        if fs::symlink_metadata(&target).is_ok() && HistoryStore::open_or_create(&target).is_err() {
            damaged_moved = move_damaged_store(&target, now).map(|path| display_path(&path));
        }
        // Steps 4 and 5.
        let source = history.store.clone();
        if let Some(source) = &source {
            crate::history::check_store_layout(source.path())
                .map_err(|_| AdapterError::history_damaged(&display_path(source.path())))?;
            if fs::symlink_metadata(&target).is_ok() {
                merge_store(source.path(), &target, step).map_err(io_error)?;
            } else {
                copy_store(source.path(), &target, step).map_err(io_error)?;
            }
        }
        // Step 6.
        step("settings").map_err(io_error)?;
        let old_is_shared_project_store = history.location == HistoryLocation::Project && in_cloud;
        if let Some(settings) = history.settings.as_mut() {
            settings.history_location = Some(location);
            settings.old_store = match &source {
                Some(source) if !old_is_shared_project_store => Some(display_path(source.path())),
                _ => None,
            };
            self.app_data.save_settings(settings).map_err(io_error)?;
        }
        // Step 7.
        step("remove").map_err(io_error)?;
        if let Some(settings) = history.settings.as_mut()
            && finish_old_store_removal(settings, &self.root, &project_dir, location, in_cloud)
        {
            let _ = self.app_data.save_settings(settings);
        }
        // Step 8.
        step("open").map_err(io_error)?;
        let store = HistoryStore::open_or_create(&target)
            .map_err(|error| error.to_adapter(&display_path(&target)))?;
        history.store = Some(store);
        history.location = location;
        let info = HistoryInfo {
            location,
            location_decided: true,
            path: display_path(&target),
            damaged_store_moved_to: damaged_moved,
        };
        lock(&self.info).history = Some(info.clone());
        self.emit(ProjectEvent::HistoryChanged {
            session_id: self.session_id(),
            reason: HistoryChangeReason::Location,
        });
        Ok(info)
    }

    fn recovered_edit(edit: &PendingEdit) -> RecoveredEdit {
        RecoveredEdit {
            edit_id: edit.id.clone(),
            path: edit.path.clone(),
            recorded_at: edit.time.clone(),
            base_hash: edit.base_hash.clone(),
            disk_hash: edit.disk_hash.clone(),
            size: edit.text.len() as u64,
            preview: edit.text.chars().take(PREVIEW_CHARACTERS).collect(),
        }
    }

    /// The recovered edits and the interrupted change.
    pub fn recovery_state(&self) -> Result<RecoveryState, AdapterError> {
        self.check_open()?;
        let state = lock(&self.state);
        let mut edits: Vec<RecoveredEdit> = state
            .recovered
            .values()
            .map(Session::recovered_edit)
            .collect();
        edits.sort_by(|a, b| a.path.cmp(&b.path).then_with(|| a.edit_id.cmp(&b.edit_id)));
        Ok(RecoveryState {
            edits,
            interrupted_change: lock(&self.info).interrupted_change.clone(),
        })
    }

    fn check_edit_ids(state: &FileState, edit_ids: &[String]) -> Result<(), AdapterError> {
        for id in edit_ids {
            if !is_edit_id(id) || !state.recovered.contains_key(id) {
                return Err(AdapterError::recovered_edit_not_found(id));
            }
        }
        Ok(())
    }

    /// Write the recovered texts (Section 7.2). A `before-restore` snapshot comes first, one time.
    pub fn keep_recovered_edits(
        &self,
        edit_ids: &[String],
    ) -> Result<KeepRecoveredResult, AdapterError> {
        self.check_open()?;
        {
            let state = lock(&self.state);
            Session::check_edit_ids(&state, edit_ids)?;
            self.check_file_access(&state)?;
        }
        let mut history = self.lock_gate()?;
        let before = if history.store.is_some() {
            Some(self.snapshot_locked(&mut history, SnapshotKind::BeforeRestore, None, false)?)
        } else {
            None
        };
        // The files that the snapshot did not store (for example a cloud placeholder). Such a file
        // goes to the trash before the write, as in step 8 of a restore.
        let not_saved: HashSet<String> = before
            .iter()
            .flat_map(|result| result.skipped_files.iter().map(|file| file.path.clone()))
            .collect();
        let before = before.map(|result| result.snapshot.snapshot_id);
        let mut state = lock(&self.state);
        Session::check_edit_ids(&state, edit_ids)?;
        let mut written = Vec::new();
        for id in edit_ids {
            let Some(edit) = state.recovered.get(id).cloned() else {
                continue;
            };
            let (path, _) = self.resolve_for_write(&edit.path)?;
            if fs::symlink_metadata(&path).is_err() {
                check_windows_path(&edit.path)?;
            } else if not_saved.contains(&edit.path) {
                self.own.register(&edit.path, Expected::Absent, true);
                self.trash
                    .move_in(&edit.path, TrashReason::Restore, self.clock.now())?;
            }
            self.write_locked(
                &mut state,
                &path,
                &edit.path,
                &edit.path,
                &edit.text,
                WriteCondition::Any,
            )?;
            state.recovered.remove(id);
            written.push(edit.path.clone());
        }
        lock(&self.info).recovered_edit_count = state.recovered.len() as u32;
        Ok(KeepRecoveredResult {
            written,
            before_snapshot_id: before,
        })
    }

    /// Remove recovered edits. The files do not change.
    pub fn discard_recovered_edits(&self, edit_ids: &[String]) -> Result<(), AdapterError> {
        self.check_open()?;
        let mut state = lock(&self.state);
        Session::check_edit_ids(&state, edit_ids)?;
        let now = self.clock.now();
        for id in edit_ids {
            let Some(edit) = state.recovered.remove(id) else {
                continue;
            };
            let still_pending = state
                .recovered
                .values()
                .any(|other| other.path == edit.path);
            if !still_pending && let Some(log) = state.recovery.as_mut() {
                log.append_discarded(&edit.path, now)
                    .map_err(|error| AdapterError::from_io(&error, "recovery.log"))?;
            }
        }
        lock(&self.info).recovered_edit_count = state.recovered.len() as u32;
        Ok(())
    }

    /// Remove the marker of an interrupted change.
    pub fn dismiss_interrupted_change(&self) -> Result<(), AdapterError> {
        self.check_open()?;
        let state = lock(&self.state);
        if state.bulk.is_some() {
            return Err(AdapterError::bulk_active());
        }
        if let Some(dir) = &self.project_dir
            && lock(&self.info).interrupted_change.is_some()
        {
            remove_bulk(dir).map_err(|error| AdapterError::from_io(&error, "bulk-change.json"))?;
        }
        lock(&self.info).interrupted_change = None;
        Ok(())
    }

    /// Start a change of many files (Section 11.5).
    pub fn begin_bulk_change(&self, kind: BulkChangeKind) -> Result<BulkChange, AdapterError> {
        self.check_open()?;
        {
            let state = lock(&self.state);
            if state.bulk.is_some() {
                return Err(AdapterError::bulk_active());
            }
        }
        {
            let info = lock(&self.info);
            let permitted = info.access == ProjectAccess::ReadWrite
                || (kind == BulkChangeKind::Migration
                    && info.read_only_reason == Some(ReadOnlyReason::FormatNeedsMigration));
            if !permitted {
                return Err(read_only_error(
                    info.read_only_reason
                        .unwrap_or(ReadOnlyReason::ProjectFileInvalid),
                    info.format_version,
                ));
            }
        }
        let mut history = self.lock_gate()?;
        let result = self.snapshot_locked(&mut history, kind.snapshot_kind(), None, false)?;
        let mut state = lock(&self.state);
        if state.bulk.is_some() {
            return Err(AdapterError::bulk_active());
        }
        let record = BulkChangeRecord {
            format_version: 1,
            kind: kind.into(),
            root: self.root_text.clone(),
            started_at: self.clock.now().to_iso(),
            snapshot_id: Some(result.snapshot.snapshot_id.clone()),
        };
        if let Some(dir) = &self.project_dir {
            write_bulk(dir, &record)
                .map_err(|error| AdapterError::from_io(&error, "bulk-change.json"))?;
        }
        state.bulk = Some(record);
        Ok(BulkChange {
            kind,
            snapshot: result.snapshot,
        })
    }

    /// End the change of many files. Read the head again and calculate the access again.
    pub fn end_bulk_change(&self) -> Result<SessionInfo, AdapterError> {
        self.check_open()?;
        let mut state = lock(&self.state);
        if state.bulk.is_none() {
            return Err(AdapterError::bulk_not_active());
        }
        if let Some(dir) = &self.project_dir {
            remove_bulk(dir).map_err(|error| AdapterError::from_io(&error, "bulk-change.json"))?;
        }
        state.bulk = None;
        drop(state);
        let fields = read_head_fields(&self.root)?;
        let mut info = lock(&self.info);
        info.format_version = fields.format_version;
        let same_id = fields.project_id.is_some() && fields.project_id == info.project_id;
        if info.read_only_reason != Some(ReadOnlyReason::LockedByOtherProcess) {
            let gate = if fields.yaml_valid && same_id {
                format_gate(fields.format_version, SUPPORTED_FORMAT_VERSION)
            } else {
                FormatGate::Invalid
            };
            let (access, reason) = match gate {
                FormatGate::Current => (ProjectAccess::ReadWrite, None),
                FormatGate::TooNew { .. } => {
                    (ProjectAccess::ReadOnly, Some(ReadOnlyReason::FormatTooNew))
                }
                FormatGate::NeedsMigration { .. } => (
                    ProjectAccess::ReadOnly,
                    Some(ReadOnlyReason::FormatNeedsMigration),
                ),
                FormatGate::Invalid => (
                    ProjectAccess::ReadOnly,
                    Some(ReadOnlyReason::ProjectFileInvalid),
                ),
            };
            info.access = access;
            info.read_only_reason = reason;
        }
        Ok(info.clone())
    }

    /// Add a subscription. Gives its ID.
    pub fn subscribe(&self, sink: Box<dyn EventSink>) -> String {
        let id = new_session_id();
        // A watcher that could not start at the open: the new subscription gets `watcherFailed`.
        if let Some(error) = self.watcher_error() {
            let _ = sink.send(&ProjectEvent::WatcherFailed {
                session_id: self.session_id(),
                error,
            });
        }
        lock(&self.subscribers).push((id.clone(), sink));
        id
    }

    /// Remove a subscription.
    pub fn unsubscribe(&self, subscription_id: &str) {
        lock(&self.subscribers).retain(|(id, _)| id != subscription_id);
    }

    /// Called each 60 s: automatic snapshot, retention, prune (Sections 6.4 and 11.4).
    pub fn tick(&self) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        if lock(&self.info).access != ProjectAccess::ReadWrite {
            return;
        }
        if lock(&self.state).bulk.is_some() {
            return;
        }
        let Ok(mut history) = self.gate.try_lock() else {
            return;
        };
        if history.store.is_none() {
            return;
        }
        let now = self.clock.now();
        let first = *lock(&self.first_change);
        let due = self.needs_first_snapshot.load(Ordering::SeqCst)
            || first.is_some_and(|time| time <= now && now.since(time) >= AUTO_SNAPSHOT_AFTER)
            || first.is_some_and(|time| time > now);
        if due
            && let Err(error) = self.snapshot_locked(&mut history, SnapshotKind::Auto, None, true)
        {
            log::warn!("history: the automatic snapshot failed: {error}");
        }
        self.retention_locked(&mut history, now);
    }

    fn due(last: Option<&String>, now: Timestamp, every: Duration) -> bool {
        match last.and_then(|text| Timestamp::parse_iso(text)) {
            None => true,
            Some(time) if time > now => true,
            Some(time) => now.since(time) > every,
        }
    }

    fn retention_locked(&self, history: &mut HistoryState, now: Timestamp) {
        let Some(store) = history.store.clone() else {
            return;
        };
        let Some(settings) = history.settings.as_mut() else {
            return;
        };
        if !Session::due(settings.last_retention_at.as_ref(), now, HOUR) {
            return;
        }
        let Ok(list) = store.list() else {
            return;
        };
        let items: Vec<RetentionItem> = list
            .iter()
            .map(|record| RetentionItem {
                snapshot_id: record.info.snapshot_id.clone(),
                kind: record.info.kind,
                created_at: record.created,
            })
            .collect();
        let mut pinned = BTreeSet::new();
        if let Some(dir) = &self.project_dir
            && let Some(record) = read_bulk(dir)
            && let Some(id) = record.snapshot_id
        {
            pinned.insert(id);
        }
        let plan = plan_retention(&items, &pinned, now);
        settings.last_retention_at = Some(now.to_iso());
        if !plan.remove.is_empty() {
            match store.remove_snapshots(&plan.remove) {
                Ok(()) => {
                    self.emit(ProjectEvent::HistoryChanged {
                        session_id: self.session_id(),
                        reason: HistoryChangeReason::Retention,
                    });
                    if Session::due(settings.last_prune_at.as_ref(), now, HOUR) {
                        let grace = if history.location == HistoryLocation::Project
                            && self.cloud.is_some()
                        {
                            GRACE_CLOUD
                        } else {
                            GRACE_LOCAL
                        };
                        match store.prune(now, grace) {
                            Ok(report) => {
                                if let Some(reason) = report.stopped {
                                    log::warn!("history: the prune stopped: {reason}");
                                }
                                settings.last_prune_at = Some(now.to_iso());
                            }
                            Err(error) => log::warn!("history: the prune failed: {error}"),
                        }
                    }
                }
                Err(error) => log::warn!("history: the retention failed: {error}"),
            }
        }
        let _ = self.app_data.save_settings(settings);
    }

    /// Run the retention and the prune now, without the time rules. Only for tests and the helper
    /// program.
    #[doc(hidden)]
    pub fn run_retention_now(&self) -> Result<(), AdapterError> {
        self.check_read_write()?;
        let mut history = self.lock_gate()?;
        if let Some(settings) = history.settings.as_mut() {
            settings.last_retention_at = None;
            settings.last_prune_at = None;
        }
        let now = self.clock.now();
        self.retention_locked(&mut history, now);
        if let Some(store) = history.store.clone() {
            store
                .prune(now, GRACE_LOCAL)
                .map_err(|error| error.to_adapter(&display_path(store.path())))?;
        }
        Ok(())
    }

    /// Steps 3 to 5 of Section 11.3. Gives the root for the new open.
    fn assign_new_project_id(&self) -> Result<PathBuf, AdapterError> {
        self.check_open()?;
        if lock(&self.info).project_id_shared_with.is_none() {
            return Err(AdapterError::project_id_not_shared());
        }
        self.check_read_write()?;
        let old_id = lock(&self.info)
            .project_id
            .clone()
            .ok_or_else(AdapterError::project_id_not_editable)?;
        let path = resolve_frontend_path(&self.root, PROJECT_FILE)?;
        let bytes = crate::project_fs::read_regular_file(
            &path,
            PROJECT_FILE,
            crate::project_fs::MAX_YAML_BYTES,
        )?;
        let text = String::from_utf8(bytes).map_err(|_| AdapterError::project_id_not_editable())?;
        let new_id = new_project_id();
        let new_text = replace_project_id_line(&text, &new_id)
            .ok_or_else(AdapterError::project_id_not_editable)?;
        let now = self.clock.now();
        let mut state = lock(&self.state);
        let io = |error: io::Error| AdapterError::from_io(&error, "recovery.log");
        // Step 3: copy the pending edits of this root to the log of the new ID.
        let old_log_path = state
            .recovery
            .as_ref()
            .map(|log| log.path().to_path_buf())
            .ok_or_else(|| read_only_error(ReadOnlyReason::LockedByOtherProcess, None))?;
        state.recovery = None;
        let root_for_hash = self.root.clone();
        let disk_hash = move |relative: &str| -> Option<ContentHash> {
            let normal = normalize_relative(relative).ok()?;
            hash_file(&root_for_hash.join(normal))
                .ok()
                .flatten()
                .map(|(h, _)| h)
        };
        let (mut old_log, pending) = RecoveryLog::open(
            &old_log_path,
            &old_id,
            &self.root_text,
            &disk_hash,
            &|other: &str| Path::new(other).exists(),
            now,
        )
        .map_err(io)?;
        let new_dir = self.app_data.project_dir(&new_id);
        fs::create_dir_all(&new_dir).map_err(io)?;
        let (mut new_log, _) = RecoveryLog::open(
            &new_dir.join("recovery.log"),
            &new_id,
            &self.root_text,
            &|_: &str| None,
            &|_: &str| true,
            now,
        )
        .map_err(io)?;
        for edit in &pending {
            new_log
                .append_edit(&edit.path, &edit.text, edit.base_hash.as_ref(), now)
                .map_err(io)?;
        }
        drop(new_log);
        // Step 4.
        let current = ContentHash::of_bytes(text.as_bytes());
        self.write_locked(
            &mut state,
            &path,
            PROJECT_FILE,
            PROJECT_FILE,
            &new_text,
            WriteCondition::Hash { hash: current },
        )?;
        // Step 5.
        let paths: BTreeSet<String> = pending.iter().map(|edit| edit.path.clone()).collect();
        for path in paths {
            old_log.append_discarded(&path, now).map_err(io)?;
        }
        drop(old_log);
        Ok(self.root.clone())
    }

    /// Close the session: a final `auto` snapshot if the project changed, then stop the watcher, end
    /// the subscriptions, write the settings and release `session.lock`.
    fn close(&self) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        // Stop the watcher before any session lock. `Debouncer::stop` waits for the handler.
        if let Some(mut watcher) = lock(&self.watcher).take() {
            watcher.stop();
        }
        let changed = lock(&self.first_change).is_some();
        let writable = lock(&self.info).access == ProjectAccess::ReadWrite;
        if let Ok(mut history) = self.lock_gate() {
            if changed
                && writable
                && history.store.is_some()
                && let Err(error) =
                    self.snapshot_locked(&mut history, SnapshotKind::Auto, None, true)
            {
                log::warn!("history: the final snapshot failed: {error}");
            }
            if let Some(settings) = history.settings.as_ref() {
                let _ = self.app_data.save_settings(settings);
            }
        }
        self.closed.store(true, Ordering::SeqCst);
        lock(&self.subscribers).clear();
        lock(&self.state).recovery = None;
        if let Some(file) = lock(&self.lock_file).take() {
            let _ = file.unlock();
        }
    }

    /// Stop the session as a crash would. Only for tests.
    fn abandon(&self) {
        if let Some(mut watcher) = lock(&self.watcher).take() {
            watcher.stop();
        }
        self.closed.store(true, Ordering::SeqCst);
        lock(&self.subscribers).clear();
        lock(&self.state).recovery = None;
        lock(&self.lock_file).take();
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(mut watcher) = self.watcher.lock()
            && let Some(mut watcher) = watcher.take()
        {
            watcher.stop();
        }
    }
}

/// The path of the store for a location.
pub fn store_path(root: &Path, project_dir: &Path, location: HistoryLocation) -> PathBuf {
    match location {
        HistoryLocation::Project => root.join(".panelscribe").join("history"),
        HistoryLocation::AppData => project_dir.join("history"),
    }
}

/// The location that is not `location`.
fn other_location(location: HistoryLocation) -> HistoryLocation {
    match location {
        HistoryLocation::Project => HistoryLocation::AppData,
        HistoryLocation::AppData => HistoryLocation::Project,
    }
}

/// The store that `oldStore` of `settings.json` names (Section 5.6, step 6), or `None`.
///
/// Only the store of the location that is not `active` can be the old store. Thus the backend never
/// removes the active store, also if `settings.json` is damaged. In a cloud folder, the store in
/// `.panelscribe/history/` can belong to a different person. It is never an old store.
///
/// `oldStore` has the text of [`display_path`]. On Windows, that text has no `\\?\` prefix, but the
/// path below the canonical root has it, and `Path` comparison sees two different prefixes. Thus the
/// function compares the two display texts. It gives the path that the backend made, not the text
/// from the file.
fn recorded_old_store(
    recorded: &str,
    root: &Path,
    project_dir: &Path,
    active: HistoryLocation,
    in_cloud: bool,
) -> Option<PathBuf> {
    let location = other_location(active);
    if in_cloud && location == HistoryLocation::Project {
        return None;
    }
    let candidate = store_path(root, project_dir, location);
    (display_path(&candidate) == display_path(Path::new(recorded))).then_some(candidate)
}

/// Remove an old store. The removal never follows a link: it removes the link itself. On Windows, a
/// different program (for example an antivirus program or a sync program) can hold a file for a
/// short time. Then the removal tries again after a delay.
fn remove_old_store(path: &Path) -> io::Result<()> {
    crate::atomic::with_retry(|| match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(path),
        // Windows removes a junction or a link to a folder only with `remove_dir`.
        Ok(metadata) if metadata.file_type().is_symlink() => {
            fs::remove_file(path).or_else(|_| fs::remove_dir(path))
        }
        Ok(_) => fs::remove_file(path),
        Err(error) if crate::paths::is_missing(&error) => Ok(()),
        Err(error) => Err(error),
    })
}

/// Section 5.6, step 7: remove the store that `oldStore` names, then clear `oldStore`.
///
/// If the removal fails, `oldStore` stays. Then the next open and the next change of the location try
/// again. All snapshots of the old store are in the active store before step 6 writes `oldStore`.
/// If `oldStore` names no old store, the function clears it and removes nothing. Returns true if the
/// settings changed.
fn finish_old_store_removal(
    settings: &mut ProjectSettings,
    root: &Path,
    project_dir: &Path,
    active: HistoryLocation,
    in_cloud: bool,
) -> bool {
    let Some(recorded) = settings.old_store.clone() else {
        return false;
    };
    let Some(path) = recorded_old_store(&recorded, root, project_dir, active, in_cloud) else {
        log::warn!("history: oldStore names no old store, the backend removes nothing: {recorded}");
        settings.old_store = None;
        return true;
    };
    match remove_old_store(&path) {
        Ok(()) => {
            settings.old_store = None;
            true
        }
        Err(error) => {
            log::warn!(
                "history: cannot remove the old store {recorded}, the next open tries again: {error}"
            );
            false
        }
    }
}

/// Move a refused store to `history-damaged-<time>` in the same parent folder. The rename moves only a
/// link, not its target.
fn move_damaged_store(dir: &Path, now: Timestamp) -> Option<PathBuf> {
    let target = dir.with_file_name(format!("history-damaged-{}", now.to_id_prefix()));
    match crate::atomic::rename_with_retry(dir, &target) {
        Ok(()) => {
            if let Some(parent) = dir.parent() {
                let _ = sync_folder(parent);
            }
            Some(target)
        }
        Err(error) => {
            log::warn!("history: cannot move the damaged store: {error}");
            None
        }
    }
}

/// The conflict copies of a session, for tests.
#[doc(hidden)]
pub fn conflict_copies(info: &SessionInfo) -> &[ConflictCopy] {
    &info.conflict_copies
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_info::Platform;
    use crate::clock::ManualClock;
    use crate::events::CollectingSink;

    const START: Timestamp = Timestamp::from_millis(1_765_000_000_000);

    struct Fixture {
        _dir: tempfile::TempDir,
        root: PathBuf,
        app: PathBuf,
        clock: Arc<ManualClock>,
    }

    fn project_text(id: &str, version: u32) -> String {
        format!("format_version: {version}\nproject_id: {id}\ntitle: Test\n")
    }

    fn fixture_with(version: u32) -> Fixture {
        let dir = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
        let root = dir.path().join("project");
        let app = dir.path().join("app");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::create_dir_all(&app).unwrap();
        fs::write(
            root.join(PROJECT_FILE),
            project_text(&new_project_id(), version),
        )
        .unwrap();
        fs::write(root.join("notes/a.md"), "first\n").unwrap();
        Fixture {
            _dir: dir,
            root,
            app,
            clock: Arc::new(ManualClock::new(START)),
        }
    }

    fn fixture() -> Fixture {
        fixture_with(SUPPORTED_FORMAT_VERSION)
    }

    fn options() -> SessionOptions {
        SessionOptions {
            gate_wait: Duration::from_millis(200),
            lock_wait: Duration::from_millis(200),
            watch: false,
            quiet_period: Duration::from_millis(20),
            ..SessionOptions::default()
        }
    }

    fn manager(fixture: &Fixture) -> SessionManager {
        SessionManager::with_options(
            AppData::new(fixture.app.clone()),
            fixture.clock.clone(),
            CloudContext::empty(Platform::current()),
            options(),
        )
    }

    fn open(manager: &SessionManager, fixture: &Fixture) -> Arc<Session> {
        let info = manager.open(&fixture.root).unwrap();
        manager.session(&info.session_id).unwrap()
    }

    #[test]
    fn open_makes_the_store_and_the_settings() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let info = session.info();
        assert_eq!(info.access, ProjectAccess::ReadWrite);
        assert_eq!(info.read_only_reason, None);
        let history = info.history.clone().unwrap();
        assert_eq!(history.location, HistoryLocation::Project);
        assert!(!history.location_decided);
        assert!(fixture.root.join(".panelscribe/history/HEAD").is_file());
        assert_eq!(
            fs::read(fixture.root.join(".panelscribe/.gitignore")).unwrap(),
            b"*\n"
        );
        let recent = manager.recent_projects();
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].root, info.root);
        assert!(recent[0].exists);
        let project_dir = manager
            .app_data()
            .project_dir(info.project_id.as_deref().unwrap());
        assert!(project_dir.join("session.lock").is_file());
        assert_eq!(
            manager.open(&fixture.root).unwrap().session_id,
            info.session_id
        );
        manager.close(&info.session_id).unwrap();
        assert_eq!(
            manager.session(&info.session_id).unwrap_err().code,
            ErrorCode::SessionNotFound
        );
        let settings = manager
            .app_data()
            .load_settings(info.project_id.as_deref().unwrap());
        assert_eq!(settings.known_roots, vec![info.root.clone()]);
    }

    #[test]
    fn a_missing_project_file_gives_an_error() {
        let fixture = fixture();
        fs::remove_file(fixture.root.join(PROJECT_FILE)).unwrap();
        let manager = manager(&fixture);
        assert_eq!(
            manager.open(&fixture.root).unwrap_err().code,
            ErrorCode::ProjectFileMissing
        );
    }

    #[test]
    fn a_newer_format_opens_read_only() {
        let fixture = fixture_with(SUPPORTED_FORMAT_VERSION + 1);
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let info = session.info();
        assert_eq!(info.access, ProjectAccess::ReadOnly);
        assert_eq!(info.read_only_reason, Some(ReadOnlyReason::FormatTooNew));
        let error = session
            .write_file("notes/a.md", "x", WriteCondition::Any)
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::ProjectReadOnly);
        assert_eq!(error.message_key, message_keys::READ_ONLY_FORMAT_TOO_NEW);
        assert_eq!(
            error.params.get("found").map(|value| format!("{value:?}")),
            Some(format!(
                "{:?}",
                crate::errors::ParamValue::from(i64::from(SUPPORTED_FORMAT_VERSION + 1))
            ))
        );
        assert_eq!(
            session
                .take_snapshot(SnapshotKind::Auto, None)
                .unwrap_err()
                .code,
            ErrorCode::ProjectReadOnly
        );
        assert_eq!(
            fs::read_to_string(fixture.root.join("notes/a.md")).unwrap(),
            "first\n"
        );
        assert_eq!(session.read_text("notes/a.md").unwrap().text, "first\n");
    }

    #[test]
    fn a_project_file_without_an_id_opens_read_only_without_history() {
        let fixture = fixture();
        fs::write(fixture.root.join(PROJECT_FILE), "format_version: 1\n").unwrap();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let info = session.info();
        assert_eq!(
            info.read_only_reason,
            Some(ReadOnlyReason::ProjectFileInvalid)
        );
        assert!(info.history.is_none());
        assert!(!fixture.root.join(".panelscribe").exists());
        assert_eq!(
            session.create_folder("figures").unwrap_err().message_key,
            message_keys::READ_ONLY_FILE_INVALID
        );
    }

    #[test]
    fn a_second_process_gets_a_read_only_session() {
        let fixture = fixture();
        let first = manager(&fixture);
        let _session = open(&first, &fixture);
        let second = manager(&fixture);
        let other = open(&second, &fixture);
        let info = other.info();
        assert_eq!(
            info.read_only_reason,
            Some(ReadOnlyReason::LockedByOtherProcess)
        );
        assert!(info.history.is_none());
        let error = other
            .write_file("notes/b.md", "x", WriteCondition::Absent)
            .unwrap_err();
        assert_eq!(error.message_key, message_keys::READ_ONLY_LOCKED);
        first.close_all();
        let again = open(&second, &fixture);
        assert!(std::ptr::eq(again.as_ref(), other.as_ref()));
        second.close_all();
        let third = open(&second, &fixture);
        assert_eq!(third.info().access, ProjectAccess::ReadWrite);
    }

    #[test]
    fn writes_check_the_condition() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let first = session.read_text("notes/a.md").unwrap();
        assert_eq!(
            session
                .write_file("notes/a.md", "x", WriteCondition::Absent)
                .unwrap_err()
                .code,
            ErrorCode::FileConflict
        );
        let written = session
            .write_file(
                "notes/a.md",
                "second\n",
                WriteCondition::Hash {
                    hash: first.content_hash.clone(),
                },
            )
            .unwrap();
        assert_eq!(written.content_hash, ContentHash::of_bytes(b"second\n"));
        assert_eq!(
            session
                .write_file(
                    "notes/a.md",
                    "third\n",
                    WriteCondition::Hash {
                        hash: first.content_hash
                    }
                )
                .unwrap_err()
                .code,
            ErrorCode::FileConflict
        );
        session
            .write_file("notes/new.md", "new\n", WriteCondition::Absent)
            .unwrap();
        let missing = session
            .write_file("missing/deeper/x.md", "x", WriteCondition::Absent)
            .unwrap_err();
        assert_eq!(missing.code, ErrorCode::PathNotFound);
        assert_eq!(
            format!("{:?}", missing.params.get("path")),
            format!(
                "{:?}",
                Some(crate::errors::ParamValue::from("missing/deeper"))
            )
        );
        assert_eq!(
            session
                .write_file("notes", "x", WriteCondition::Any)
                .unwrap_err()
                .message_key,
            "error.not_a_file"
        );
        assert_eq!(
            session
                .write_file(".panelscribe/x", "x", WriteCondition::Any)
                .unwrap_err()
                .code,
            ErrorCode::PathReserved
        );
        assert_eq!(
            session
                .write_file("notes/con.md", "x", WriteCondition::Any)
                .unwrap_err()
                .code,
            ErrorCode::PathInvalidName
        );
    }

    #[test]
    fn create_folder_checks_ids() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let error = session.create_folder("Figures").unwrap_err();
        assert_eq!(error.code, ErrorCode::IdInvalid);
        assert_eq!(error.message_key, "id.problem.uppercase");
        session.create_folder("figures/fig-one").unwrap();
        assert!(fixture.root.join("figures/fig-one").is_dir());
        assert_eq!(
            session.create_folder("figures").unwrap_err().code,
            ErrorCode::PathExists
        );
        assert_eq!(
            session.create_folder("notes/a.md").unwrap_err().code,
            ErrorCode::PathExists
        );
        // The check permits an existing part with a name that is not an ID.
        fs::create_dir(fixture.root.join("Old Data")).unwrap();
        session.create_folder("Old Data/new-part").unwrap();
    }

    #[test]
    fn the_trash_keeps_deleted_items() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let entry = session.delete_to_trash("notes").unwrap();
        assert!(!fixture.root.join("notes").exists());
        assert_eq!(session.list_trash().unwrap(), vec![entry.clone()]);
        assert_eq!(
            session.restore_from_trash("nothing").unwrap_err().code,
            ErrorCode::TrashNotFound
        );
        let result = session.restore_from_trash(&entry.entry_id).unwrap();
        assert_eq!(result.restored_path, "notes");
        assert_eq!(
            fs::read_to_string(fixture.root.join("notes/a.md")).unwrap(),
            "first\n"
        );
        assert_eq!(
            session.delete_to_trash("").unwrap_err().code,
            ErrorCode::PathReserved
        );
    }

    #[test]
    fn a_snapshot_restores_the_files() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let sink = CollectingSink::default();
        session.subscribe(Box::new(sink.clone()));
        let milestone = session
            .take_snapshot(SnapshotKind::Milestone, Some("  Draft one "))
            .unwrap();
        assert_eq!(milestone.snapshot.name.as_deref(), Some("Draft one"));
        assert_eq!(
            session
                .take_snapshot(SnapshotKind::Milestone, Some(" "))
                .unwrap_err()
                .code,
            ErrorCode::HistoryNameInvalid
        );
        fixture.clock.advance(Duration::from_secs(5));
        session
            .write_file("notes/a.md", "changed\n", WriteCondition::Any)
            .unwrap();
        session
            .write_file("notes/b.md", "added\n", WriteCondition::Absent)
            .unwrap();
        fixture.clock.advance(Duration::from_secs(5));
        let result = session
            .restore_snapshot(&milestone.snapshot.snapshot_id)
            .unwrap();
        assert_eq!(result.moved_to_trash, vec!["notes/b.md".to_owned()]);
        assert_eq!(
            fs::read_to_string(fixture.root.join("notes/a.md")).unwrap(),
            "first\n"
        );
        assert!(!fixture.root.join("notes/b.md").exists());
        let list = session.list_snapshots().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].snapshot_id, result.before_restore_snapshot_id);
        assert_eq!(list[0].kind, SnapshotKind::BeforeRestore);
        let info = session.info();
        let project_dir = manager
            .app_data()
            .project_dir(info.project_id.as_deref().unwrap());
        assert!(read_bulk(&project_dir).is_none());
        assert!(sink.events().iter().any(|event| matches!(
            event,
            ProjectEvent::HistoryChanged {
                reason: HistoryChangeReason::Snapshot,
                ..
            }
        )));
        assert_eq!(
            session.restore_snapshot("bad").unwrap_err().code,
            ErrorCode::HistoryNotFound
        );
        assert_eq!(
            session
                .restore_snapshot("20251201T000000000Z-00000000")
                .unwrap_err()
                .code,
            ErrorCode::HistoryNotFound
        );
        let size = session.history_size().unwrap();
        assert_eq!(size.snapshot_count, 2);
        assert_eq!(size.milestone_count, 1);
        assert!(size.bytes > 0);
    }

    #[test]
    fn a_busy_gate_gives_history_busy() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let guard = session.gate.lock().unwrap();
        assert_eq!(
            session
                .take_snapshot(SnapshotKind::Auto, None)
                .unwrap_err()
                .code,
            ErrorCode::HistoryBusy
        );
        // The tick does not wait.
        session.tick();
        drop(guard);
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    }

    #[test]
    fn the_recovery_log_keeps_edits_after_a_crash() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let base = session.read_text("notes/a.md").unwrap().content_hash;
        session
            .record_edit("notes/a.md", "unsaved one\n", Some(base.clone()))
            .unwrap();
        session
            .record_edit("notes/c.md", "unsaved two\n", None)
            .unwrap();
        let id = session.info().session_id;
        drop(session);
        manager.abandon(&id);
        let session = open(&manager, &fixture);
        assert_eq!(session.info().recovered_edit_count, 2);
        let state = session.recovery_state().unwrap();
        assert_eq!(state.edits.len(), 2);
        assert_eq!(state.edits[0].path, "notes/a.md");
        assert_eq!(state.edits[0].base_hash, Some(base));
        assert_eq!(state.edits[0].preview, "unsaved one\n");
        assert_eq!(
            session
                .keep_recovered_edits(&["nothing".to_owned()])
                .unwrap_err()
                .code,
            ErrorCode::RecoveryNotFound
        );
        let kept = session
            .keep_recovered_edits(&[state.edits[0].edit_id.clone()])
            .unwrap();
        assert_eq!(kept.written, vec!["notes/a.md".to_owned()]);
        assert!(kept.before_snapshot_id.is_some());
        assert_eq!(
            fs::read_to_string(fixture.root.join("notes/a.md")).unwrap(),
            "unsaved one\n"
        );
        session
            .discard_recovered_edits(&[state.edits[1].edit_id.clone()])
            .unwrap();
        assert!(!fixture.root.join("notes/c.md").exists());
        assert_eq!(session.info().recovered_edit_count, 0);
        let id = session.info().session_id;
        drop(session);
        manager.abandon(&id);
        let session = open(&manager, &fixture);
        assert_eq!(session.info().recovered_edit_count, 0);
    }

    #[test]
    fn a_bulk_change_marks_the_session() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let change = session
            .begin_bulk_change(BulkChangeKind::BulkRewrite)
            .unwrap();
        assert_eq!(change.snapshot.kind, SnapshotKind::BeforeBulkRewrite);
        assert_eq!(
            session
                .begin_bulk_change(BulkChangeKind::Import)
                .unwrap_err()
                .code,
            ErrorCode::BulkActive
        );
        assert_eq!(
            session.dismiss_interrupted_change().unwrap_err().code,
            ErrorCode::BulkActive
        );
        let id = session.info().session_id;
        drop(session);
        manager.abandon(&id);
        let session = open(&manager, &fixture);
        let interrupted = session.info().interrupted_change.unwrap();
        assert_eq!(interrupted.kind, InterruptedKind::BulkRewrite);
        assert_eq!(interrupted.snapshot_id, Some(change.snapshot.snapshot_id));
        assert_eq!(
            session.end_bulk_change().unwrap_err().code,
            ErrorCode::BulkNotActive
        );
        session.dismiss_interrupted_change().unwrap();
        assert!(session.info().interrupted_change.is_none());
        assert!(
            session
                .recovery_state()
                .unwrap()
                .interrupted_change
                .is_none()
        );
        session.begin_bulk_change(BulkChangeKind::Import).unwrap();
        let info = session.end_bulk_change().unwrap();
        assert_eq!(info.access, ProjectAccess::ReadWrite);
    }

    #[test]
    fn a_migration_permits_writes_in_an_old_project() {
        let fixture = fixture();
        let id = new_project_id();
        fs::write(
            fixture.root.join(PROJECT_FILE),
            format!("format_version: 0\nproject_id: {id}\n"),
        )
        .unwrap();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let info = session.info();
        assert_eq!(
            info.read_only_reason,
            Some(ReadOnlyReason::ProjectFileInvalid)
        );
        assert!(
            session
                .begin_bulk_change(BulkChangeKind::Migration)
                .is_err(),
            "version 0 is not valid"
        );
        manager.close_all();
        // A version less than the supported version gives a migration. Version 1 is the first
        // version, so the test changes the gate with a lower supported version: no such project
        // exists in M1. Thus this test checks only the refusal above and the access rule below.
        let state = FileState {
            recovery: None,
            recovered: BTreeMap::new(),
            bulk: Some(BulkChangeRecord {
                format_version: 1,
                kind: InterruptedKind::Migration,
                root: String::new(),
                started_at: START.to_iso(),
                snapshot_id: None,
            }),
        };
        let session = open(&manager, &fixture);
        {
            let mut info = lock(&session.info);
            info.access = ProjectAccess::ReadOnly;
            info.read_only_reason = Some(ReadOnlyReason::FormatNeedsMigration);
        }
        assert!(session.check_file_access(&state).is_ok());
        let no_bulk = FileState {
            recovery: None,
            recovered: BTreeMap::new(),
            bulk: None,
        };
        assert_eq!(
            session.check_file_access(&no_bulk).unwrap_err().message_key,
            message_keys::READ_ONLY_NEEDS_MIGRATION
        );
        assert!(session.check_history_access().is_ok());
    }

    #[test]
    fn the_tick_takes_automatic_snapshots() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        // The first tick of a new store takes the first snapshot.
        manager.tick_all();
        assert_eq!(session.list_snapshots().unwrap().len(), 1);
        session
            .write_file("notes/a.md", "changed\n", WriteCondition::Any)
            .unwrap();
        fixture.clock.advance(Duration::from_secs(9 * 60));
        manager.tick_all();
        assert_eq!(session.list_snapshots().unwrap().len(), 1);
        fixture.clock.advance(Duration::from_secs(60));
        manager.tick_all();
        let list = session.list_snapshots().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].kind, SnapshotKind::Auto);
        // No change: no snapshot.
        fixture.clock.advance(Duration::from_secs(3600));
        manager.tick_all();
        assert_eq!(session.list_snapshots().unwrap().len(), 2);
    }

    /// A write during a snapshot sets the time of the first change again. Thus the next tick stores
    /// the write. Before this rule, the snapshot cleared the time at its end, and no tick and no close
    /// stored a write that the snapshot did not read.
    #[test]
    fn a_write_during_a_snapshot_stays_in_the_history() {
        let fixture = fixture();
        let manager = SessionManager::with_options(
            AppData::new(fixture.app.clone()),
            fixture.clock.clone(),
            CloudContext::empty(Platform::current()),
            SessionOptions {
                // The write below comes in this wait.
                quiet_period: Duration::from_secs(1),
                gate_wait: Duration::from_secs(30),
                ..options()
            },
        );
        let session = open(&manager, &fixture);
        session
            .write_file("notes/a.md", "second\n", WriteCondition::Any)
            .unwrap();
        let snapshot = {
            let session = session.clone();
            std::thread::spawn(move || {
                session.take_snapshot(SnapshotKind::Milestone, Some("During"))
            })
        };
        let end = Instant::now() + Duration::from_secs(10);
        while session.gate.try_lock().is_ok() {
            assert!(Instant::now() < end, "the snapshot did not start");
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(200));
        session
            .write_file("notes/a.md", "third\n", WriteCondition::Any)
            .unwrap();
        snapshot.join().unwrap().unwrap();
        assert!(lock(&session.first_change).is_some());
        fixture.clock.advance(Duration::from_secs(10 * 60));
        manager.tick_all();
        assert!(lock(&session.first_change).is_none());
        let newest = session.list_snapshots().unwrap()[0].snapshot_id.clone();
        let store = lock(&session.gate).store.clone().unwrap();
        let content = store.load(&newest).unwrap();
        assert_eq!(
            store.read_blob(content.files["notes/a.md"].blob).unwrap(),
            b"third\n"
        );
    }

    #[test]
    fn the_retention_removes_old_automatic_snapshots() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        for round in 0..5 {
            session
                .write_file(
                    "notes/a.md",
                    &format!("round {round}\n"),
                    WriteCondition::Any,
                )
                .unwrap();
            session.take_snapshot(SnapshotKind::Auto, None).unwrap();
            fixture.clock.advance(Duration::from_secs(60));
        }
        session
            .take_snapshot(SnapshotKind::Milestone, Some("Keep"))
            .unwrap();
        assert_eq!(session.list_snapshots().unwrap().len(), 6);
        // After two days, the hourly rule keeps one auto snapshot of that hour and the newest.
        fixture.clock.advance(Duration::from_secs(48 * 3600));
        manager.tick_all();
        let list = session.list_snapshots().unwrap();
        assert_eq!(list.len(), 2, "{list:?}");
        assert!(list.iter().any(|item| item.kind == SnapshotKind::Milestone));
        // The retention runs at most one time each hour.
        let settings = manager
            .app_data()
            .load_settings(session.info().project_id.as_deref().unwrap());
        assert!(settings.last_retention_at.is_some());
    }

    #[test]
    fn the_history_moves_to_the_app_data_folder_and_back() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let first = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        let info = session
            .set_history_location(HistoryLocation::AppData)
            .unwrap();
        assert_eq!(info.location, HistoryLocation::AppData);
        assert!(info.location_decided);
        assert!(!fixture.root.join(".panelscribe/history").exists());
        let list = session.list_snapshots().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].snapshot_id, first.snapshot.snapshot_id);
        let settings = manager
            .app_data()
            .load_settings(session.info().project_id.as_deref().unwrap());
        assert_eq!(settings.history_location, Some(HistoryLocation::AppData));
        assert_eq!(settings.old_store, None);
        let back = session
            .set_history_location(HistoryLocation::Project)
            .unwrap();
        assert_eq!(back.location, HistoryLocation::Project);
        assert_eq!(session.list_snapshots().unwrap().len(), 1);
        // The same location only saves the decision.
        let same = session
            .set_history_location(HistoryLocation::Project)
            .unwrap();
        assert_eq!(same.path, back.path);
    }

    #[test]
    fn a_failed_location_change_keeps_the_old_store() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        session.set_step_hook(Some(Arc::new(|step: &str| {
            if step == "settings" {
                Err(io::Error::other("stop"))
            } else {
                Ok(())
            }
        })));
        assert!(
            session
                .set_history_location(HistoryLocation::AppData)
                .is_err()
        );
        session.set_step_hook(None);
        assert_eq!(
            session.info().history.unwrap().location,
            HistoryLocation::Project
        );
        assert_eq!(session.list_snapshots().unwrap().len(), 1);
        // A second try merges into the copy of the first try.
        session
            .set_history_location(HistoryLocation::AppData)
            .unwrap();
        assert_eq!(session.list_snapshots().unwrap().len(), 1);
    }

    #[test]
    fn the_old_store_is_only_the_store_of_the_other_location() {
        let root = Path::new("/home/ada/paper");
        let dir = Path::new("/home/ada/.local/share/panelscribe/projects/x");
        let project_store = store_path(root, dir, HistoryLocation::Project);
        let app_store = store_path(root, dir, HistoryLocation::AppData);
        let text = |path: &Path| display_path(path);
        assert_eq!(
            recorded_old_store(
                &text(&project_store),
                root,
                dir,
                HistoryLocation::AppData,
                false
            ),
            Some(project_store.clone())
        );
        assert_eq!(
            recorded_old_store(
                &text(&app_store),
                root,
                dir,
                HistoryLocation::Project,
                false
            ),
            Some(app_store.clone())
        );
        // Never the active store, never a different folder.
        for (recorded, active) in [
            (text(&project_store), HistoryLocation::Project),
            (text(&app_store), HistoryLocation::AppData),
            ("/home/ada".to_owned(), HistoryLocation::AppData),
            (String::new(), HistoryLocation::AppData),
        ] {
            assert_eq!(
                recorded_old_store(&recorded, root, dir, active, false),
                None,
                "{recorded}"
            );
        }
        // In a cloud folder, the store in the project folder can belong to a different person.
        assert_eq!(
            recorded_old_store(
                &text(&project_store),
                root,
                dir,
                HistoryLocation::AppData,
                true
            ),
            None
        );
    }

    /// The canonical root on Windows has the prefix `\\?\`. `oldStore` has the display text without
    /// it. Before the comparison of display texts, the open did not find the old store on Windows.
    #[cfg(windows)]
    #[test]
    fn the_old_store_text_agrees_with_a_canonical_windows_root() {
        let root = Path::new(r"\\?\C:\Users\Ada\paper");
        let dir = Path::new(r"C:\Users\Ada\AppData\Roaming\panelscribe\projects\x");
        assert_eq!(
            recorded_old_store(
                r"C:\Users\Ada\paper\.panelscribe\history",
                root,
                dir,
                HistoryLocation::AppData,
                false
            ),
            Some(root.join(".panelscribe").join("history"))
        );
    }

    #[test]
    fn a_change_to_the_same_location_removes_a_remaining_old_store() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        session
            .set_history_location(HistoryLocation::AppData)
            .unwrap();
        // The state after an open that could not remove the old store, for example because a sync
        // program held a file on Windows.
        let old = fixture.root.join(".panelscribe/history");
        fs::create_dir_all(old.join("objects/ab")).unwrap();
        fs::write(old.join("objects/ab/cdef"), "x").unwrap();
        let canonical_old = session.root().join(".panelscribe").join("history");
        lock(&session.gate).settings.as_mut().unwrap().old_store =
            Some(display_path(&canonical_old));
        session
            .set_history_location(HistoryLocation::AppData)
            .unwrap();
        assert!(!old.exists());
        let id = session.info().project_id.unwrap();
        assert_eq!(manager.app_data().load_settings(&id).old_store, None);
        assert_eq!(session.list_snapshots().unwrap().len(), 1);
    }

    #[test]
    fn the_open_never_removes_the_active_store() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        let id = session.info().project_id.unwrap();
        let store = session.root().join(".panelscribe").join("history");
        manager.close_all();
        // A damaged `settings.json` names the active store as the old store.
        let mut settings = manager.app_data().load_settings(&id);
        settings.history_location = Some(HistoryLocation::Project);
        settings.old_store = Some(display_path(&store));
        manager.app_data().save_settings(&settings).unwrap();
        let session = open(&manager, &fixture);
        let listed: Vec<String> = session
            .list_snapshots()
            .unwrap()
            .into_iter()
            .map(|item| item.snapshot_id)
            .collect();
        assert!(
            listed.contains(&snapshot.snapshot.snapshot_id),
            "{listed:?}"
        );
        assert_eq!(manager.app_data().load_settings(&id).old_store, None);
    }

    #[cfg(unix)]
    #[test]
    fn the_old_store_removal_removes_a_link_and_not_its_target() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("target");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("keep"), "keep").unwrap();
        let link = temp.path().join("history");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        remove_old_store(&link).unwrap();
        assert!(fs::symlink_metadata(&link).is_err());
        assert_eq!(fs::read(target.join("keep")).unwrap(), b"keep");
        // A missing store counts as removed.
        remove_old_store(&link).unwrap();
    }

    #[test]
    fn a_copy_of_the_folder_gets_a_new_id() {
        let fixture = fixture();
        let copy = fixture.root.with_file_name("copy");
        fs::create_dir_all(copy.join("notes")).unwrap();
        fs::copy(fixture.root.join(PROJECT_FILE), copy.join(PROJECT_FILE)).unwrap();
        let manager = manager(&fixture);
        let first = open(&manager, &fixture);
        let first_info = first.info();
        assert_eq!(
            manager
                .assign_new_project_id(&first_info.session_id)
                .unwrap_err()
                .message_key,
            "error.project_id_not_shared"
        );
        manager.close_all();
        let info = manager.open(&copy).unwrap();
        assert_eq!(info.project_id, first_info.project_id);
        assert_eq!(
            info.project_id_shared_with.as_deref(),
            Some(first_info.root.as_str())
        );
        let session = manager.session(&info.session_id).unwrap();
        session
            .record_edit("notes/x.md", "pending\n", None)
            .unwrap();
        drop(session);
        let new_info = manager.assign_new_project_id(&info.session_id).unwrap();
        assert_ne!(new_info.project_id, info.project_id);
        assert!(new_info.project_id_shared_with.is_none());
        assert_eq!(new_info.access, ProjectAccess::ReadWrite);
        let text = fs::read_to_string(copy.join(PROJECT_FILE)).unwrap();
        assert!(text.contains(new_info.project_id.as_deref().unwrap()));
        assert!(text.contains("title: Test"));
        // The pending edit moved to the log of the new ID.
        assert_eq!(new_info.recovered_edit_count, 1);
        // The old log has no pending edit for this root.
        manager.close_all();
        let old = open(&manager, &fixture);
        assert_eq!(old.info().recovered_edit_count, 0);
    }

    #[test]
    fn events_go_to_the_subscribers() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let sink = CollectingSink::default();
        let id = session.subscribe(Box::new(sink.clone()));
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        assert_eq!(sink.take().len(), 1);
        session.unsubscribe(&id);
        session
            .write_file("notes/a.md", "x\n", WriteCondition::Any)
            .unwrap();
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        assert!(sink.events().is_empty());
    }

    #[test]
    fn the_open_removes_temporary_files() {
        let fixture = fixture();
        let temp = fixture.root.join(format!("notes/{TEMP_FILE_PREFIX}abc"));
        fs::write(&temp, "x").unwrap();
        let excluded = fixture.root.join(format!("exports/{TEMP_FILE_PREFIX}abc"));
        fs::create_dir_all(excluded.parent().unwrap()).unwrap();
        fs::write(&excluded, "x").unwrap();
        let manager = manager(&fixture);
        let _session = open(&manager, &fixture);
        assert!(!temp.exists());
        assert!(excluded.exists());
    }

    #[test]
    fn a_damaged_store_moves_away() {
        let fixture = fixture();
        let store = fixture.root.join(".panelscribe/history");
        fs::create_dir_all(store.join("objects/info")).unwrap();
        fs::write(store.join("objects/info/alternates"), "/elsewhere\n").unwrap();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        let history = session.info().history.unwrap();
        let moved = PathBuf::from(history.damaged_store_moved_to.unwrap());
        assert!(moved.join("objects/info/alternates").is_file());
        assert!(store.join("HEAD").is_file());
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    }

    #[test]
    fn the_case_check_reads_the_volume() {
        let fixture = fixture();
        // The test volume of Linux CI is case-sensitive. macOS and Windows CI use the default
        // volumes, which ignore case.
        let expected = !cfg!(any(target_os = "macos", windows));
        assert_eq!(!volume_ignores_case(&fixture.root), expected);
    }

    #[test]
    fn closed_sessions_refuse_commands() {
        let fixture = fixture();
        let manager = manager(&fixture);
        let session = open(&manager, &fixture);
        manager.close(&session.info().session_id).unwrap();
        assert_eq!(
            session.read_text("notes/a.md").unwrap_err().code,
            ErrorCode::SessionNotFound
        );
        assert_eq!(
            manager.close("nothing").unwrap_err().code,
            ErrorCode::SessionNotFound
        );
    }

    #[test]
    fn the_watcher_reports_changes_of_other_programs() {
        let fixture = fixture();
        let manager = SessionManager::with_options(
            AppData::new(fixture.app.clone()),
            Arc::new(crate::clock::SystemClock),
            CloudContext::empty(Platform::current()),
            SessionOptions {
                watch: true,
                ..options()
            },
        );
        let session = open(&manager, &fixture);
        let sink = CollectingSink::default();
        session.subscribe(Box::new(sink.clone()));
        session
            .write_file("notes/own.md", "own\n", WriteCondition::Absent)
            .unwrap();
        fs::write(fixture.root.join("notes/other.md"), "other\n").unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        let mut paths = BTreeSet::new();
        while Instant::now() < end && !paths.contains("notes/other.md") {
            std::thread::sleep(Duration::from_millis(50));
            for event in sink.take() {
                if let ProjectEvent::FilesChanged { changes, .. } = event {
                    paths.extend(changes.into_iter().map(|change| change.path));
                }
            }
        }
        assert!(paths.contains("notes/other.md"), "{paths:?}");
        assert!(!paths.contains("notes/own.md"), "{paths:?}");
        manager.close_all();
    }

    fn watcher_manager(fixture: &Fixture, limit: usize) -> SessionManager {
        SessionManager::with_options(
            AppData::new(fixture.app.clone()),
            Arc::new(crate::clock::SystemClock),
            CloudContext::empty(Platform::current()),
            SessionOptions {
                watch: true,
                watcher: WatcherConfig {
                    retry_after: Duration::ZERO,
                    test_watch_limit: Some(limit),
                    ..WatcherConfig::default()
                },
                ..options()
            },
        )
    }

    /// Section 8: the limit of watches gives `watcherFailed`. The open does not fail.
    #[test]
    fn a_failed_watcher_start_does_not_stop_the_open() {
        let fixture = fixture();
        let manager = watcher_manager(&fixture, 0);
        let info = manager.open(&fixture.root).unwrap();
        assert_eq!(info.access, ProjectAccess::ReadWrite);
        let session = manager.session(&info.session_id).unwrap();
        let sink = CollectingSink::default();
        session.subscribe(Box::new(sink.clone()));
        let events = sink.take();
        assert!(
            events.iter().any(|event| matches!(
                event,
                ProjectEvent::WatcherFailed { error, .. } if error.code == ErrorCode::WatcherFailed
            )),
            "{events:?}"
        );
        // The file commands work without the watcher.
        session
            .write_file("notes/b.md", "b\n", WriteCondition::Absent)
            .unwrap();
        // A new attempt fails again with the same limit. The session stays open.
        manager.tick_all();
        assert!(session.watcher_error().is_some());
        manager.close_all();
    }

    /// After a failed start, `tick_all` starts the watcher again when the cause no longer applies.
    /// Then the session sends `rescan`. On macOS the watcher uses one watch, thus the limit of one watch does
    /// not stop it.
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn the_watcher_starts_again_when_the_cause_is_gone() {
        let fixture = fixture();
        // The root and the folder `notes` need two watches.
        let manager = watcher_manager(&fixture, 1);
        let session = open(&manager, &fixture);
        assert!(session.watcher_error().is_some());
        let sink = CollectingSink::default();
        session.subscribe(Box::new(sink.clone()));
        fs::remove_dir_all(fixture.root.join("notes")).unwrap();
        manager.tick_all();
        assert!(session.watcher_error().is_none());
        let events = sink.take();
        assert!(
            events
                .iter()
                .any(|event| matches!(event, ProjectEvent::Rescan { .. })),
            "{events:?}"
        );
        fs::write(fixture.root.join("other.md"), "other\n").unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        let mut found = false;
        while Instant::now() < end && !found {
            std::thread::sleep(Duration::from_millis(50));
            found = sink.take().iter().any(|event| {
                matches!(event, ProjectEvent::FilesChanged { changes, .. }
                    if changes.iter().any(|change| change.path == "other.md"))
            });
        }
        assert!(found);
        manager.close_all();
    }
}
