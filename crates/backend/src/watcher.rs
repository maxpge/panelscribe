//! The file watcher of a session (`docs/M1-DESIGN.md`, Section 8).
//!
//! The debouncer of `notify-debouncer-full` collects the events for 200 ms. Its handler sends each
//! batch to a manager thread. The manager thread owns the debouncer. It reads the disk state of each
//! path, removes the own writes of the backend, and gives the changes to the session. It also changes
//! the watches when a folder at the root comes or goes, and when the session moves a folder at the
//! root. The manager never takes a lock of the session.
//!
//! Watch layout:
//! - macOS: one recursive watch on the root. FSEvents has one stream for each watch, with no cost for
//!   each folder. The manager removes the events in the excluded folders.
//! - Linux and Windows: one watch on the root without recursion, and one recursive watch for each
//!   folder at the root, except `.git`, `.panelscribe`, `exports` and the names of FORMAT.md,
//!   Section 12.4. Thus inotify uses no watch in `.git/` and `.panelscribe/history/`, and the events
//!   of a snapshot do not fill the buffer of `ReadDirectoryChangesW`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use notify::event::{AccessKind, AccessMode, ModifyKind};
use notify::{EventKind, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, NoCache, new_debouncer_opt};

use crate::errors::AdapterError;
use crate::exclude::is_excluded;
use crate::hash::ContentHash;
use crate::history::collect::{WalkKind, walk_project};
use crate::project_fs::{MAX_TEXT_BYTES, is_cloud_placeholder};
use crate::types::{ChangeKind, FileChange, ItemKind};

/// The state that the backend expects after its own write.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Expected {
    /// A file with this content.
    File(ContentHash),
    /// No item.
    Absent,
    /// A folder.
    Folder,
    /// A file that the watcher does not hash: larger than 64 MiB, or a cloud placeholder. The backend
    /// writes such a file only in a restore, through a stream.
    Unhashed,
}

#[derive(Debug)]
struct OwnWrite {
    path: String,
    expected: Expected,
    prefix: bool,
    until: Instant,
}

/// The own writes of the backend. An entry stays for 5 s. A later event is an own write if the state
/// on the disk is the expected state. One write can cause many events, thus an entry stays after an
/// event.
#[derive(Debug)]
pub struct OwnWrites {
    entries: Mutex<Vec<OwnWrite>>,
    window: Duration,
}

impl Default for OwnWrites {
    fn default() -> Self {
        OwnWrites::new(Duration::from_secs(5))
    }
}

impl OwnWrites {
    /// Own writes with this time window.
    pub fn new(window: Duration) -> Self {
        OwnWrites {
            entries: Mutex::new(Vec::new()),
            window,
        }
    }

    /// Register a write before the write. A prefix entry matches each path in the folder, but only
    /// with the observed state `Absent`.
    pub fn register(&self, relative: &str, expected: Expected, prefix: bool) {
        let now = Instant::now();
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|entry| entry.until > now);
        entries.push(OwnWrite {
            path: relative.to_owned(),
            expected,
            prefix,
            until: now + self.window,
        });
    }

    /// True if the observed state of the path is the state of an own write.
    pub fn is_own(&self, relative: &str, observed: &Expected) -> bool {
        let now = Instant::now();
        let entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.iter().any(|entry| {
            if entry.until <= now {
                return false;
            }
            if entry.path == relative && &entry.expected == observed {
                return true;
            }
            entry.prefix
                && *observed == Expected::Absent
                && (entry.path.is_empty()
                    || relative
                        .strip_prefix(entry.path.as_str())
                        .is_some_and(|rest| rest.starts_with('/')))
        })
    }
}

/// The settings of a watcher.
#[derive(Clone, Debug)]
pub struct WatcherConfig {
    /// The debounce time (200 ms).
    pub debounce: Duration,
    /// The tick of the debouncer (50 ms).
    pub tick: Duration,
    /// The time that an own write stays (5 s).
    pub own_write_window: Duration,
    /// False on a volume that ignores case. Then the watcher uses the exact name from the folder list.
    pub case_sensitive: bool,
    /// After a failed start, the session tries the start again after this time (60 s).
    pub retry_after: Duration,
    /// Tests only: the start fails after this number of watches, as with the limit of inotify
    /// (`max_user_watches`). `None` in the application.
    #[doc(hidden)]
    pub test_watch_limit: Option<usize>,
}

impl Default for WatcherConfig {
    fn default() -> Self {
        WatcherConfig {
            debounce: Duration::from_millis(200),
            tick: Duration::from_millis(50),
            own_write_window: Duration::from_secs(5),
            case_sensitive: true,
            retry_after: Duration::from_secs(60),
            test_watch_limit: None,
        }
    }
}

/// The result of one debounce batch.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct WatchBatch {
    /// The changes from different programs.
    pub changes: Vec<FileChange>,
    /// Each relative path that the batch examined, also the own writes. The session removes the blob
    /// cache entries of these paths.
    pub paths: Vec<String>,
    /// True if the watcher lost events. Then the session sends `rescan`.
    pub rescan: bool,
    /// True if a program made or removed a name. Then the session scans for conflict copies again.
    pub names_changed: bool,
    /// The error if the watcher stopped.
    pub failed: Option<AdapterError>,
}

/// The largest number of items in a new folder. A larger folder gives `rescan`.
const MAX_NEW_FOLDER_ITEMS: usize = 10_000;

/// The delays of the hash read if a different program holds the file. The manager does not sleep:
/// it keeps the path in a queue and reads the file again when the delay is over. Thus a locked file
/// does not delay the events of other files.
const HASH_RETRY_DELAYS: [Duration; 2] = [Duration::from_millis(250), Duration::from_millis(500)];

/// A file that the manager reads again later.
struct Retry {
    due: Instant,
    /// The number of retries that the manager has put in the queue for this path.
    attempt: usize,
}

/// The function that hashes a file. `None` if the read fails, for example because a different
/// program holds the file (an antivirus or sync program on Windows). `Some(None)` for a file that is
/// too large.
type HashFile = Box<dyn Fn(&Path) -> Option<Option<ContentHash>> + Send + 'static>;

enum Message {
    Events(DebounceEventResult),
    Unwatch(String, Sender<()>),
    Watch(String, Sender<()>),
    Stop,
}

type Handler = Box<dyn Fn(WatchBatch) + Send + 'static>;

/// The watcher of one project folder. It stops on drop.
pub struct ProjectWatcher {
    sender: Sender<Message>,
    thread: Option<JoinHandle<()>>,
}

impl std::fmt::Debug for ProjectWatcher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProjectWatcher").finish_non_exhaustive()
    }
}

/// True if the watches of this system use one recursive watch on the root.
fn recursive_root() -> bool {
    cfg!(target_os = "macos")
}

/// True if a folder at the root gets no watch.
fn is_unwatched_top(name: &str) -> bool {
    is_excluded(&[name])
}

type ProjectDebouncer = Debouncer<notify::RecommendedWatcher, NoCache>;

impl ProjectWatcher {
    /// Start the watcher for the canonical root.
    pub fn start(
        root: &Path,
        config: WatcherConfig,
        own: Arc<OwnWrites>,
        on_batch: Box<dyn Fn(WatchBatch) + Send + 'static>,
    ) -> Result<ProjectWatcher, AdapterError> {
        let (sender, receiver) = mpsc::channel::<Message>();
        let handler_sender = sender.clone();
        let notify_config = notify::Config::default()
            .with_follow_symlinks(false)
            .with_event_kinds(
                notify::event::EventKindMask::CORE | notify::event::EventKindMask::ACCESS_CLOSE,
            );
        let debouncer_config = notify_debouncer_full::Config::default()
            .with_timeout(config.debounce)
            .with_tick_rate(config.tick)
            .with_notify_config(notify_config);
        let mut debouncer: ProjectDebouncer = new_debouncer_opt(
            debouncer_config,
            move |result: DebounceEventResult| {
                let _ = handler_sender.send(Message::Events(result));
            },
            NoCache,
        )
        .map_err(|_| AdapterError::watcher_failed())?;

        let mut watches = 0usize;
        let mut watch = |path: &Path, mode: RecursiveMode| -> Result<(), AdapterError> {
            watches += 1;
            if config.test_watch_limit.is_some_and(|limit| watches > limit) {
                return Err(AdapterError::watcher_failed());
            }
            debouncer
                .watch(path, mode)
                .map_err(|_| AdapterError::watcher_failed())
        };
        if recursive_root() {
            watch(root, RecursiveMode::Recursive)?;
        } else {
            watch(root, RecursiveMode::NonRecursive)?;
            for name in top_folders(root) {
                watch(&root.join(&name), RecursiveMode::Recursive)?;
            }
        }

        let known = initial_known(root);
        let mut manager = Manager {
            root: root.to_path_buf(),
            config,
            own,
            known,
            on_batch,
            debouncer: Some(debouncer),
            watched_tops: if recursive_root() {
                BTreeSet::new()
            } else {
                top_folders(root).into_iter().collect()
            },
            retry: BTreeMap::new(),
            hash_file: Box::new(hash_file),
        };
        let thread = std::thread::Builder::new()
            .name("panelscribe-watcher".to_owned())
            .spawn(move || manager.run(receiver))
            .map_err(|_| AdapterError::watcher_failed())?;
        Ok(ProjectWatcher {
            sender,
            thread: Some(thread),
        })
    }

    /// Remove the watch of a folder at the root before a move or a rename of that folder. On Windows,
    /// an open watch handle on a folder can stop a rename of the folder. Does nothing for a deeper path.
    pub fn unwatch_top(&self, relative: &str) {
        if relative.contains('/') || recursive_root() {
            return;
        }
        let (reply, wait) = mpsc::channel();
        if self
            .sender
            .send(Message::Unwatch(relative.to_owned(), reply))
            .is_ok()
        {
            let _ = wait.recv_timeout(Duration::from_secs(5));
        }
    }

    /// Add the watch of a folder at the root again, if the folder exists.
    pub fn rewatch_top(&self, relative: &str) {
        if relative.contains('/') || recursive_root() {
            return;
        }
        let (reply, wait) = mpsc::channel();
        if self
            .sender
            .send(Message::Watch(relative.to_owned(), reply))
            .is_ok()
        {
            let _ = wait.recv_timeout(Duration::from_secs(5));
        }
    }

    /// Stop the watcher. `Debouncer::stop` waits until the event handler returns. After this call, the
    /// watcher sends no batch.
    pub fn stop(&mut self) {
        let _ = self.sender.send(Message::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for ProjectWatcher {
    fn drop(&mut self) {
        self.stop();
    }
}

/// The folders at the root that get a recursive watch.
fn top_folders(root: &Path) -> Vec<String> {
    let Ok(items) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut names: Vec<String> = items
        .flatten()
        .filter(|item| item.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|item| item.file_name().into_string().ok())
        .filter(|name| !is_unwatched_top(name))
        .collect();
    names.sort();
    names
}

/// The known paths at the start: each file and folder of the walk.
fn initial_known(root: &Path) -> BTreeMap<String, ItemKind> {
    let mut known = BTreeMap::new();
    if let Ok(walk) = walk_project(root, "", Some(1_000_000)) {
        for item in walk.items {
            let kind = match item.kind {
                WalkKind::File => ItemKind::File,
                WalkKind::Folder => ItemKind::Folder,
            };
            known.insert(item.relative, kind);
        }
    }
    known
}

struct Manager {
    root: PathBuf,
    config: WatcherConfig,
    own: Arc<OwnWrites>,
    known: BTreeMap<String, ItemKind>,
    on_batch: Handler,
    debouncer: Option<ProjectDebouncer>,
    watched_tops: BTreeSet<String>,
    retry: BTreeMap<String, Retry>,
    hash_file: HashFile,
}

/// The state of one path on the disk.
enum DiskState {
    File(Option<ContentHash>),
    Folder,
    Absent,
}

impl Manager {
    fn run(&mut self, receiver: Receiver<Message>) {
        loop {
            self.retry_due(Instant::now());
            let message = match self.retry.values().map(|retry| retry.due).min() {
                None => match receiver.recv() {
                    Ok(message) => message,
                    Err(_) => break,
                },
                Some(due) => {
                    match receiver.recv_timeout(due.saturating_duration_since(Instant::now())) {
                        Ok(message) => message,
                        Err(RecvTimeoutError::Timeout) => continue,
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
            };
            match message {
                Message::Events(result) => self.handle(result),
                Message::Unwatch(name, reply) => {
                    if let Some(debouncer) = self.debouncer.as_mut()
                        && self.watched_tops.remove(&name)
                    {
                        let _ = debouncer.unwatch(self.root.join(&name));
                    }
                    let _ = reply.send(());
                }
                Message::Watch(name, reply) => {
                    self.watch_top(&name);
                    let _ = reply.send(());
                }
                Message::Stop => break,
            }
        }
        if let Some(debouncer) = self.debouncer.take() {
            debouncer.stop();
        }
    }

    fn watch_top(&mut self, name: &str) {
        if recursive_root() || is_unwatched_top(name) || self.watched_tops.contains(name) {
            return;
        }
        let path = self.root.join(name);
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) {
            return;
        }
        if let Some(debouncer) = self.debouncer.as_mut() {
            match debouncer.watch(&path, RecursiveMode::Recursive) {
                Ok(()) => {
                    self.watched_tops.insert(name.to_owned());
                }
                Err(error) => {
                    if matches!(error.kind, notify::ErrorKind::MaxFilesWatch) {
                        (self.on_batch)(WatchBatch {
                            failed: Some(AdapterError::watcher_failed()),
                            ..WatchBatch::default()
                        });
                    }
                }
            }
        }
    }

    fn relative(&self, path: &Path) -> Option<String> {
        let rest = path.strip_prefix(&self.root).ok()?;
        let mut parts = Vec::new();
        for part in rest.components() {
            match part {
                std::path::Component::Normal(name) => parts.push(name.to_str()?.to_owned()),
                _ => return None,
            }
        }
        if parts.is_empty() {
            return None;
        }
        let refs: Vec<&str> = parts.iter().map(String::as_str).collect();
        if is_excluded(&refs) {
            return None;
        }
        Some(parts.join("/"))
    }

    /// True for a path in an excluded folder of the project, or for an excluded item. False for the
    /// root, for a path outside the root and for a name that is not UTF-8.
    fn is_excluded_path(&self, path: &Path) -> bool {
        let Ok(rest) = path.strip_prefix(&self.root) else {
            return false;
        };
        let mut parts = Vec::new();
        for part in rest.components() {
            match part {
                std::path::Component::Normal(name) => match name.to_str() {
                    Some(name) => parts.push(name),
                    None => return false,
                },
                _ => return false,
            }
        }
        is_excluded(&parts)
    }

    fn handle(&mut self, result: DebounceEventResult) {
        let events = match result {
            Ok(events) => events,
            Err(errors) => {
                let failed = errors
                    .iter()
                    .any(|error| matches!(error.kind, notify::ErrorKind::MaxFilesWatch));
                self.known = initial_known(&self.root);
                self.retry.clear();
                (self.on_batch)(WatchBatch {
                    rescan: !failed,
                    failed: failed.then(AdapterError::watcher_failed),
                    ..WatchBatch::default()
                });
                return;
            }
        };
        let mut rescan = false;
        let mut paths: BTreeSet<String> = BTreeSet::new();
        for event in &events {
            // On macOS, FSEvents sets the rescan flag for a folder with many changes, for example
            // `.git` or `.panelscribe/history`. A flag for paths in excluded folders only does not
            // change the project. An event with no path, or with a path outside the excluded
            // folders, causes a full rescan.
            if event.need_rescan()
                && (event.paths.is_empty()
                    || event.paths.iter().any(|path| !self.is_excluded_path(path)))
            {
                rescan = true;
            }
            let keep = matches!(
                event.kind,
                EventKind::Create(_)
                    | EventKind::Remove(_)
                    | EventKind::Modify(
                        ModifyKind::Data(_)
                            | ModifyKind::Name(_)
                            | ModifyKind::Any
                            | ModifyKind::Other
                    )
                    | EventKind::Access(AccessKind::Close(AccessMode::Write))
                    | EventKind::Any
                    | EventKind::Other
            );
            if !keep {
                continue;
            }
            for path in &event.paths {
                if let Some(relative) = self.relative(path) {
                    paths.insert(relative);
                }
            }
        }
        if rescan {
            self.known = initial_known(&self.root);
            self.retry.clear();
            for name in top_folders(&self.root) {
                self.watch_top(&name);
            }
            (self.on_batch)(WatchBatch {
                rescan: true,
                paths: paths.into_iter().collect(),
                names_changed: true,
                ..WatchBatch::default()
            });
            return;
        }
        self.process(paths);
    }

    /// Examine again the files that a different program held, when their delay is over.
    fn retry_due(&mut self, now: Instant) {
        let due: BTreeSet<String> = self
            .retry
            .iter()
            .filter(|(_, retry)| retry.due <= now)
            .map(|(path, _)| path.clone())
            .collect();
        self.process(due);
    }

    /// Put a path that a different program holds in the retry queue. Give false after the last
    /// retry. Then the caller reports the file with no hash.
    fn hold_for_retry(&mut self, relative: &str) -> bool {
        let attempt = self.retry.get(relative).map_or(0, |retry| retry.attempt);
        match HASH_RETRY_DELAYS.get(attempt) {
            Some(delay) => {
                self.retry.insert(
                    relative.to_owned(),
                    Retry {
                        due: Instant::now() + *delay,
                        attempt: attempt + 1,
                    },
                );
                true
            }
            None => {
                self.retry.remove(relative);
                false
            }
        }
    }

    /// Examine the paths and send one batch with the changes.
    fn process(&mut self, mut paths: BTreeSet<String>) {
        if paths.is_empty() {
            return;
        }
        // On a volume that ignores case, also examine the stored spelling of each name.
        if !self.config.case_sensitive {
            let extra: Vec<String> = paths
                .iter()
                .filter_map(|relative| self.stored_spelling(relative))
                .collect();
            paths.extend(extra);
        }
        let mut batch = WatchBatch::default();
        let mut sent: BTreeSet<String> = BTreeSet::new();
        for relative in paths {
            self.examine(&relative, &mut batch, &mut sent);
            if batch.rescan {
                break;
            }
        }
        if batch.rescan {
            self.known = initial_known(&self.root);
            self.retry.clear();
            batch.changes.clear();
        }
        batch.changes.sort_by(|a, b| a.path.cmp(&b.path));
        if !batch.changes.is_empty() || batch.rescan || !batch.paths.is_empty() {
            (self.on_batch)(batch);
        }
    }

    /// The stored spelling of the last name, if it differs from the given spelling.
    fn stored_spelling(&self, relative: &str) -> Option<String> {
        let (parent, name) = match relative.rsplit_once('/') {
            Some((parent, name)) => (parent.to_owned(), name),
            None => (String::new(), relative),
        };
        let folder = if parent.is_empty() {
            self.root.clone()
        } else {
            self.root.join(&parent)
        };
        let folded = name.to_lowercase();
        let items = fs::read_dir(folder).ok()?;
        for item in items.flatten() {
            let Ok(stored) = item.file_name().into_string() else {
                continue;
            };
            if stored != name && stored.to_lowercase() == folded {
                return Some(if parent.is_empty() {
                    stored
                } else {
                    format!("{parent}/{stored}")
                });
            }
        }
        None
    }

    /// True if the item exists with this exact spelling.
    fn exists_exact(&self, relative: &str) -> bool {
        if self.config.case_sensitive {
            return true;
        }
        let (parent, name) = match relative.rsplit_once('/') {
            Some((parent, name)) => (self.root.join(parent), name),
            None => (self.root.clone(), relative),
        };
        fs::read_dir(parent).is_ok_and(|items| {
            items
                .flatten()
                .any(|item| item.file_name().to_str() == Some(name))
        })
    }

    /// The state of a path on the disk. `None` if the read of a file fails, for example because a
    /// different program holds the file.
    fn disk_state(&self, relative: &str) -> Option<DiskState> {
        let path = self.root.join(relative);
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            return Some(DiskState::Absent);
        };
        if !self.exists_exact(relative) {
            return Some(DiskState::Absent);
        }
        if metadata.is_dir() {
            return Some(DiskState::Folder);
        }
        if !metadata.is_file() || metadata.len() > MAX_TEXT_BYTES || is_cloud_placeholder(&metadata)
        {
            return Some(DiskState::File(None));
        }
        (self.hash_file)(&path).map(DiskState::File)
    }

    /// The state of a path, or `None` when the path is in the retry queue.
    fn state_or_retry(&mut self, relative: &str) -> Option<DiskState> {
        match self.disk_state(relative) {
            Some(state) => {
                self.retry.remove(relative);
                Some(state)
            }
            None if self.hold_for_retry(relative) => None,
            None => Some(DiskState::File(None)),
        }
    }

    fn push(&self, batch: &mut WatchBatch, sent: &mut BTreeSet<String>, change: FileChange) {
        if sent.insert(change.path.clone()) {
            batch.changes.push(change);
        }
    }

    fn examine(&mut self, relative: &str, batch: &mut WatchBatch, sent: &mut BTreeSet<String>) {
        let Some(state) = self.state_or_retry(relative) else {
            return;
        };
        batch.paths.push(relative.to_owned());
        let previous = self.known.get(relative).copied();
        match state {
            DiskState::Absent => {
                if previous.is_none() {
                    return;
                }
                batch.names_changed = true;
                let below: Vec<String> = self
                    .known
                    .range(format!("{relative}/")..)
                    .take_while(|(path, _)| path.starts_with(&format!("{relative}/")))
                    .map(|(path, _)| path.clone())
                    .collect();
                for path in below.iter().rev() {
                    let kind = self.known.remove(path).unwrap_or(ItemKind::File);
                    batch.paths.push(path.clone());
                    if !self.own.is_own(path, &Expected::Absent) {
                        self.push(
                            batch,
                            sent,
                            FileChange {
                                path: path.clone(),
                                change: ChangeKind::Removed,
                                kind,
                                content_hash: None,
                            },
                        );
                    }
                }
                let kind = self.known.remove(relative).unwrap_or(ItemKind::File);
                if kind == ItemKind::Folder && !relative.contains('/') {
                    self.watched_tops.remove(relative);
                }
                if !self.own.is_own(relative, &Expected::Absent) {
                    self.push(
                        batch,
                        sent,
                        FileChange {
                            path: relative.to_owned(),
                            change: ChangeKind::Removed,
                            kind,
                            content_hash: None,
                        },
                    );
                }
            }
            DiskState::Folder => {
                if previous == Some(ItemKind::Folder) {
                    return;
                }
                batch.names_changed = true;
                self.known.insert(relative.to_owned(), ItemKind::Folder);
                if !relative.contains('/') {
                    self.watch_top(relative);
                }
                if !self.own.is_own(relative, &Expected::Folder) {
                    self.push(
                        batch,
                        sent,
                        FileChange {
                            path: relative.to_owned(),
                            change: if previous.is_some() {
                                ChangeKind::Modified
                            } else {
                                ChangeKind::Created
                            },
                            kind: ItemKind::Folder,
                            content_hash: None,
                        },
                    );
                }
                // A file that a program writes in a new folder before the watch of that folder
                // exists gives no event. The walk finds such files.
                let Ok(walk) = walk_project(&self.root, relative, Some(MAX_NEW_FOLDER_ITEMS + 1))
                else {
                    return;
                };
                if walk.items.len() > MAX_NEW_FOLDER_ITEMS {
                    batch.rescan = true;
                    return;
                }
                for item in walk.items {
                    if self.known.contains_key(&item.relative) {
                        continue;
                    }
                    let (kind, state) = match item.kind {
                        WalkKind::Folder => (ItemKind::Folder, DiskState::Folder),
                        WalkKind::File => match self.state_or_retry(&item.relative) {
                            Some(state) => (ItemKind::File, state),
                            // The retry examines the file again and reports it as new.
                            None => continue,
                        },
                    };
                    self.known.insert(item.relative.clone(), kind);
                    batch.paths.push(item.relative.clone());
                    let (observed, hash) = match state {
                        DiskState::File(Some(hash)) => (Expected::File(hash.clone()), Some(hash)),
                        DiskState::File(None) => (Expected::Unhashed, None),
                        _ => (Expected::Folder, None),
                    };
                    if self.own.is_own(&item.relative, &observed) {
                        continue;
                    }
                    self.push(
                        batch,
                        sent,
                        FileChange {
                            path: item.relative,
                            change: ChangeKind::Created,
                            kind,
                            content_hash: hash,
                        },
                    );
                }
            }
            DiskState::File(hash) => {
                if previous.is_none() {
                    batch.names_changed = true;
                }
                if previous == Some(ItemKind::Folder) {
                    // A folder became a file: the content of the folder does not exist now.
                    let below: Vec<String> = self
                        .known
                        .range(format!("{relative}/")..)
                        .take_while(|(path, _)| path.starts_with(&format!("{relative}/")))
                        .map(|(path, _)| path.clone())
                        .collect();
                    for path in below {
                        let kind = self.known.remove(&path).unwrap_or(ItemKind::File);
                        self.push(
                            batch,
                            sent,
                            FileChange {
                                path,
                                change: ChangeKind::Removed,
                                kind,
                                content_hash: None,
                            },
                        );
                    }
                }
                self.known.insert(relative.to_owned(), ItemKind::File);
                let observed = match &hash {
                    Some(hash) => Expected::File(hash.clone()),
                    None => Expected::Unhashed,
                };
                if self.own.is_own(relative, &observed) {
                    return;
                }
                self.push(
                    batch,
                    sent,
                    FileChange {
                        path: relative.to_owned(),
                        change: if previous.is_some() {
                            ChangeKind::Modified
                        } else {
                            ChangeKind::Created
                        },
                        kind: ItemKind::File,
                        content_hash: hash,
                    },
                );
            }
        }
    }
}

/// Hash a file. `None` if the read fails. If a different program holds the file, the manager reads
/// it again after 250 ms, then after 500 ms (`HASH_RETRY_DELAYS`). Then it reports the file with no
/// hash. The watcher does not wait for a later event, because a later event possibly does not come.
fn hash_file(path: &Path) -> Option<Option<ContentHash>> {
    match crate::project_fs::read_limited(path, MAX_TEXT_BYTES) {
        Ok(Some(bytes)) => Some(Some(ContentHash::of_bytes(&bytes))),
        Ok(None) => Some(None),
        Err(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_writes_match_the_expected_state() {
        let own = OwnWrites::default();
        let hash = ContentHash::of_bytes(b"a");
        own.register("results/a.md", Expected::File(hash.clone()), false);
        assert!(own.is_own("results/a.md", &Expected::File(hash)));
        assert!(!own.is_own("results/a.md", &Expected::File(ContentHash::of_bytes(b"b"))));
        assert!(!own.is_own("results/b.md", &Expected::Absent));

        own.register("figures/growth", Expected::Absent, true);
        assert!(own.is_own("figures/growth", &Expected::Absent));
        assert!(own.is_own("figures/growth/legend.md", &Expected::Absent));
        assert!(!own.is_own("figures/growth/legend.md", &Expected::Folder));
        assert!(!own.is_own("figures/growthx", &Expected::Absent));
    }

    #[test]
    fn own_writes_end_after_the_window() {
        let own = OwnWrites::new(Duration::from_millis(1));
        own.register("a", Expected::Absent, false);
        std::thread::sleep(Duration::from_millis(5));
        assert!(!own.is_own("a", &Expected::Absent));
    }

    #[test]
    fn unwatched_folders_are_the_excluded_names() {
        assert!(is_unwatched_top(".git"));
        assert!(is_unwatched_top(".panelscribe"));
        assert!(is_unwatched_top("exports"));
        assert!(is_unwatched_top(".Trash-1000"));
        assert!(!is_unwatched_top("figures"));
    }

    /// A manager with no debouncer. The test gives the events to `handle` directly.
    fn test_manager(root: &Path) -> (Manager, Receiver<WatchBatch>) {
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        let manager = Manager {
            root: root.to_path_buf(),
            config: WatcherConfig::default(),
            own: Arc::new(OwnWrites::default()),
            known: initial_known(root),
            on_batch: Box::new(move |batch| {
                let _ = sender.lock().unwrap().send(batch);
            }),
            debouncer: None,
            watched_tops: BTreeSet::new(),
            retry: BTreeMap::new(),
            hash_file: Box::new(hash_file),
        };
        (manager, receiver)
    }

    fn rescan_event(paths: &[PathBuf]) -> DebounceEventResult {
        let mut event = notify::Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan);
        for path in paths {
            event = event.add_path(path.clone());
        }
        Ok(vec![notify_debouncer_full::DebouncedEvent::new(
            event,
            Instant::now(),
        )])
    }

    #[test]
    fn a_rescan_flag_for_excluded_folders_only_causes_no_rescan() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join(".git/objects")).unwrap();
        fs::create_dir_all(root.join(".panelscribe/history")).unwrap();
        fs::create_dir(root.join("results")).unwrap();
        let (mut manager, receiver) = test_manager(&root);

        manager.handle(rescan_event(&[
            root.join(".git/objects"),
            root.join(".panelscribe/history"),
        ]));
        assert!(receiver.try_recv().is_err());

        for paths in [
            vec![root.join("results")],
            vec![root.join(".git"), root.join("results")],
            vec![root.clone()],
            Vec::new(),
        ] {
            manager.handle(rescan_event(&paths));
            let batch = receiver.try_recv().unwrap();
            assert!(batch.rescan, "{paths:?}");
        }
    }

    /// A hash function that fails for `locked.md` until `failures` is zero.
    fn locked_reader(failures: Arc<std::sync::atomic::AtomicUsize>) -> HashFile {
        use std::sync::atomic::Ordering;
        Box::new(move |path: &Path| {
            if path.ends_with("locked.md")
                && failures
                    .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                    .is_ok()
            {
                return None;
            }
            hash_file(path)
        })
    }

    fn modified_event(paths: &[PathBuf]) -> DebounceEventResult {
        let mut event = notify::Event::new(EventKind::Modify(ModifyKind::Data(
            notify::event::DataChange::Content,
        )));
        for path in paths {
            event = event.add_path(path.clone());
        }
        Ok(vec![notify_debouncer_full::DebouncedEvent::new(
            event,
            Instant::now(),
        )])
    }

    #[test]
    fn a_locked_file_does_not_delay_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("results")).unwrap();
        let (mut manager, receiver) = test_manager(&root);
        let failures = Arc::new(std::sync::atomic::AtomicUsize::new(2));
        manager.hash_file = locked_reader(failures.clone());
        fs::write(root.join("results/locked.md"), "l").unwrap();
        fs::write(root.join("results/free.md"), "f").unwrap();

        let start = Instant::now();
        manager.handle(modified_event(&[
            root.join("results/locked.md"),
            root.join("results/free.md"),
        ]));
        // The manager does not sleep for the locked file.
        assert!(start.elapsed() < Duration::from_millis(200));
        let batch = receiver.try_recv().unwrap();
        let paths: Vec<&str> = batch.changes.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths, ["results/free.md"]);
        assert_eq!(manager.retry.len(), 1);

        // Before the delay is over, nothing happens.
        manager.retry_due(Instant::now());
        assert!(receiver.try_recv().is_err());

        // The first retry fails again, and the second retry reads the file.
        manager.retry_due(Instant::now() + Duration::from_secs(10));
        assert!(receiver.try_recv().is_err());
        assert_eq!(manager.retry["results/locked.md"].attempt, 2);
        manager.retry_due(Instant::now() + Duration::from_secs(10));
        let batch = receiver.try_recv().unwrap();
        assert_eq!(batch.changes.len(), 1);
        assert_eq!(batch.changes[0].path, "results/locked.md");
        assert_eq!(batch.changes[0].change, ChangeKind::Created);
        assert_eq!(
            batch.changes[0].content_hash,
            Some(ContentHash::of_bytes(b"l"))
        );
        assert!(manager.retry.is_empty());
    }

    #[test]
    fn a_file_that_stays_locked_is_reported_with_no_hash() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("results")).unwrap();
        let (mut manager, receiver) = test_manager(&root);
        manager.hash_file =
            locked_reader(Arc::new(std::sync::atomic::AtomicUsize::new(usize::MAX)));
        // A new folder: the walk of the folder finds the locked file.
        fs::create_dir(root.join("figures")).unwrap();
        fs::write(root.join("figures/locked.md"), "l").unwrap();
        manager.handle(modified_event(&[root.join("figures")]));
        let batch = receiver.try_recv().unwrap();
        let paths: Vec<&str> = batch.changes.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths, ["figures"]);

        manager.retry_due(Instant::now() + Duration::from_secs(10));
        assert!(receiver.try_recv().is_err());
        manager.retry_due(Instant::now() + Duration::from_secs(10));
        let batch = receiver.try_recv().unwrap();
        assert_eq!(batch.changes.len(), 1);
        assert_eq!(batch.changes[0].path, "figures/locked.md");
        assert_eq!(batch.changes[0].change, ChangeKind::Created);
        assert_eq!(batch.changes[0].content_hash, None);
        assert!(manager.retry.is_empty());
    }

    #[test]
    fn the_manager_thread_retries_a_locked_file_without_a_new_event() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("results")).unwrap();
        let (mut manager, receiver) = test_manager(&root);
        manager.hash_file = locked_reader(Arc::new(std::sync::atomic::AtomicUsize::new(1)));
        fs::write(root.join("results/locked.md"), "l").unwrap();
        let (sender, messages) = mpsc::channel();
        let thread = std::thread::spawn(move || manager.run(messages));
        sender
            .send(Message::Events(modified_event(&[
                root.join("results/locked.md")
            ])))
            .unwrap();
        let batch = receiver.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(batch.changes.len(), 1);
        assert_eq!(batch.changes[0].path, "results/locked.md");
        assert_eq!(
            batch.changes[0].content_hash,
            Some(ContentHash::of_bytes(b"l"))
        );
        sender.send(Message::Stop).unwrap();
        thread.join().unwrap();
    }

    #[test]
    fn the_watcher_reports_a_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("results")).unwrap();
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        let mut watcher = ProjectWatcher::start(
            &root,
            WatcherConfig::default(),
            Arc::new(OwnWrites::default()),
            Box::new(move |batch| {
                let _ = sender.lock().unwrap().send(batch);
            }),
        )
        .unwrap();
        fs::write(root.join("results/a.md"), "a").unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut found = false;
        while Instant::now() < deadline && !found {
            if let Ok(batch) = receiver.recv_timeout(Duration::from_millis(100)) {
                found = batch.changes.iter().any(|change| {
                    change.path == "results/a.md"
                        && change.change == ChangeKind::Created
                        && change.content_hash == Some(ContentHash::of_bytes(b"a"))
                });
            }
        }
        watcher.stop();
        assert!(found);
    }
}
