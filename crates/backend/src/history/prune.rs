//! The prune of a history store (`docs/M1-DESIGN.md`, Section 6.3).
//!
//! The prune removes loose objects that no reference uses. It does not start the `git` program. It
//! never changes `objects/pack/` or `objects/info/`, and it never follows a link.

use std::collections::HashSet;
use std::fs::{self, Metadata};
use std::io;
use std::path::Path;
use std::time::{Duration, SystemTime};

use gix::ObjectId;

use super::HistoryError;
use super::layout::check_store_layout;
use crate::clock::Timestamp;

/// The result of a prune.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PruneReport {
    /// The number of removed object files.
    pub removed_objects: usize,
    /// The number of removed temporary files and lock files.
    pub removed_temporary: usize,
    /// The number of marked objects.
    pub marked: usize,
    /// The reason why the prune stopped and removed nothing.
    pub stopped: Option<String>,
}

/// The largest reference file that the prune reads.
const MAX_REF_BYTES: u64 = 4096;

/// Read an object ID text with 40 hexadecimal digits.
fn parse_id(text: &str) -> Option<ObjectId> {
    let text = text.trim();
    if text.len() != 40 || !text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    ObjectId::from_hex(text.as_bytes()).ok()
}

/// The start points of the mark: each reference in `refs/` and in `packed-refs`, and `HEAD` if it
/// resolves. `Err` names a reference that the prune cannot read. Then the prune stops.
fn mark_roots(dir: &Path) -> Result<Vec<ObjectId>, String> {
    let mut roots = Vec::new();
    let mut folders = vec![dir.join("refs")];
    while let Some(folder) = folders.pop() {
        let Ok(items) = fs::read_dir(&folder) else {
            if folder == dir.join("refs") {
                break;
            }
            return Err(format!("cannot read {}", folder.display()));
        };
        for item in items {
            let item = item.map_err(|error| error.to_string())?;
            let path = item.path();
            let kind = item.file_type().map_err(|error| error.to_string())?;
            if kind.is_dir() {
                folders.push(path);
                continue;
            }
            if !kind.is_file() || path.extension().is_some_and(|e| e == "lock") {
                continue;
            }
            let text = read_small(&path)
                .ok_or_else(|| format!("cannot read the reference {}", path.display()))?;
            if text.starts_with("ref: ") {
                // A symbolic reference. Its target is also a reference in refs/ or does not exist.
                continue;
            }
            let id = parse_id(&text).ok_or_else(|| format!("bad reference {}", path.display()))?;
            roots.push(id);
        }
    }
    if let Some(text) = read_small_any(&dir.join("packed-refs")) {
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let hex = line.trim_start_matches('^');
            let hex = hex.split(' ').next().unwrap_or("");
            let id = parse_id(hex).ok_or_else(|| "bad packed-refs line".to_owned())?;
            roots.push(id);
        }
    }
    if let Some(text) = read_small(&dir.join("HEAD"))
        && let Some(id) = parse_id(&text)
    {
        roots.push(id);
    }
    Ok(roots)
}

fn read_small(path: &Path) -> Option<String> {
    let bytes = crate::project_fs::read_limited(path, MAX_REF_BYTES).ok()??;
    String::from_utf8(bytes).ok()
}

fn read_small_any(path: &Path) -> Option<String> {
    let bytes = crate::project_fs::read_limited(path, 256 * 1024 * 1024).ok()??;
    String::from_utf8(bytes).ok()
}

/// Mark each object that the roots use. `Err` names a missing or damaged object.
fn mark(repo: &gix::Repository, roots: Vec<ObjectId>) -> Result<HashSet<ObjectId>, String> {
    let mut marked = HashSet::new();
    let mut stack = roots;
    while let Some(id) = stack.pop() {
        if !marked.insert(id) {
            continue;
        }
        let object = repo
            .try_find_object(id)
            .map_err(|error| format!("cannot read {id}: {error}"))?
            .ok_or_else(|| format!("missing object {id}"))?;
        match object.kind {
            gix::objs::Kind::Commit => {
                let commit = gix::objs::CommitRef::from_bytes(&object.data, gix::hash::Kind::Sha1)
                    .map_err(|error| format!("bad commit {id}: {error}"))?;
                stack.push(commit.tree());
                stack.extend(commit.parents());
            }
            gix::objs::Kind::Tree => {
                let tree = gix::objs::TreeRef::from_bytes(&object.data, gix::hash::Kind::Sha1)
                    .map_err(|error| format!("bad tree {id}: {error}"))?;
                for entry in tree.entries {
                    if entry.mode.is_commit() {
                        // A submodule commit is not in this store.
                        continue;
                    }
                    let child = entry.oid.to_owned();
                    if entry.mode.is_tree() {
                        stack.push(child);
                    } else if marked.insert(child) && !repo.has_object(child) {
                        return Err(format!("missing object {child}"));
                    }
                }
            }
            gix::objs::Kind::Tag => {
                let tag = gix::objs::TagRef::from_bytes(&object.data, gix::hash::Kind::Sha1)
                    .map_err(|error| format!("bad tag {id}: {error}"))?;
                stack.push(tag.target());
            }
            gix::objs::Kind::Blob => {}
        }
    }
    Ok(marked)
}

/// The later of the modification time and the change time (Unix) or the creation time (Windows).
/// A sync program keeps the modification time of the other computer, but the change time or the
/// creation time is the time of the copy to this computer.
pub fn arrival_time(metadata: &Metadata) -> Option<SystemTime> {
    let modified = metadata.modified().ok();
    #[cfg(unix)]
    let changed = {
        use std::os::unix::fs::MetadataExt;
        let seconds = metadata.ctime();
        let nanos = metadata.ctime_nsec();
        if seconds >= 0 {
            Some(SystemTime::UNIX_EPOCH + Duration::new(seconds as u64, nanos.max(0) as u32))
        } else {
            None
        }
    };
    #[cfg(not(unix))]
    let changed = metadata.created().ok();
    match (modified, changed) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    }
}

/// True if the item is older than the grace time.
fn is_old(metadata: &Metadata, now: Timestamp, grace: Duration) -> bool {
    let Some(time) = arrival_time(metadata) else {
        return false;
    };
    let time = Timestamp::from_system_time(time);
    time < now && now.since(time) > grace
}

/// Remove a file. A different program can hold it on Windows.
fn remove_file(path: &Path) -> io::Result<()> {
    crate::atomic::with_retry(|| fs::remove_file(path))
}

/// Run the prune. The caller holds the history gate.
pub fn prune_store(
    repo: &gix::Repository,
    dir: &Path,
    now: Timestamp,
    grace: Duration,
) -> Result<PruneReport, HistoryError> {
    check_store_layout(dir).map_err(HistoryError::Layout)?;
    let mut report = PruneReport::default();
    let roots = match mark_roots(dir) {
        Ok(roots) => roots,
        Err(reason) => {
            report.stopped = Some(reason);
            return Ok(report);
        }
    };
    let marked = match mark(repo, roots) {
        Ok(marked) => marked,
        Err(reason) => {
            report.stopped = Some(reason);
            return Ok(report);
        }
    };
    report.marked = marked.len();

    let objects = dir.join("objects");
    let Ok(items) = fs::read_dir(&objects) else {
        return Ok(report);
    };
    for item in items.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        let Ok(kind) = item.file_type() else {
            continue;
        };
        let path = item.path();
        if kind.is_file() && name.starts_with(".tmp") {
            if let Ok(metadata) = fs::symlink_metadata(&path)
                && is_old(&metadata, now, grace)
                && remove_file(&path).is_ok()
            {
                report.removed_temporary += 1;
            }
            continue;
        }
        let fan_out = name.len() == 2 && name.bytes().all(|b| b.is_ascii_hexdigit());
        if !kind.is_dir() || !fan_out {
            continue;
        }
        let Ok(files) = fs::read_dir(&path) else {
            continue;
        };
        for file in files.flatten() {
            let Ok(file_kind) = file.file_type() else {
                continue;
            };
            if !file_kind.is_file() {
                continue;
            }
            let rest = file.file_name().to_string_lossy().into_owned();
            let file_path = file.path();
            if rest.starts_with(".tmp") || rest.starts_with("tmp") {
                if let Ok(metadata) = fs::symlink_metadata(&file_path)
                    && is_old(&metadata, now, grace)
                    && remove_file(&file_path).is_ok()
                {
                    report.removed_temporary += 1;
                }
                continue;
            }
            let Some(id) = parse_id(&format!("{name}{rest}")) else {
                continue;
            };
            if marked.contains(&id) {
                continue;
            }
            if let Ok(metadata) = fs::symlink_metadata(&file_path)
                && is_old(&metadata, now, grace)
                && remove_file(&file_path).is_ok()
            {
                report.removed_objects += 1;
            }
        }
    }

    // Lock files of an interrupted reference write.
    let mut folders = vec![dir.join("refs")];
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
            } else if kind.is_file()
                && path.extension().is_some_and(|e| e == "lock")
                && fs::symlink_metadata(&path).is_ok_and(|m| is_old(&m, now, grace))
                && remove_file(&path).is_ok()
            {
                report.removed_temporary += 1;
            }
        }
    }
    for name in ["packed-refs.lock", "HEAD.lock", "config.lock"] {
        let path = dir.join(name);
        if fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && is_old(&m, now, grace))
            && remove_file(&path).is_ok()
        {
            report.removed_temporary += 1;
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::HistoryStore;
    use std::fs::File;

    fn store() -> (tempfile::TempDir, HistoryStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = HistoryStore::open_or_create(&dir.path().join("history")).unwrap();
        (dir, store)
    }

    fn set_old(path: &Path) {
        let old = SystemTime::now() - Duration::from_secs(3600 * 24 * 30);
        let file = File::options()
            .write(true)
            .open(path)
            .or_else(|_| File::open(path))
            .unwrap();
        file.set_modified(old).unwrap();
    }

    fn object_path(dir: &Path, id: ObjectId) -> std::path::PathBuf {
        let hex = id.to_string();
        dir.join("objects").join(&hex[..2]).join(&hex[2..])
    }

    #[test]
    fn unused_old_objects_go_and_used_objects_stay() {
        let (_dir, store) = store();
        let repo = store.repo().unwrap();
        let used = repo.write_blob(b"used").unwrap().detach();
        let mut tree = gix::objs::Tree::empty();
        tree.entries.push(gix::objs::tree::Entry {
            mode: gix::objs::tree::EntryKind::Blob.into(),
            filename: "a".into(),
            oid: used,
        });
        let tree_id = repo.write_object(&tree).unwrap().detach();
        let signature = gix::actor::Signature {
            name: "Panelscribe".into(),
            email: "snapshot@panelscribe.invalid".into(),
            time: gix::date::Time::new(1_797_240_600, 0),
        };
        let commit = gix::objs::Commit {
            tree: tree_id,
            parents: Default::default(),
            author: signature.clone(),
            committer: signature,
            encoding: None,
            message: "x\n".into(),
            extra_headers: vec![],
        };
        let commit_id = repo.write_object(&commit).unwrap().detach();
        repo.reference(
            "refs/panelscribe/snapshots/20261214-093000-123-a1b2c3d4",
            commit_id,
            gix::refs::transaction::PreviousValue::MustNotExist,
            "",
        )
        .unwrap();
        let unused_old = repo.write_blob(b"unused old").unwrap().detach();
        let unused_new = repo.write_blob(b"unused new").unwrap().detach();
        let dir = store.path().to_path_buf();
        for id in [used, tree_id, commit_id, unused_old] {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(object_path(&dir, id), fs::Permissions::from_mode(0o644))
                    .unwrap();
            }
            set_old(&object_path(&dir, id));
        }
        let now = Timestamp::from_system_time(SystemTime::now());
        let grace = Duration::from_secs(600);

        // The change time of each object is new. Thus no object is old yet.
        let report = prune_store(&repo, &dir, now, grace).unwrap();
        assert_eq!(report.removed_objects, 0);
        assert_eq!(report.stopped, None);

        // One hour later, the grace time (10 min) of all objects is over. Thus both unused objects go,
        // and the used objects stay. The test cannot set the change time of a file, so the old
        // modification time alone does not remove an object (see above).
        let later = now.plus(Duration::from_secs(3600));
        fs::write(dir.join("objects/.tmp-old"), "x").unwrap();
        fs::create_dir_all(dir.join("refs/panelscribe/snapshots")).unwrap();
        fs::write(dir.join("refs/panelscribe/snapshots/x.lock"), "x").unwrap();
        let report = prune_store(&repo, &dir, later, grace).unwrap();
        assert_eq!(report.removed_objects, 2);
        assert_eq!(report.removed_temporary, 2);
        assert!(object_path(&dir, used).exists());
        assert!(object_path(&dir, tree_id).exists());
        assert!(object_path(&dir, commit_id).exists());
        assert!(!object_path(&dir, unused_old).exists());
        assert!(!object_path(&dir, unused_new).exists());
    }

    #[test]
    fn a_missing_object_stops_the_prune() {
        let (_dir, store) = store();
        let repo = store.repo().unwrap();
        let dir = store.path().to_path_buf();
        let unused = repo.write_blob(b"unused").unwrap().detach();
        fs::create_dir_all(dir.join("refs/panelscribe/snapshots")).unwrap();
        fs::write(
            dir.join("refs/panelscribe/snapshots/20261214-093000-123-a1b2c3d4"),
            "1111111111111111111111111111111111111111\n",
        )
        .unwrap();
        let later =
            Timestamp::from_system_time(SystemTime::now()).plus(Duration::from_secs(86_400));
        let report = prune_store(&repo, &dir, later, Duration::from_secs(600)).unwrap();
        assert!(report.stopped.is_some());
        assert_eq!(report.removed_objects, 0);
        assert!(object_path(&dir, unused).exists());
    }

    #[test]
    fn pack_files_stay() {
        let (_dir, store) = store();
        let repo = store.repo().unwrap();
        let dir = store.path().to_path_buf();
        let pack = dir.join("objects/pack/pack-1.pack");
        fs::write(&pack, "x").unwrap();
        set_old(&pack);
        let later =
            Timestamp::from_system_time(SystemTime::now()).plus(Duration::from_secs(86_400));
        prune_store(&repo, &dir, later, Duration::from_secs(600)).unwrap();
        assert!(pack.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_store_with_a_link_is_refused() {
        let (dir, store) = store();
        let repo = store.repo().unwrap();
        let outside = dir.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, store.path().join("objects/ab")).unwrap();
        let now = Timestamp::from_system_time(SystemTime::now());
        assert!(matches!(
            prune_store(&repo, store.path(), now, Duration::from_secs(600)),
            Err(HistoryError::Layout(_))
        ));
    }
}
