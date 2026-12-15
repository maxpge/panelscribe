//! The history store: a bare Git repository with SHA-1 object IDs (FORMAT.md, Section 12.1).
//!
//! The backend makes and reads the store with `gix`. It never starts the `git` program and never reads
//! the Git configuration of the user. `gix` does not flush to the disk. Thus this module flushes each
//! new object and each new reference itself (`docs/M1-DESIGN.md`, Section 5.2).
//!
//! The store keeps only the path. Each operation opens the repository again. The open reads only the
//! fixed `config` file and `HEAD`, and the caller holds the history gate.

pub mod collect;
pub mod layout;
pub mod linked;
pub mod manifest;
pub mod prune;
pub mod restore;
pub mod retention;
pub mod transfer;

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use gix::ObjectId;

use crate::atomic::{atomic_write, sync_folder};
use crate::clock::{Timestamp, new_time_id};
use crate::errors::AdapterError;
use crate::hash::{ContentHash, StreamHasher};
use crate::project_fs::is_cloud_placeholder;
use crate::types::{
    LargeFile, LinkedFileNotStored, SkipReason, SkippedFile, SnapshotInfo, SnapshotKind,
    SnapshotResult,
};

use collect::{BlobCache, ExactReader, ReadProblem, StatKey, walk_project};
use linked::{LinkCheck, LinkPolicy, find_link_declarations};
use manifest::{
    CommitMeta, HashOnlyFile, LINKED_PREFIX, LinkedFileRecord, MANIFEST_FORMAT_VERSION,
    MANIFEST_PATH, SnapshotManifest, commit_message, parse_commit_message, parse_reference_name,
    reference_name,
};

pub use layout::{LayoutProblem, check_store_layout};
pub use prune::PruneReport;

/// A file of 64 MiB or less goes through memory. A larger file goes through a stream.
pub const MAX_MEMORY_BLOB: u64 = 64 * 1024 * 1024;

/// The default limit for files with only a hash: 2 GiB.
pub const HASH_ONLY_ABOVE: u64 = 2 * 1024 * 1024 * 1024;

/// The default limit for the warning about large files: 50 MiB.
pub const WARN_ABOVE: u64 = 50 * 1024 * 1024;

/// The number of threads that flush objects.
const FLUSH_THREADS: usize = 8;

/// An error of the history store.
#[derive(Debug)]
pub enum HistoryError {
    /// The layout check refused the store.
    Layout(LayoutProblem),
    /// The store cannot open or read an object, or a snapshot is not valid.
    Damaged(String),
    /// A snapshot refers to an object that the store does not contain.
    ObjectMissing(String),
    /// The snapshot ID is unknown.
    NotFound(String),
    /// A different input or output error.
    Io(io::Error),
}

impl std::fmt::Display for HistoryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HistoryError::Layout(problem) => write!(f, "the store layout is not valid: {problem}"),
            HistoryError::Damaged(text) => write!(f, "the store is damaged: {text}"),
            HistoryError::ObjectMissing(id) => write!(f, "an object of snapshot {id} is missing"),
            HistoryError::NotFound(id) => write!(f, "snapshot {id} is unknown"),
            HistoryError::Io(error) => write!(f, "input or output error: {error}"),
        }
    }
}

impl std::error::Error for HistoryError {}

impl From<io::Error> for HistoryError {
    fn from(error: io::Error) -> Self {
        HistoryError::Io(error)
    }
}

impl HistoryError {
    /// The error for the frontend. `store` is the path of the store for `error.history_damaged`.
    /// An input or output error names `history` only, because the store can be in the application
    /// data folder.
    pub fn to_adapter(&self, store: &str) -> AdapterError {
        match self {
            HistoryError::Layout(_) | HistoryError::Damaged(_) => {
                AdapterError::history_damaged(store)
            }
            HistoryError::ObjectMissing(id) => AdapterError::history_object_missing(id),
            HistoryError::NotFound(id) => AdapterError::snapshot_not_found(id),
            HistoryError::Io(error) => AdapterError::from_io(error, "history"),
        }
    }
}

fn damaged(error: impl std::fmt::Display) -> HistoryError {
    HistoryError::Damaged(error.to_string())
}

/// One snapshot of the list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SnapshotRecord {
    /// The data for the frontend.
    pub info: SnapshotInfo,
    /// The snapshot time.
    pub created: Timestamp,
    /// The commit.
    pub commit: ObjectId,
    /// The root tree.
    pub tree: ObjectId,
    /// The reference name.
    pub reference: String,
}

/// One file of a snapshot tree.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TreeFile {
    /// The blob.
    pub blob: ObjectId,
    /// True for the mode `100755`.
    pub executable: bool,
}

/// The checked content of a snapshot.
#[derive(Clone, Debug)]
pub struct SnapshotContent {
    /// The snapshot.
    pub record: SnapshotRecord,
    /// The project files, by relative path.
    pub files: BTreeMap<String, TreeFile>,
    /// The manifest.
    pub manifest: SnapshotManifest,
    /// The stored linked files, by tree path (`.panelscribe/linked/<n>`).
    pub linked: BTreeMap<String, ObjectId>,
}

/// The size of a store.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct StoreSize {
    /// The bytes of all files in `objects/`.
    pub bytes: u64,
    /// The number of loose objects and objects in pack files.
    pub object_count: u64,
}

/// The input of a snapshot.
#[derive(Debug)]
pub struct SnapshotInput<'a> {
    /// The canonical project root.
    pub root: &'a Path,
    /// The kind.
    pub kind: SnapshotKind,
    /// The milestone name, already checked.
    pub name: Option<&'a str>,
    /// The project ID.
    pub project_id: &'a str,
    /// The snapshot time.
    pub now: Timestamp,
    /// Files larger than this limit go into the manifest with only a hash (2 GiB). Linked files larger
    /// than this limit have the reason `too_large`. Tests use a small value.
    pub hash_only_above: u64,
    /// Files larger than this limit go into `largeFiles` (50 MiB).
    pub warn_above: u64,
    /// True only for `auto`: no new snapshot if the tree is the tree of the newest snapshot.
    pub dedupe: bool,
    /// The rules for linked files. `write_snapshot` replaces `max_size` with `hash_only_above`.
    pub links: LinkPolicy,
    /// The blob cache of the session.
    pub cache: Option<&'a BlobCache>,
    /// A file that the snapshot stores with given bytes (`docs/M3-DESIGN.md`, Section 15.1). The
    /// snapshot never reads this path from the disk. The path can be absent on the disk.
    pub replace: Option<ReplacedFile<'a>>,
}

/// A project file with given bytes for a snapshot.
#[derive(Debug, Clone, Copy)]
pub struct ReplacedFile<'a> {
    /// The normalized relative path with `/` separators.
    pub path: &'a str,
    /// The bytes that the snapshot stores for the path.
    pub bytes: &'a [u8],
}

/// The history store.
#[derive(Debug, Clone)]
pub struct HistoryStore {
    path: PathBuf,
}

/// Make the folders and files of a new, empty store in `dir`. No hooks, no sample files.
fn write_new_layout(dir: &Path) -> io::Result<()> {
    for folder in [
        "objects",
        "objects/info",
        "objects/pack",
        "refs",
        "refs/heads",
        "refs/tags",
    ] {
        fs::create_dir_all(dir.join(folder))?;
    }
    atomic_write(&dir.join("HEAD"), layout::STORE_HEAD.as_bytes())?;
    atomic_write(&dir.join("config"), layout::STORE_CONFIG.as_bytes())?;
    for folder in [
        "objects/info",
        "objects/pack",
        "objects",
        "refs/heads",
        "refs/tags",
        "refs",
    ] {
        sync_folder(&dir.join(folder))?;
    }
    sync_folder(dir)
}

/// A random name for a temporary folder beside `dir`.
pub(crate) fn move_folder_name(dir: &Path) -> PathBuf {
    let random = uuid::Uuid::new_v4().simple().to_string();
    dir.with_file_name(format!("history.panelscribe-move-{}", &random[..8]))
}

impl HistoryStore {
    /// Check the layout, write the fixed `config` file, and open the store. If the store does not
    /// exist, the function makes it in a temporary folder and then renames it into place.
    pub fn open_or_create(dir: &Path) -> Result<HistoryStore, HistoryError> {
        check_store_layout(dir).map_err(HistoryError::Layout)?;
        match fs::symlink_metadata(dir) {
            Err(error) if crate::paths::is_missing(&error) => {
                let parent = dir
                    .parent()
                    .ok_or_else(|| damaged("the store has no parent folder"))?;
                fs::create_dir_all(parent)?;
                let temporary = move_folder_name(dir);
                write_new_layout(&temporary)?;
                crate::atomic::rename_with_retry(&temporary, dir)?;
                sync_folder(parent)?;
            }
            Err(error) => return Err(HistoryError::Io(error)),
            Ok(_) => {
                for folder in ["objects", "refs"] {
                    let path = dir.join(folder);
                    if fs::symlink_metadata(&path).is_err() {
                        fs::create_dir_all(&path)?;
                    }
                }
                if fs::symlink_metadata(dir.join("HEAD")).is_err() {
                    atomic_write(&dir.join("HEAD"), layout::STORE_HEAD.as_bytes())?;
                }
                let current = fs::read(dir.join("config")).ok();
                if current.as_deref() != Some(layout::STORE_CONFIG.as_bytes()) {
                    atomic_write(&dir.join("config"), layout::STORE_CONFIG.as_bytes())?;
                }
            }
        }
        let store = HistoryStore {
            path: dir.to_path_buf(),
        };
        store.repo()?;
        Ok(store)
    }

    /// Open a store and change nothing. For a session with the reason `format_too_new`: a newer version
    /// of the application can have written the store. The store must have the fixed `config` file.
    pub fn open_existing_read_only(dir: &Path) -> Result<HistoryStore, HistoryError> {
        check_store_layout(dir).map_err(HistoryError::Layout)?;
        let config = fs::read(dir.join("config"))?;
        if config != layout::STORE_CONFIG.as_bytes() {
            return Err(damaged("the config file is not the fixed config file"));
        }
        let store = HistoryStore {
            path: dir.to_path_buf(),
        };
        store.repo()?;
        Ok(store)
    }

    /// The path of the store.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Open the repository. The open reads no environment variable and no global configuration.
    pub fn repo(&self) -> Result<gix::Repository, HistoryError> {
        gix::open_opts(
            &self.path,
            gix::open::Options::isolated().open_path_as_is(true),
        )
        .map_err(damaged)
    }

    /// Take a snapshot (Section 5.1) with the quiet period [`collect::QUIET_PERIOD`]. The caller holds
    /// the history gate.
    pub fn write_snapshot(&self, input: SnapshotInput<'_>) -> Result<SnapshotResult, HistoryError> {
        self.write_snapshot_with(input, collect::QUIET_PERIOD)
    }

    /// Take a snapshot (Section 5.1) with a different quiet period. Tests use a shorter or a longer
    /// period. The caller holds the history gate.
    pub fn write_snapshot_with(
        &self,
        input: SnapshotInput<'_>,
        quiet_period: Duration,
    ) -> Result<SnapshotResult, HistoryError> {
        let repo = self.repo()?;
        let start = SystemTime::now();
        let mut writer = ObjectWriter::new(&repo, &self.path);
        let walk = walk_project(input.root, "", None)?;
        let mut skipped = walk.skipped.clone();
        let mut large_files = Vec::new();
        let mut hash_only_files = Vec::new();
        // The project files that the snapshot stores: the path, the execute bit and the read check.
        let mut read_files: Vec<(String, bool, usize)> = Vec::new();

        // The replaced file is not read from the disk. A skip of the path on the disk does not apply.
        let replaced_path = input.replace.map(|replace| replace.path);
        let mut replaced_executable = false;
        if let Some(replaced) = replaced_path {
            skipped.retain(|file| file.path != replaced);
        }
        for item in walk.files() {
            if replaced_path == Some(item.relative.as_str()) {
                replaced_executable = is_executable(&item.metadata);
                continue;
            }
            let path = input.root.join(&item.relative);
            if is_cloud_placeholder(&item.metadata) {
                skipped.push(SkippedFile {
                    path: item.relative.clone(),
                    reason: SkipReason::NotDownloaded,
                });
                continue;
            }
            let executable = is_executable(&item.metadata);
            let size = item.metadata.len();
            if size > input.hash_only_above {
                match hash_only(&path, &item.metadata) {
                    Some((sha256, size)) => {
                        hash_only_files.push(HashOnlyFile {
                            path: item.relative.clone(),
                            size,
                            sha256,
                        });
                        large_files.push(LargeFile {
                            path: item.relative.clone(),
                            size,
                            stored: false,
                        });
                    }
                    None => skipped.push(SkippedFile {
                        path: item.relative.clone(),
                        reason: SkipReason::ReadFailed,
                    }),
                }
                continue;
            }
            match writer.store_file(&path, Some(&item.metadata), input.cache, start, false) {
                Ok(check) => read_files.push((item.relative.clone(), executable, check)),
                Err(StoreFileError::Read) => skipped.push(SkippedFile {
                    path: item.relative.clone(),
                    reason: SkipReason::ReadFailed,
                }),
                Err(StoreFileError::Store(error)) => return Err(error),
            }
        }

        // Linked files (Section 5.4).
        let mut policy = input.links.clone();
        policy.max_size = input.hash_only_above;
        let mut linked_reads = Vec::new();
        for declaration in find_link_declarations(input.root) {
            let result = match linked::check_link(&declaration, &policy) {
                LinkCheck::Ignore => continue,
                LinkCheck::NotStored(reason) => Err(reason),
                LinkCheck::Store(target, metadata) => {
                    match writer.store_file(&target, Some(&metadata), input.cache, start, true) {
                        Ok(check) => Ok(check),
                        Err(StoreFileError::Read) => Err(crate::types::LinkedReason::ReadFailed),
                        Err(StoreFileError::Store(error)) => return Err(error),
                    }
                }
            };
            linked_reads.push((declaration, result));
        }

        // The check after the quiet period (step 7).
        let checked = writer.check_after_quiet_period(
            quiet_period,
            input.cache,
            start,
            input.hash_only_above,
        )?;
        let mut files: Vec<(String, TreeFile)> = Vec::new();
        for (relative, executable, check) in read_files {
            let Some(stored) = &checked[check] else {
                skipped.push(SkippedFile {
                    path: relative,
                    reason: SkipReason::ReadFailed,
                });
                continue;
            };
            if stored.size > input.warn_above {
                large_files.push(LargeFile {
                    path: relative.clone(),
                    size: stored.size,
                    stored: true,
                });
            }
            files.push((
                relative,
                TreeFile {
                    blob: stored.blob,
                    executable,
                },
            ));
        }
        if let Some(replace) = input.replace {
            let blob = writer.write_blob(replace.bytes)?;
            let size = replace.bytes.len() as u64;
            if size > input.warn_above {
                large_files.push(LargeFile {
                    path: replace.path.to_owned(),
                    size,
                    stored: true,
                });
            }
            files.push((
                replace.path.to_owned(),
                TreeFile {
                    blob,
                    executable: replaced_executable,
                },
            ));
        }
        skipped.sort_by(|a, b| a.path.cmp(&b.path));
        large_files.sort_by(|a, b| a.path.cmp(&b.path));

        let mut linked_records = Vec::new();
        let mut linked_not_stored = Vec::new();
        let mut linked_entries: Vec<(String, ObjectId)> = Vec::new();
        for (declaration, result) in linked_reads {
            let result = result.and_then(|check| {
                checked[check]
                    .clone()
                    .ok_or(crate::types::LinkedReason::ReadFailed)
            });
            match result {
                Ok(stored) => {
                    let entry = format!("{LINKED_PREFIX}{}", linked_entries.len());
                    linked_entries.push((entry.clone(), stored.blob));
                    linked_records.push(LinkedFileRecord {
                        declared_in: declaration.declared_in,
                        field: declaration.field,
                        link: declaration.link,
                        stored: true,
                        entry: Some(entry),
                        size: Some(stored.size),
                        sha256: stored.sha256,
                        reason: None,
                    });
                }
                Err(reason) => {
                    linked_not_stored.push(LinkedFileNotStored {
                        declared_in: declaration.declared_in.clone(),
                        field: declaration.field,
                        link: declaration.link.clone(),
                        reason,
                    });
                    linked_records.push(LinkedFileRecord {
                        declared_in: declaration.declared_in,
                        field: declaration.field,
                        link: declaration.link,
                        stored: false,
                        entry: None,
                        size: None,
                        sha256: None,
                        reason: Some(reason),
                    });
                }
            }
        }

        let manifest = SnapshotManifest {
            format_version: MANIFEST_FORMAT_VERSION,
            project_id: input.project_id.to_owned(),
            hash_only_files,
            skipped: skipped.clone(),
            linked_files: linked_records,
        };
        let manifest_blob = writer.write_blob(&manifest.to_bytes())?;

        // Trees.
        let mut root = TreeNode::default();
        for (path, file) in &files {
            root.insert(path, *file);
        }
        root.insert(
            MANIFEST_PATH,
            TreeFile {
                blob: manifest_blob,
                executable: false,
            },
        );
        for (entry, blob) in &linked_entries {
            root.insert(
                entry,
                TreeFile {
                    blob: *blob,
                    executable: false,
                },
            );
        }
        let tree = root.write(&mut writer)?;

        if input.dedupe
            && let Some(newest) = self.list_with(&repo)?.into_iter().next()
            && newest.tree == tree
        {
            return Ok(SnapshotResult {
                snapshot: newest.info,
                created: false,
                large_files: Vec::new(),
                linked_files_not_stored: Vec::new(),
                skipped_files: Vec::new(),
            });
        }

        let snapshot_id = new_time_id(input.now);
        let meta = CommitMeta {
            kind: input.kind,
            name: input.name.map(str::to_owned),
            time: input.now,
            project_id: input.project_id.to_owned(),
            files: files.len() as u64,
            linked: linked_entries.len() as u64,
        };
        let seconds = input.now.as_millis().div_euclid(1000);
        let signature = gix::actor::Signature {
            name: "Panelscribe".into(),
            email: "snapshot@panelscribe.invalid".into(),
            time: gix::date::Time::new(seconds, 0),
        };
        let commit = gix::objs::Commit {
            tree,
            parents: Default::default(),
            author: signature.clone(),
            committer: signature,
            encoding: None,
            message: commit_message(&meta).into(),
            extra_headers: Vec::new(),
        };
        let commit_id = writer.write_object(&commit)?;
        writer.flush()?;

        let reference = reference_name(&snapshot_id, input.kind);
        write_reference(&repo, &self.path, &reference, commit_id)?;

        let info = SnapshotInfo {
            snapshot_id,
            kind: input.kind,
            name: meta.name.clone(),
            created_at: input.now.to_iso(),
            file_count: meta.files,
            linked_file_count: meta.linked,
        };
        Ok(SnapshotResult {
            snapshot: info,
            created: true,
            large_files,
            linked_files_not_stored: linked_not_stored,
            skipped_files: skipped,
        })
    }

    /// The snapshots, newest first. The function logs and leaves out a reference with a different name
    /// form, a reference that it cannot read and a damaged snapshot.
    pub fn list(&self) -> Result<Vec<SnapshotRecord>, HistoryError> {
        let repo = self.repo()?;
        self.list_with(&repo)
    }

    fn list_with(&self, repo: &gix::Repository) -> Result<Vec<SnapshotRecord>, HistoryError> {
        let mut records = Vec::new();
        for (name, id) in snapshot_references(&self.path) {
            let Some((snapshot_id, milestone)) = parse_reference_name(&name) else {
                log::warn!("history: ignoring the reference {name}");
                continue;
            };
            match read_record(repo, &name, &snapshot_id, milestone, id) {
                Ok(record) => records.push(record),
                Err(error) => log::warn!("history: leaving out {name}: {error}"),
            }
        }
        records.sort_by(|a, b| {
            b.created
                .cmp(&a.created)
                .then_with(|| b.info.snapshot_id.cmp(&a.info.snapshot_id))
        });
        Ok(records)
    }

    /// Load and check a snapshot for a restore (Section 5.3, step 2).
    pub fn load(&self, snapshot_id: &str) -> Result<SnapshotContent, HistoryError> {
        if !crate::clock::is_time_id(snapshot_id) {
            return Err(HistoryError::NotFound(snapshot_id.to_owned()));
        }
        let repo = self.repo()?;
        let record = self
            .list_with(&repo)?
            .into_iter()
            .find(|record| record.info.snapshot_id == snapshot_id)
            .ok_or_else(|| HistoryError::NotFound(snapshot_id.to_owned()))?;
        let missing = || HistoryError::ObjectMissing(snapshot_id.to_owned());
        let mut files = BTreeMap::new();
        let mut panelscribe: BTreeMap<String, ObjectId> = BTreeMap::new();
        let mut stack: Vec<(String, ObjectId)> = vec![(String::new(), record.tree)];
        let mut count = 0usize;
        while let Some((prefix, tree_id)) = stack.pop() {
            let object = repo
                .try_find_object(tree_id)
                .map_err(damaged)?
                .ok_or_else(missing)?;
            if object.kind != gix::objs::Kind::Tree {
                return Err(damaged("a tree entry is not a tree"));
            }
            let tree = gix::objs::TreeRef::from_bytes(&object.data, gix::hash::Kind::Sha1)
                .map_err(damaged)?;
            for entry in &tree.entries {
                count += 1;
                if count > 10_000_000 {
                    return Err(damaged("the snapshot has too many entries"));
                }
                let name = std::str::from_utf8(entry.filename)
                    .map_err(|_| damaged("a name is not UTF-8"))?;
                if name.is_empty()
                    || name == "."
                    || name == ".."
                    || name.contains(['/', '\\', '\0'])
                {
                    return Err(damaged(format!("the name {name:?} is not valid")));
                }
                let path = if prefix.is_empty() {
                    name.to_owned()
                } else {
                    format!("{prefix}/{name}")
                };
                let mode = entry.mode.value();
                let is_tree = mode == 0o040000;
                let is_file = mode == 0o100644 || mode == 0o100755;
                if !is_tree && !is_file {
                    return Err(damaged(format!(
                        "the mode {mode:o} of {path:?} is not permitted"
                    )));
                }
                let in_panelscribe = path == ".panelscribe" || path.starts_with(".panelscribe/");
                if !in_panelscribe {
                    crate::project_fs::check_not_reserved_allow_hidden(&path)
                        .map_err(|_| damaged(format!("the path {path:?} is reserved")))?;
                }
                let id = entry.oid.to_owned();
                if is_tree {
                    stack.push((path, id));
                } else {
                    if !repo.has_object(id) {
                        return Err(missing());
                    }
                    if in_panelscribe {
                        panelscribe.insert(path, id);
                    } else {
                        files.insert(
                            path,
                            TreeFile {
                                blob: id,
                                executable: mode == 0o100755,
                            },
                        );
                    }
                }
            }
        }
        let manifest_blob = panelscribe
            .get(MANIFEST_PATH)
            .ok_or_else(|| damaged("the snapshot has no manifest"))?;
        let manifest_bytes =
            read_blob_limited(&repo, *manifest_blob, manifest::MAX_MANIFEST_BYTES)?
                .ok_or_else(|| damaged("the manifest is too large"))?;
        let manifest = SnapshotManifest::from_bytes(&manifest_bytes)
            .ok_or_else(|| damaged("the manifest is not valid"))?;
        let linked = panelscribe
            .into_iter()
            .filter(|(path, _)| {
                path.strip_prefix(LINKED_PREFIX)
                    .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
            })
            .collect();
        Ok(SnapshotContent {
            record,
            files,
            manifest,
            linked,
        })
    }

    /// Read a blob into memory.
    pub fn read_blob(&self, blob: ObjectId) -> Result<Vec<u8>, HistoryError> {
        let repo = self.repo()?;
        let object = repo
            .try_find_object(blob)
            .map_err(damaged)?
            .ok_or_else(|| HistoryError::ObjectMissing(blob.to_string()))?;
        if object.kind != gix::objs::Kind::Blob {
            return Err(damaged("the object is not a blob"));
        }
        Ok(object.detach().data)
    }

    /// The size of a blob, from the header of the object. The function does not read the content.
    pub fn blob_size(&self, blob: ObjectId) -> Result<u64, HistoryError> {
        let repo = self.repo()?;
        let header = repo
            .try_find_header(blob)
            .map_err(damaged)?
            .ok_or_else(|| HistoryError::ObjectMissing(blob.to_string()))?;
        if header.kind() != gix::objs::Kind::Blob {
            return Err(damaged("the object is not a blob"));
        }
        Ok(header.size())
    }

    /// Write a blob to `target` with an atomic write. Gives the size and the SHA-256 hash.
    ///
    /// A blob of 64 MiB or less goes through memory. A larger blob in a loose object file goes through
    /// a stream. The function inflates the object file in blocks of 1 MiB and writes each block. It
    /// calculates the Git ID during the write. If the ID does not agree, the target does not change.
    /// Thus a restore of a file near the limit of 2 GiB does not need 2 GiB of memory. The backend
    /// writes only loose objects. A blob in a pack file (for example from a store that `git gc`
    /// changed) goes through memory, because `gix` reads packed objects only into memory.
    pub fn write_blob_file(
        &self,
        blob: ObjectId,
        target: &Path,
    ) -> Result<WrittenBlob, BlobWriteError> {
        self.write_blob_file_above(blob, target, MAX_MEMORY_BLOB)
    }

    /// [`Self::write_blob_file`] with a different limit for the stream. Tests use a small limit.
    fn write_blob_file_above(
        &self,
        blob: ObjectId,
        target: &Path,
        memory_limit: u64,
    ) -> Result<WrittenBlob, BlobWriteError> {
        let size = self.blob_size(blob).map_err(BlobWriteError::Store)?;
        let hex = blob.to_string();
        let loose = self.path.join("objects").join(&hex[..2]).join(&hex[2..]);
        let is_loose = fs::symlink_metadata(&loose).is_ok_and(|metadata| metadata.is_file());
        if size <= memory_limit || !is_loose {
            let bytes = self.read_blob(blob).map_err(BlobWriteError::Store)?;
            atomic_write(target, &bytes).map_err(BlobWriteError::Write)?;
            return Ok(WrittenBlob {
                size: bytes.len() as u64,
                sha256: ContentHash::of_bytes(&bytes),
            });
        }
        let file = File::open(&loose).map_err(|error| BlobWriteError::Store(error.into()))?;
        let mut reader = LooseObjectReader::new(io::BufReader::new(file));
        let header = reader.read_header().map_err(BlobWriteError::Store)?;
        if header.size != size {
            return Err(BlobWriteError::Store(damaged(
                "the object header does not agree with the index",
            )));
        }
        use std::io::Read;
        let mut store_problem: Option<HistoryError> = None;
        let mut sha256 = StreamHasher::default();
        let written = crate::atomic::atomic_write_with(target, |out| {
            let mut id = gix::hash::hasher(gix::hash::Kind::Sha1);
            id.update(&header.bytes);
            let mut buffer = vec![0u8; 1024 * 1024];
            let mut total = 0u64;
            loop {
                let count = match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => count,
                    Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                    Err(error) => {
                        store_problem = Some(damaged(format!("the object stream: {error}")));
                        return Err(io::Error::other("the object stream failed"));
                    }
                };
                total += count as u64;
                if total > header.size {
                    store_problem = Some(damaged("the object is longer than its header"));
                    return Err(io::Error::other("the object is too long"));
                }
                id.update(&buffer[..count]);
                sha256.update(&buffer[..count]);
                out.write_all(&buffer[..count])?;
            }
            let same = total == header.size && id.try_finalize().is_ok_and(|found| found == blob);
            if !same {
                store_problem = Some(damaged("the object does not agree with its ID"));
                return Err(io::Error::other("the object does not agree with its ID"));
            }
            Ok(())
        });
        match (written, store_problem) {
            (Ok(()), _) => {
                let (sha256, size) = sha256.finish();
                Ok(WrittenBlob { size, sha256 })
            }
            (Err(_), Some(problem)) => Err(BlobWriteError::Store(problem)),
            (Err(error), None) => Err(BlobWriteError::Write(error)),
        }
    }

    /// Remove the references of these automatic snapshots. The prune removes the objects later.
    ///
    /// This function removes only references below `refs/panelscribe/snapshots/`. A milestone
    /// reference stays, also when an automatic reference from a different device has the same
    /// snapshot ID.
    pub fn remove_snapshots(&self, ids: &[String]) -> Result<(), HistoryError> {
        let repo = self.repo()?;
        let wanted: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
        for (name, _) in snapshot_references(&self.path) {
            let Some((snapshot_id, milestone)) = parse_reference_name(&name) else {
                continue;
            };
            if milestone || !wanted.contains(snapshot_id.as_str()) {
                continue;
            }
            let reference = repo.find_reference(name.as_str()).map_err(damaged)?;
            reference.delete().map_err(damaged)?;
        }
        let path = self.path.join("refs/panelscribe/snapshots");
        if path.is_dir() {
            sync_folder(&path)?;
        }
        Ok(())
    }

    /// Run the prune (Section 6.3). `grace` is 10 min for a local store and 14 days for a store in a
    /// cloud folder.
    pub fn prune(&self, now: Timestamp, grace: Duration) -> Result<PruneReport, HistoryError> {
        let repo = self.repo()?;
        prune::prune_store(&repo, &self.path, now, grace)
    }

    /// The size of the store.
    pub fn size(&self) -> Result<StoreSize, HistoryError> {
        let mut size = StoreSize::default();
        let mut folders = vec![self.path.join("objects")];
        while let Some(folder) = folders.pop() {
            let Ok(items) = fs::read_dir(&folder) else {
                continue;
            };
            for item in items.flatten() {
                let Ok(kind) = item.file_type() else {
                    continue;
                };
                let path = item.path();
                if kind.is_dir() {
                    folders.push(path);
                    continue;
                }
                if !kind.is_file() {
                    continue;
                }
                if let Ok(metadata) = item.metadata() {
                    size.bytes += metadata.len();
                }
                let name = item.file_name().to_string_lossy().into_owned();
                let parent = folder
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_default();
                if parent.len() == 2 && name.len() == 38 {
                    size.object_count += 1;
                } else if name.ends_with(".idx") {
                    size.object_count += pack_index_count(&path).unwrap_or(0);
                }
            }
        }
        Ok(size)
    }
}

/// The error of [`HistoryStore::write_blob_file`].
#[derive(Debug)]
pub enum BlobWriteError {
    /// The store cannot give the blob, or the blob does not agree with its ID.
    Store(HistoryError),
    /// The write of the target file failed.
    Write(io::Error),
}

/// The result of [`HistoryStore::write_blob_file`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WrittenBlob {
    /// The number of bytes.
    pub size: u64,
    /// The SHA-256 hash of the bytes.
    pub sha256: ContentHash,
}

/// The header of a loose object: the kind, the size and the header bytes with the NUL character.
struct LooseHeader {
    size: u64,
    bytes: Vec<u8>,
}

/// A reader that inflates a loose object file (a zlib stream) in blocks.
struct LooseObjectReader<R: io::BufRead> {
    inner: R,
    state: gix::zlib::Decompress,
    done: bool,
}

impl<R: io::BufRead> LooseObjectReader<R> {
    fn new(inner: R) -> Self {
        LooseObjectReader {
            inner,
            state: gix::zlib::Decompress::new(),
            done: false,
        }
    }

    /// Read the header `blob <size>` and the NUL character. Any other kind gives an error.
    fn read_header(&mut self) -> Result<LooseHeader, HistoryError> {
        use std::io::Read;
        let mut bytes = Vec::new();
        let mut one = [0u8; 1];
        loop {
            if bytes.len() > 32 {
                return Err(damaged("the object header is too long"));
            }
            let count = self
                .read(&mut one)
                .map_err(|error| damaged(format!("the object header: {error}")))?;
            if count == 0 {
                return Err(damaged("the object has no header"));
            }
            bytes.push(one[0]);
            if one[0] == 0 {
                break;
            }
        }
        let text = std::str::from_utf8(&bytes[..bytes.len() - 1])
            .map_err(|_| damaged("the object header is not text"))?;
        let size = text
            .strip_prefix("blob ")
            .and_then(|number| number.parse::<u64>().ok())
            .ok_or_else(|| damaged("the object is not a blob"))?;
        Ok(LooseHeader { size, bytes })
    }
}

impl<R: io::BufRead> io::Read for LooseObjectReader<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        loop {
            if self.done {
                return Ok(0);
            }
            let input = self.inner.fill_buf()?;
            let end_of_input = input.is_empty();
            let before_in = self.state.total_in();
            let before_out = self.state.total_out();
            let flush = if end_of_input {
                gix::zlib::FlushDecompress::Finish
            } else {
                gix::zlib::FlushDecompress::None
            };
            let status = self
                .state
                .decompress(input, buffer, flush)
                .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error.to_string()))?;
            let consumed = (self.state.total_in() - before_in) as usize;
            let written = (self.state.total_out() - before_out) as usize;
            self.inner.consume(consumed);
            if status == gix::zlib::Status::StreamEnd {
                self.done = true;
            }
            if written > 0 {
                return Ok(written);
            }
            if self.done {
                return Ok(0);
            }
            if end_of_input || consumed == 0 {
                // No progress: the stream ends too early or has damage.
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "the object stream ends too early",
                ));
            }
        }
    }
}

/// The number of objects in a pack index of version 2.
fn pack_index_count(path: &Path) -> Option<u64> {
    use std::io::Read;
    let mut file = File::open(path).ok()?;
    let mut header = [0u8; 8 + 256 * 4];
    file.read_exact(&mut header).ok()?;
    if header[..4] != [0xff, b't', b'O', b'c'] {
        return None;
    }
    let last = &header[8 + 255 * 4..8 + 256 * 4];
    Some(u64::from(u32::from_be_bytes([
        last[0], last[1], last[2], last[3],
    ])))
}

/// Read a blob if it has `limit` bytes or less.
fn read_blob_limited(
    repo: &gix::Repository,
    blob: ObjectId,
    limit: usize,
) -> Result<Option<Vec<u8>>, HistoryError> {
    let header = repo
        .try_find_header(blob)
        .map_err(damaged)?
        .ok_or_else(|| damaged("a blob is missing"))?;
    if header.size() > limit as u64 {
        return Ok(None);
    }
    let object = repo
        .try_find_object(blob)
        .map_err(damaged)?
        .ok_or_else(|| damaged("a blob is missing"))?;
    Ok(Some(object.detach().data))
}

/// Read the commit of a reference into a record.
fn read_record(
    repo: &gix::Repository,
    reference: &str,
    snapshot_id: &str,
    milestone: bool,
    commit_id: ObjectId,
) -> Result<SnapshotRecord, HistoryError> {
    let object = repo
        .try_find_object(commit_id)
        .map_err(damaged)?
        .ok_or_else(|| HistoryError::ObjectMissing(snapshot_id.to_owned()))?;
    if object.kind != gix::objs::Kind::Commit {
        return Err(damaged("the reference does not point to a commit"));
    }
    let commit =
        gix::objs::CommitRef::from_bytes(&object.data, gix::hash::Kind::Sha1).map_err(damaged)?;
    if commit.message.len() > manifest::MAX_MESSAGE_BYTES {
        return Err(damaged("the commit message is too long"));
    }
    let message =
        std::str::from_utf8(commit.message).map_err(|_| damaged("the message is not UTF-8"))?;
    let meta = parse_commit_message(message).ok_or_else(|| damaged("the message is not valid"))?;
    if milestone != (meta.kind == SnapshotKind::Milestone) {
        return Err(damaged("the kind does not agree with the reference"));
    }
    Ok(SnapshotRecord {
        info: SnapshotInfo {
            snapshot_id: snapshot_id.to_owned(),
            kind: meta.kind,
            name: meta.name,
            created_at: meta.time.to_iso(),
            file_count: meta.files,
            linked_file_count: meta.linked,
        },
        created: meta.time,
        commit: commit_id,
        tree: commit.tree(),
        reference: reference.to_owned(),
    })
}

/// The references below `refs/panelscribe/snapshots/` and `refs/panelscribe/milestones/`, from the
/// loose files and from `packed-refs`. A loose reference wins. The function reads the files itself,
/// thus a file with a name that Git does not accept (for example a conflict copy of a sync program)
/// does not stop the list.
pub(crate) fn snapshot_references(dir: &Path) -> Vec<(String, ObjectId)> {
    let mut found: BTreeMap<String, ObjectId> = BTreeMap::new();
    if let Ok(Some(bytes)) =
        crate::project_fs::read_limited(&dir.join("packed-refs"), 256 * 1024 * 1024)
        && let Ok(text) = String::from_utf8(bytes)
    {
        for line in text.lines() {
            let mut parts = line.splitn(2, ' ');
            let (Some(hex), Some(name)) = (parts.next(), parts.next()) else {
                continue;
            };
            if name.starts_with("refs/panelscribe/")
                && let Some(id) = prune_parse_id(hex)
            {
                found.insert(name.to_owned(), id);
            }
        }
    }
    for folder in ["snapshots", "milestones"] {
        let path = dir.join("refs/panelscribe").join(folder);
        let Ok(items) = fs::read_dir(&path) else {
            continue;
        };
        for item in items.flatten() {
            if !item.file_type().is_ok_and(|kind| kind.is_file()) {
                continue;
            }
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if name.ends_with(".lock") {
                continue;
            }
            let full = format!("refs/panelscribe/{folder}/{name}");
            let text = crate::project_fs::read_limited(&item.path(), 4096)
                .ok()
                .flatten()
                .and_then(|bytes| String::from_utf8(bytes).ok());
            match text.as_deref().and_then(prune_parse_id) {
                Some(id) => {
                    found.insert(full, id);
                }
                None => log::warn!("history: cannot read the reference {full}"),
            }
        }
    }
    found.into_iter().collect()
}

fn prune_parse_id(text: &str) -> Option<ObjectId> {
    let text = text.trim();
    if text.len() != 40 || !text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    ObjectId::from_hex(text.as_bytes()).ok()
}

/// Write a new reference with `MustNotExist`, then flush the reference file, its folder and the
/// parent of each new folder (Section 5.2, step 4).
fn write_reference(
    repo: &gix::Repository,
    dir: &Path,
    name: &str,
    target: ObjectId,
) -> Result<(), HistoryError> {
    let file = dir.join(name);
    let mut new_folders = Vec::new();
    let mut folder = file.parent().map(Path::to_path_buf);
    while let Some(current) = folder {
        if current == dir || current.exists() {
            break;
        }
        new_folders.push(current.clone());
        folder = current.parent().map(Path::to_path_buf);
    }
    repo.reference(
        name,
        target,
        gix::refs::transaction::PreviousValue::MustNotExist,
        "",
    )
    .map_err(damaged)?;
    sync_file(&file)?;
    if let Some(parent) = file.parent() {
        sync_folder(parent)?;
    }
    for folder in new_folders {
        if let Some(parent) = folder.parent() {
            sync_folder(parent)?;
        }
    }
    Ok(())
}

/// Flush a file to the disk.
///
/// On Unix, the file opens read-only: `fsync` and `F_FULLFSYNC` operate on a read-only file, and an
/// object has the mode `0o444`. On Windows, `FlushFileBuffers` needs a handle with write access. An
/// object is not read-only on Windows. If a different program holds the file, the retry delays of
/// `atomic.rs` apply.
pub(crate) fn sync_file(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        File::open(path)?.sync_all()
    }
    #[cfg(not(unix))]
    {
        crate::atomic::with_retry(|| fs::OpenOptions::new().write(true).open(path)?.sync_all())
    }
}

/// The execute permission of the owner on macOS and Linux.
fn is_executable(metadata: &fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o100 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        false
    }
}

/// Stream the SHA-256 hash of a file larger than `hash_only_above`. Two attempts.
fn hash_only(path: &Path, walked: &fs::Metadata) -> Option<(ContentHash, u64)> {
    for _ in 0..2 {
        let Ok(Some((mut file, before))) = collect::open_checked(path, Some(walked)) else {
            return None;
        };
        let mut hasher = StreamHasher::default();
        let mut sink = io::sink();
        let copied = {
            let mut reader = ExactReader::new(&mut file, before.len(), &mut hasher);
            io::copy(&mut reader, &mut sink)
        };
        if copied.is_ok() && collect::unchanged(&file, &before) {
            return Some(hasher.finish());
        }
    }
    None
}

/// The result of a stored file.
#[derive(Clone)]
struct StoredFile {
    blob: ObjectId,
    size: u64,
    sha256: Option<ContentHash>,
}

enum StoreFileError {
    /// The read failed.
    Read,
    /// The store failed.
    Store(HistoryError),
}

/// The state of the read of one file of a snapshot (Section 5.1, steps 5 and 7).
enum ReadState {
    /// The blob is final. It comes from the blob cache, or the check after the quiet period found the
    /// same content again.
    Done(StoredFile),
    /// The read stored a blob. The check after the quiet period must find the same content again.
    Waiting {
        stored: StoredFile,
        /// The metadata of the open file after the read.
        after: fs::Metadata,
        /// The end of the read on the monotonic clock.
        done: Instant,
    },
    /// The read or the check found a change. The file gets one more read, if it had only one.
    Again,
    /// The file changed in two reads, or a read failed.
    Failed,
}

/// The read of one file of a snapshot.
struct SnapshotRead {
    path: PathBuf,
    want_sha256: bool,
    reads: u8,
    state: ReadState,
}

/// The writer of the objects of one snapshot. It keeps the path of each new object for the flush.
struct ObjectWriter<'r> {
    repo: &'r gix::Repository,
    objects: PathBuf,
    new_files: Vec<PathBuf>,
    folders: BTreeSet<PathBuf>,
    /// The reads of the files of the snapshot, for the check after the quiet period.
    reads: Vec<SnapshotRead>,
    /// A file larger than this limit goes through `write_stream`. Tests use a small limit.
    memory_limit: u64,
    /// Tests only: a function that runs after each wait of the check after the quiet period. Thus a
    /// test can change a file at a known time.
    #[cfg(test)]
    after_wait: Option<Box<dyn FnMut()>>,
}

impl<'r> ObjectWriter<'r> {
    fn new(repo: &'r gix::Repository, dir: &Path) -> Self {
        ObjectWriter {
            repo,
            objects: dir.join("objects"),
            new_files: Vec::new(),
            folders: BTreeSet::new(),
            reads: Vec::new(),
            memory_limit: MAX_MEMORY_BLOB,
            #[cfg(test)]
            after_wait: None,
        }
    }

    fn object_path(&self, id: ObjectId) -> PathBuf {
        let hex = id.to_string();
        self.objects.join(&hex[..2]).join(&hex[2..])
    }

    fn keep(&mut self, id: ObjectId) {
        let path = self.object_path(id);
        if let Some(parent) = path.parent() {
            self.folders.insert(parent.to_path_buf());
        }
        self.new_files.push(path);
    }

    fn write_blob(&mut self, bytes: &[u8]) -> Result<ObjectId, HistoryError> {
        let id = crate::hash::git_blob_id(bytes)?;
        if !self.repo.has_object(id) {
            self.repo.write_blob(bytes).map_err(damaged)?;
            self.keep(id);
        }
        Ok(id)
    }

    fn write_object(&mut self, object: &impl gix::objs::WriteTo) -> Result<ObjectId, HistoryError> {
        let mut buffer = Vec::new();
        object.write_to(&mut buffer)?;
        let id = gix::objs::compute_hash(gix::hash::Kind::Sha1, object.kind(), &buffer)
            .map_err(damaged)?;
        if !self.repo.has_object(id) {
            self.repo.write_object(object).map_err(damaged)?;
            self.keep(id);
        }
        Ok(id)
    }

    /// Store one file with the read rules of Section 5.1, step 5. The result is the index of the read
    /// in the result of [`Self::check_after_quiet_period`].
    fn store_file(
        &mut self,
        path: &Path,
        walked: Option<&fs::Metadata>,
        cache: Option<&BlobCache>,
        start: SystemTime,
        want_sha256: bool,
    ) -> Result<usize, StoreFileError> {
        let trusted_time = walked
            .is_some_and(|metadata| !collect::is_recent(metadata, start, collect::RECENT_WINDOW));
        let state = if let (Some(cache), Some(metadata), false) = (cache, walked, want_sha256)
            && trusted_time
            && let Some(id) = cache.get(path, &StatKey::of(metadata))
            && self.repo.has_object(id)
        {
            ReadState::Done(StoredFile {
                blob: id,
                size: metadata.len(),
                sha256: None,
            })
        } else {
            self.read_once(path, walked, want_sha256)?
        };
        self.reads.push(SnapshotRead {
            path: path.to_path_buf(),
            want_sha256,
            reads: 1,
            state,
        });
        Ok(self.reads.len() - 1)
    }

    /// Read a file one time and store its blob. A file of 64 MiB or less goes through memory. A larger
    /// file goes through `write_stream`.
    fn read_once(
        &mut self,
        path: &Path,
        walked: Option<&fs::Metadata>,
        want_sha256: bool,
    ) -> Result<ReadState, StoreFileError> {
        let size = walked.map(fs::Metadata::len).unwrap_or(0);
        if size <= self.memory_limit {
            match collect::read_checked(path, walked, self.memory_limit) {
                Ok(Some(read)) => {
                    let blob = self
                        .write_blob(&read.bytes)
                        .map_err(StoreFileError::Store)?;
                    return Ok(ReadState::Waiting {
                        stored: StoredFile {
                            blob,
                            size: read.bytes.len() as u64,
                            sha256: want_sha256.then(|| ContentHash::of_bytes(&read.bytes)),
                        },
                        after: read.metadata,
                        done: read.done,
                    });
                }
                // The file grew above the limit after the walk.
                Ok(None) => {}
                Err(ReadProblem::Changed) => return Ok(ReadState::Again),
                Err(ReadProblem::Failed(_)) => return Err(StoreFileError::Read),
            }
        }
        self.stream_once(path, walked)
    }

    /// Store a file larger than 64 MiB with `write_stream`, one time.
    fn stream_once(
        &mut self,
        path: &Path,
        walked: Option<&fs::Metadata>,
    ) -> Result<ReadState, StoreFileError> {
        let (mut file, before) = match collect::open_checked(path, walked) {
            Ok(Some(open)) => open,
            Ok(None) => return Ok(ReadState::Again),
            Err(_) => return Err(StoreFileError::Read),
        };
        let size = before.len();
        let mut hasher = StreamHasher::default();
        let written = {
            let mut reader = ExactReader::new(&mut file, size, &mut hasher);
            gix::objs::Write::write_stream(
                &self.repo.objects,
                gix::objs::Kind::Blob,
                size,
                &mut reader,
            )
        };
        let Ok(id) = written else {
            return Ok(ReadState::Again);
        };
        // The stream write does not know the ID before the write. Keep the path for the flush.
        if self.object_path(id).exists() {
            self.keep(id);
        }
        if !collect::unchanged(&file, &before) {
            return Ok(ReadState::Again);
        }
        let done = Instant::now();
        let (sha256, _) = hasher.finish();
        Ok(ReadState::Waiting {
            stored: StoredFile {
                blob: id,
                size,
                sha256: Some(sha256),
            },
            after: before,
            done,
        })
    }

    /// The check after the quiet period (Section 5.1, step 7).
    ///
    /// 1. Wait one time, until `quiet_period` has passed after the last read.
    /// 2. Calculate the blob ID of each read file again. If it is the ID of the stored blob, the blob
    ///    is final. Put a project file in the cache if the cache rules permit it.
    /// 3. Read each changed file one more time and do steps 1 and 2 again. A file that changes again
    ///    is not stored. Before the second read, read the metadata again with the rules of the walk
    ///    ([`collect::metadata_again`]). Thus a save with a rename after the walk gives the new file,
    ///    not `read_failed`. `max_size` is the limit of the walk (`hash_only_above`).
    ///
    /// Thus the extra time of a snapshot is at most two quiet periods and the second reads, also for
    /// many files. The result has one item for each call of [`Self::store_file`]. `None` means
    /// `read_failed`.
    fn check_after_quiet_period(
        &mut self,
        quiet_period: Duration,
        cache: Option<&BlobCache>,
        start: SystemTime,
        max_size: u64,
    ) -> Result<Vec<Option<StoredFile>>, HistoryError> {
        for _round in 0..2 {
            let last = self
                .reads
                .iter()
                .filter_map(|read| match &read.state {
                    ReadState::Waiting { done, .. } => Some(*done),
                    _ => None,
                })
                .max();
            if let Some(last) = last {
                collect::wait_until(last + quiet_period);
            }
            #[cfg(test)]
            if let Some(hook) = self.after_wait.as_mut() {
                hook();
            }
            for read in &mut self.reads {
                let ReadState::Waiting { stored, after, .. } = &read.state else {
                    continue;
                };
                if collect::current_blob_id(&read.path, after) != Some(stored.blob) {
                    read.state = ReadState::Again;
                    continue;
                }
                // A linked file does not use the cache: its record needs the SHA-256 hash.
                if let Some(cache) = cache
                    && !read.want_sha256
                    && !collect::is_recent(after, start, collect::RECENT_WINDOW)
                {
                    cache.put(read.path.clone(), StatKey::of(after), stored.blob);
                }
                read.state = ReadState::Done(stored.clone());
            }
            for index in 0..self.reads.len() {
                if !matches!(self.reads[index].state, ReadState::Again) {
                    continue;
                }
                if self.reads[index].reads >= 2 {
                    self.reads[index].state = ReadState::Failed;
                    continue;
                }
                self.reads[index].reads = 2;
                let path = self.reads[index].path.clone();
                let Some(walked) = collect::metadata_again(&path, max_size) else {
                    self.reads[index].state = ReadState::Failed;
                    continue;
                };
                let want_sha256 = self.reads[index].want_sha256;
                let state = match self.read_once(&path, Some(&walked), want_sha256) {
                    Ok(state) => state,
                    Err(StoreFileError::Read) => ReadState::Failed,
                    Err(StoreFileError::Store(error)) => return Err(error),
                };
                self.reads[index].state = state;
            }
        }
        Ok(std::mem::take(&mut self.reads)
            .into_iter()
            .map(|read| match read.state {
                ReadState::Done(stored) => Some(stored),
                _ => None,
            })
            .collect())
    }

    /// Flush the new objects, their fan-out folders and the `objects` folder (Section 5.2).
    fn flush(&mut self) -> Result<(), HistoryError> {
        let files = std::mem::take(&mut self.new_files);
        let chunk = files.len().div_ceil(FLUSH_THREADS).max(1);
        let results: Vec<io::Result<()>> = std::thread::scope(|scope| {
            let handles: Vec<_> = files
                .chunks(chunk)
                .map(|part| {
                    scope.spawn(move || -> io::Result<()> {
                        for path in part {
                            sync_file(path)?;
                        }
                        Ok(())
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|handle| {
                    handle
                        .join()
                        .unwrap_or_else(|_| Err(io::Error::other("flush thread")))
                })
                .collect()
        });
        for result in results {
            result?;
        }
        for folder in std::mem::take(&mut self.folders) {
            sync_folder(&folder)?;
        }
        sync_folder(&self.objects)?;
        Ok(())
    }
}

/// A folder of the tree that the snapshot builds.
#[derive(Default)]
struct TreeNode {
    files: BTreeMap<String, TreeFile>,
    folders: BTreeMap<String, TreeNode>,
}

impl TreeNode {
    fn insert(&mut self, path: &str, file: TreeFile) {
        match path.split_once('/') {
            Some((first, rest)) => self
                .folders
                .entry(first.to_owned())
                .or_default()
                .insert(rest, file),
            None => {
                self.files.insert(path.to_owned(), file);
            }
        }
    }

    fn write(&self, writer: &mut ObjectWriter<'_>) -> Result<ObjectId, HistoryError> {
        let mut tree = gix::objs::Tree::empty();
        for (name, file) in &self.files {
            let kind = if file.executable {
                gix::objs::tree::EntryKind::BlobExecutable
            } else {
                gix::objs::tree::EntryKind::Blob
            };
            tree.entries.push(gix::objs::tree::Entry {
                mode: kind.into(),
                filename: name.as_str().into(),
                oid: file.blob,
            });
        }
        for (name, folder) in &self.folders {
            let id = folder.write(writer)?;
            tree.entries.push(gix::objs::tree::Entry {
                mode: gix::objs::tree::EntryKind::Tree.into(),
                filename: name.as_str().into(),
                oid: id,
            });
        }
        tree.entries.sort();
        writer.write_object(&tree)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input<'a>(root: &'a Path, kind: SnapshotKind, now: Timestamp) -> SnapshotInput<'a> {
        SnapshotInput {
            root,
            kind,
            name: if kind == SnapshotKind::Milestone {
                Some("Sent to PI")
            } else {
                None
            },
            project_id: "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
            now,
            hash_only_above: HASH_ONLY_ABOVE,
            warn_above: WARN_ABOVE,
            dedupe: kind == SnapshotKind::Auto,
            links: LinkPolicy {
                root: root.to_path_buf(),
                ..LinkPolicy::default()
            },
            cache: None,
            replace: None,
        }
    }

    fn project() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap().join("project");
        fs::create_dir_all(root.join("sections")).unwrap();
        fs::write(root.join("panelscribe.yaml"), "format_version: 1\n").unwrap();
        fs::write(root.join("sections/intro.md"), "# Intro\n").unwrap();
        (dir, root)
    }

    const T: i64 = 1_797_240_600_123;

    #[test]
    fn a_streamed_blob_write_gives_the_bytes_and_refuses_a_damaged_object() {
        let dir = tempfile::tempdir().unwrap();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let repo = store.repo().unwrap();
        let bytes: Vec<u8> = (0..3 * 1024 * 1024 + 11).map(|n| (n % 251) as u8).collect();
        let blob = repo.write_blob(&bytes).unwrap().detach();
        let target = dir.path().join("raw.bin");
        fs::write(&target, b"current").unwrap();
        let written = store.write_blob_file_above(blob, &target, 0).unwrap();
        assert_eq!(written.size, bytes.len() as u64);
        assert_eq!(written.sha256, ContentHash::of_bytes(&bytes));
        assert!(fs::read(&target).unwrap() == bytes);

        // Replace the object file with a valid zlib stream of different bytes and the same header.
        let hex = blob.to_string();
        let object = dir
            .path()
            .join("history/objects")
            .join(&hex[..2])
            .join(&hex[2..]);
        let mut other = format!("blob {}\0", bytes.len()).into_bytes();
        other.extend(std::iter::repeat_n(7u8, bytes.len()));
        let mut compressed = Vec::new();
        {
            let mut encoder = gix::zlib::stream::deflate::Write::new(
                &mut compressed,
                gix::zlib::Compression::BEST_SPEED,
            );
            encoder.write_all(&other).unwrap();
            encoder.flush().unwrap();
        }
        let mut permissions = fs::metadata(&object).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        fs::set_permissions(&object, permissions).unwrap();
        fs::write(&object, &compressed).unwrap();
        fs::write(&target, b"current").unwrap();
        match store.write_blob_file_above(blob, &target, 0) {
            Err(BlobWriteError::Store(HistoryError::Damaged(_))) => {}
            other => panic!("{other:?}"),
        }
        assert_eq!(fs::read(&target).unwrap(), b"current");
        // A cut object file also gives an error.
        fs::write(&object, &compressed[..compressed.len() / 2]).unwrap();
        assert!(matches!(
            store.write_blob_file_above(blob, &target, 0),
            Err(BlobWriteError::Store(_))
        ));
        assert_eq!(fs::read(&target).unwrap(), b"current");
        let leftovers = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|item| {
                item.file_name()
                    .to_string_lossy()
                    .starts_with(crate::atomic::TEMP_FILE_PREFIX)
            })
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn a_new_store_has_the_fixed_layout_and_no_hooks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history");
        let store = HistoryStore::open_or_create(&path).unwrap();
        assert_eq!(
            fs::read_to_string(path.join("config")).unwrap(),
            layout::STORE_CONFIG
        );
        assert_eq!(
            fs::read_to_string(path.join("HEAD")).unwrap(),
            layout::STORE_HEAD
        );
        assert!(!path.join("hooks").exists());
        assert!(store.list().unwrap().is_empty());
        // The next open writes a changed config file again.
        fs::write(
            path.join("config"),
            "[core]\n\tbare = false\n[include]\n\tpath = /x\n",
        )
        .unwrap();
        assert!(HistoryStore::open_existing_read_only(&path).is_err());
        HistoryStore::open_or_create(&path).unwrap();
        assert_eq!(
            fs::read_to_string(path.join("config")).unwrap(),
            layout::STORE_CONFIG
        );
        HistoryStore::open_existing_read_only(&path).unwrap();
        let names: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|item| item.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["history"]);
    }

    #[test]
    fn a_snapshot_reads_back_and_dedupe_gives_the_newest() {
        let (dir, root) = project();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let first = store
            .write_snapshot(input(&root, SnapshotKind::Auto, Timestamp::from_millis(T)))
            .unwrap();
        assert!(first.created);
        assert_eq!(first.snapshot.file_count, 2);
        let second = store
            .write_snapshot(input(
                &root,
                SnapshotKind::Auto,
                Timestamp::from_millis(T + 1000),
            ))
            .unwrap();
        assert!(!second.created);
        assert_eq!(second.snapshot, first.snapshot);
        let milestone = store
            .write_snapshot(input(
                &root,
                SnapshotKind::Milestone,
                Timestamp::from_millis(T + 2000),
            ))
            .unwrap();
        assert!(milestone.created);
        assert_eq!(milestone.snapshot.name.as_deref(), Some("Sent to PI"));

        let list = store.list().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].info, milestone.snapshot);
        assert_eq!(list[1].info, first.snapshot);

        let content = store.load(&first.snapshot.snapshot_id).unwrap();
        let paths: Vec<&str> = content.files.keys().map(String::as_str).collect();
        assert_eq!(paths, ["panelscribe.yaml", "sections/intro.md"]);
        let blob = content.files["sections/intro.md"].blob;
        assert_eq!(store.read_blob(blob).unwrap(), b"# Intro\n");
        assert_eq!(
            content.manifest.project_id,
            "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b"
        );

        assert!(matches!(
            store.load("20261214-093000-123-00000000"),
            Err(HistoryError::NotFound(_))
        ));
        assert!(matches!(store.load("../x"), Err(HistoryError::NotFound(_))));

        store
            .remove_snapshots(std::slice::from_ref(&first.snapshot.snapshot_id))
            .unwrap();
        assert_eq!(store.list().unwrap().len(), 1);
        let size = store.size().unwrap();
        assert!(size.bytes > 0);
        assert!(size.object_count >= 5);
    }

    #[test]
    fn the_removal_of_automatic_snapshots_keeps_a_milestone_with_the_same_id() {
        let (dir, root) = project();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let milestone = store
            .write_snapshot(input(
                &root,
                SnapshotKind::Milestone,
                Timestamp::from_millis(T),
            ))
            .unwrap();
        fs::write(root.join("sections/intro.md"), "# Intro\n\nMore text.\n").unwrap();
        let auto = store
            .write_snapshot(input(
                &root,
                SnapshotKind::Auto,
                Timestamp::from_millis(T + 1),
            ))
            .unwrap();
        // A co-author device makes an automatic reference with the ID of the milestone.
        let id = &milestone.snapshot.snapshot_id;
        let automatic = store.path().join("refs/panelscribe/snapshots");
        fs::copy(
            automatic.join(&auto.snapshot.snapshot_id),
            automatic.join(id),
        )
        .unwrap();

        store.remove_snapshots(std::slice::from_ref(id)).unwrap();

        assert!(!automatic.join(id).exists());
        assert!(
            store
                .path()
                .join("refs/panelscribe/milestones")
                .join(id)
                .is_file()
        );
        let ids: Vec<String> = store
            .list()
            .unwrap()
            .into_iter()
            .map(|record| record.info.snapshot_id)
            .collect();
        assert!(ids.contains(id));
        assert!(ids.contains(&auto.snapshot.snapshot_id));
    }

    #[test]
    fn a_conflict_copy_of_a_reference_is_ignored() {
        let (dir, root) = project();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let first = store
            .write_snapshot(input(&root, SnapshotKind::Auto, Timestamp::from_millis(T)))
            .unwrap();
        let folder = store.path().join("refs/panelscribe/snapshots");
        let id = &first.snapshot.snapshot_id;
        fs::copy(
            folder.join(id),
            folder.join(format!("{id} (Ada's conflicted copy 2026-12-14)")),
        )
        .unwrap();
        fs::write(
            folder.join("20261214-093000-123-bad00000"),
            "not a reference",
        )
        .unwrap();
        assert_eq!(store.list().unwrap().len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn the_execute_bit_and_links_are_handled() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, root) = project();
        fs::write(root.join("run.sh"), "#!/bin/sh\n").unwrap();
        fs::set_permissions(root.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink("sections", root.join("latest")).unwrap();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let result = store
            .write_snapshot(input(
                &root,
                SnapshotKind::Milestone,
                Timestamp::from_millis(T),
            ))
            .unwrap();
        assert_eq!(
            result.skipped_files,
            vec![SkippedFile {
                path: "latest".to_owned(),
                reason: SkipReason::SymbolicLink
            }]
        );
        let content = store.load(&result.snapshot.snapshot_id).unwrap();
        assert!(content.files["run.sh"].executable);
        assert!(!content.files["panelscribe.yaml"].executable);
    }

    #[test]
    fn hash_only_and_large_files_are_reported() {
        let (dir, root) = project();
        fs::write(root.join("big.bin"), vec![7u8; 300]).unwrap();
        fs::write(root.join("medium.bin"), vec![8u8; 150]).unwrap();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let mut snapshot_input = input(&root, SnapshotKind::Milestone, Timestamp::from_millis(T));
        snapshot_input.hash_only_above = 200;
        snapshot_input.warn_above = 100;
        let result = store.write_snapshot(snapshot_input).unwrap();
        assert_eq!(
            result.large_files,
            vec![
                LargeFile {
                    path: "big.bin".to_owned(),
                    size: 300,
                    stored: false
                },
                LargeFile {
                    path: "medium.bin".to_owned(),
                    size: 150,
                    stored: true
                },
            ]
        );
        let content = store.load(&result.snapshot.snapshot_id).unwrap();
        assert!(!content.files.contains_key("big.bin"));
        assert_eq!(content.manifest.hash_only_files.len(), 1);
        assert_eq!(
            content.manifest.hash_only_files[0].sha256,
            ContentHash::of_bytes(&[7u8; 300])
        );
    }

    /// Store one file with an object writer and do the check after the quiet period. `memory_limit`
    /// selects the read through memory or the read through `write_stream`. `linked` selects the rules
    /// of a linked file. `after_wait` runs after each wait of the check.
    fn store_one(
        store: &HistoryStore,
        path: &Path,
        memory_limit: u64,
        quiet_period: Duration,
        cache: Option<&BlobCache>,
        linked: bool,
        after_wait: Option<Box<dyn FnMut()>>,
    ) -> Option<Vec<u8>> {
        let repo = store.repo().unwrap();
        let mut writer = ObjectWriter::new(&repo, store.path());
        writer.memory_limit = memory_limit;
        writer.after_wait = after_wait;
        let walked = fs::symlink_metadata(path).unwrap();
        let start = SystemTime::now();
        let check = match writer.store_file(path, Some(&walked), cache, start, linked) {
            Ok(check) => check,
            Err(StoreFileError::Read) => return None,
            Err(StoreFileError::Store(error)) => panic!("{error}"),
        };
        let checked = writer
            .check_after_quiet_period(quiet_period, cache, start, HASH_ONLY_ABOVE)
            .unwrap();
        writer.flush().unwrap();
        let stored = checked[check].clone()?;
        let bytes = store.read_blob(stored.blob).unwrap();
        assert_eq!(stored.size, bytes.len() as u64);
        if linked {
            assert_eq!(stored.sha256, Some(ContentHash::of_bytes(&bytes)));
        }
        Some(bytes)
    }

    /// A temporary folder with a canonical path. The second read compares the canonical path.
    fn canonical_dir() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = fs::canonicalize(dir.path()).unwrap();
        (dir, path)
    }

    /// Write a file in place with the same size. Then set an old modification time. Thus only the
    /// content shows the change.
    fn write_in_place(path: &Path, bytes: &[u8]) {
        let mut file = File::options().write(true).open(path).unwrap();
        file.write_all(bytes).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(60))
            .unwrap();
    }

    /// A writer stops in the middle of a version for a time shorter than the quiet period. Both read
    /// paths give a complete version or `read_failed`, never a mix.
    #[test]
    fn a_stop_in_a_write_gives_no_mix_in_both_read_paths() {
        use std::io::Write as _;
        const SIZE: usize = 256 * 1024;
        for memory_limit in [MAX_MEMORY_BLOB, 1024] {
            let (_dir, dir) = canonical_dir();
            let path = dir.join("moving.bin");
            fs::write(&path, vec![1u8; SIZE]).unwrap();
            let store = HistoryStore::open_or_create(&dir.join("history")).unwrap();
            let (stopped, wait) = std::sync::mpsc::channel();
            let writer = {
                let path = path.clone();
                std::thread::spawn(move || {
                    let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
                    file.write_all(&[2u8; SIZE / 2]).unwrap();
                    stopped.send(()).unwrap();
                    std::thread::sleep(Duration::from_millis(50));
                    file.write_all(&[2u8; SIZE / 2]).unwrap();
                })
            };
            wait.recv().unwrap();
            let result = store_one(
                &store,
                &path,
                memory_limit,
                Duration::from_millis(400),
                None,
                true,
                None,
            );
            writer.join().unwrap();
            if let Some(bytes) = result {
                assert_eq!(bytes.len(), SIZE);
                assert!(
                    bytes.iter().all(|byte| *byte == bytes[0]),
                    "limit {memory_limit}: a mix of versions"
                );
            }
        }
    }

    /// The first read gets a mix of two versions. The writer completes the version during the quiet
    /// period. The check finds the change, and the second read gets the complete version. The test
    /// changes the file after the wait, at a known time.
    #[test]
    fn a_mix_found_by_the_check_gives_the_complete_version() {
        const SIZE: usize = 64 * 1024;
        for memory_limit in [MAX_MEMORY_BLOB, 1024] {
            let (_dir, dir) = canonical_dir();
            let path = dir.join("moving.bin");
            let mut mix = vec![1u8; SIZE];
            mix[..SIZE / 2].fill(2);
            fs::write(&path, &mix).unwrap();
            let store = HistoryStore::open_or_create(&dir.join("history")).unwrap();
            let mut waits = 0;
            let hook_path = path.clone();
            let hook = Box::new(move || {
                waits += 1;
                if waits == 1 {
                    write_in_place(&hook_path, &[2u8; SIZE]);
                }
            });
            let stored = store_one(
                &store,
                &path,
                memory_limit,
                Duration::from_millis(20),
                None,
                false,
                Some(hook),
            );
            assert_eq!(stored, Some(vec![2u8; SIZE]), "limit {memory_limit}");
        }
    }

    /// A file that changes in each quiet period gets two reads, then `read_failed`. The check waits two
    /// quiet periods. The file keeps an old modification time. Thus only the failed check keeps the
    /// file out of the cache.
    #[test]
    fn a_file_that_changes_in_each_quiet_period_is_not_stored() {
        const QUIET: Duration = Duration::from_millis(50);
        for memory_limit in [MAX_MEMORY_BLOB, 1024] {
            let (_dir, dir) = canonical_dir();
            let path = dir.join("moving.bin");
            fs::write(&path, [0u8; 4096]).unwrap();
            write_in_place(&path, &[0u8; 4096]);
            let store = HistoryStore::open_or_create(&dir.join("history")).unwrap();
            let mut version = 0u8;
            let hook_path = path.clone();
            let hook = Box::new(move || {
                version += 1;
                write_in_place(&hook_path, &[version; 4096]);
            });
            let cache = BlobCache::default();
            let started = std::time::Instant::now();
            let result = store_one(
                &store,
                &path,
                memory_limit,
                QUIET,
                Some(&cache),
                false,
                Some(hook),
            );
            let took = started.elapsed();
            assert!(
                result.is_none(),
                "limit {memory_limit}: the file was stored"
            );
            assert!(cache.is_empty());
            assert!(took >= 2 * QUIET, "{took:?}");
        }
    }

    /// A save with a temporary file and a rename replaces the file after the read. The second read
    /// examines the metadata again and stores the new file. Before this rule, the second read compared
    /// the new file with the metadata of the walk, and the snapshot skipped the file with
    /// `read_failed`.
    #[test]
    fn a_save_with_a_rename_in_the_quiet_period_gives_the_new_file() {
        for (memory_limit, linked) in [(MAX_MEMORY_BLOB, false), (1024, false), (1024, true)] {
            let (_dir, dir) = canonical_dir();
            let path = dir.join("saved.md");
            fs::write(&path, "first version\n").unwrap();
            let store = HistoryStore::open_or_create(&dir.join("history")).unwrap();
            let mut waits = 0;
            let hook_dir = dir.clone();
            let hook = Box::new(move || {
                waits += 1;
                if waits == 1 {
                    let temporary = hook_dir.join(".saved.md.tmp");
                    fs::write(&temporary, "second version\n").unwrap();
                    fs::rename(&temporary, hook_dir.join("saved.md")).unwrap();
                }
            });
            let stored = store_one(
                &store,
                &path,
                memory_limit,
                Duration::from_millis(20),
                None,
                linked,
                Some(hook),
            );
            assert_eq!(
                stored.as_deref(),
                Some(&b"second version\n"[..]),
                "limit {memory_limit}, linked {linked}"
            );
        }
    }

    /// A link that replaces the file or its folder after the read does not give a file outside the
    /// walk. The second read finds the link and the snapshot skips the file.
    #[cfg(unix)]
    #[test]
    fn a_link_in_the_quiet_period_is_not_followed() {
        for replace_folder in [false, true] {
            let (_dir, dir) = canonical_dir();
            let outside = dir.join("outside");
            fs::create_dir_all(&outside).unwrap();
            fs::write(outside.join("a.md"), "secret\n").unwrap();
            let folder = dir.join("project/notes");
            fs::create_dir_all(&folder).unwrap();
            let path = folder.join("a.md");
            fs::write(&path, "project file\n").unwrap();
            let store = HistoryStore::open_or_create(&dir.join("history")).unwrap();
            let mut waits = 0;
            let (hook_folder, hook_outside) = (folder.clone(), outside.clone());
            let hook = Box::new(move || {
                waits += 1;
                if waits != 1 {
                    return;
                }
                if replace_folder {
                    fs::rename(&hook_folder, hook_folder.with_file_name("notes-old")).unwrap();
                    std::os::unix::fs::symlink(&hook_outside, &hook_folder).unwrap();
                } else {
                    fs::remove_file(hook_folder.join("a.md")).unwrap();
                    std::os::unix::fs::symlink(hook_outside.join("a.md"), hook_folder.join("a.md"))
                        .unwrap();
                }
            });
            let stored = store_one(
                &store,
                &path,
                MAX_MEMORY_BLOB,
                Duration::from_millis(20),
                None,
                false,
                Some(hook),
            );
            assert_eq!(stored, None, "replace folder {replace_folder}");
        }
    }

    /// A file with no change is stored after one quiet period, in both read paths. Its old
    /// modification time lets the check put a project file in the cache. A linked file does not use
    /// the cache.
    #[test]
    fn a_quiet_file_is_stored_and_cached_in_both_read_paths() {
        for (memory_limit, linked) in [(MAX_MEMORY_BLOB, false), (1024, false), (1024, true)] {
            let (_dir, dir) = canonical_dir();
            let path = dir.join("still.bin");
            let bytes: Vec<u8> = (0..70_000u32).map(|n| (n % 253) as u8).collect();
            fs::write(&path, &bytes).unwrap();
            write_in_place(&path, &bytes);
            let store = HistoryStore::open_or_create(&dir.join("history")).unwrap();
            let cache = BlobCache::default();
            let started = std::time::Instant::now();
            let stored = store_one(
                &store,
                &path,
                memory_limit,
                Duration::from_millis(100),
                Some(&cache),
                linked,
                None,
            );
            assert!(started.elapsed() >= Duration::from_millis(100));
            assert_eq!(stored, Some(bytes.clone()));
            let key = StatKey::of(&fs::metadata(&path).unwrap());
            let expected = (!linked).then(|| crate::hash::git_blob_id(&bytes).unwrap());
            assert_eq!(cache.get(&path, &key), expected, "linked {linked}");
        }
    }

    #[test]
    fn the_cache_gives_the_blob_of_an_unchanged_file() {
        let (dir, root) = project();
        let old = SystemTime::now() - Duration::from_secs(60);
        for name in ["panelscribe.yaml", "sections/intro.md"] {
            File::options()
                .write(true)
                .open(root.join(name))
                .unwrap()
                .set_modified(old)
                .unwrap();
        }
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        let cache = BlobCache::default();
        let mut first = input(&root, SnapshotKind::Milestone, Timestamp::from_millis(T));
        first.cache = Some(&cache);
        store.write_snapshot(first).unwrap();
        assert_eq!(cache.len(), 2);
        let mut second = input(
            &root,
            SnapshotKind::Milestone,
            Timestamp::from_millis(T + 1),
        );
        second.cache = Some(&cache);
        let result = store.write_snapshot(second).unwrap();
        assert!(result.created);
    }
}
