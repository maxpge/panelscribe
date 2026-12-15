//! Copy and merge of history stores for a change of the history location
//! (`docs/M1-DESIGN.md`, Section 5.6).
//!
//! The two locations are often on different volumes. Thus the procedure copies and does not rename
//! the store. Each copied file goes to a temporary name first. Then the function flushes and renames
//! it. Thus a crash never leaves a half-written object or reference under its real name.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::atomic::{rename_with_retry, sync_folder};

/// A test hook. The procedure calls it at the start of each step with the name of the step. An error
/// stops the procedure at that point, as a crash would.
pub type StepHook<'a> = &'a dyn Fn(&str) -> io::Result<()>;

/// A hook that does nothing.
pub fn no_hook(_step: &str) -> io::Result<()> {
    Ok(())
}

fn random_hex() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..8].to_owned()
}

/// True for a temporary file of `gix` or of a reference write.
fn is_temporary(name: &str) -> bool {
    name.starts_with(".tmp") || name.ends_with(".lock")
}

/// Copy one file with a flush. The target must not exist.
fn copy_file_flushed(source: &Path, target: &Path) -> io::Result<()> {
    fs::copy(source, target)?;
    super::sync_file(target)
}

/// Copy the store `source` to the new folder `target`. The copy goes to the temporary folder
/// `history.panelscribe-move-<8 hexadecimal digits>` beside `target`, with a flush of each file and each
/// folder. Then the function renames the temporary folder to `target`. The caller checked the layout of
/// `source`.
pub fn copy_store(source: &Path, target: &Path, hook: StepHook<'_>) -> io::Result<()> {
    hook("copy")?;
    let parent = target
        .parent()
        .ok_or_else(|| io::Error::other("the target has no parent folder"))?;
    fs::create_dir_all(parent)?;
    let temporary = super::move_folder_name(target);
    let mut folders: Vec<(PathBuf, PathBuf)> = vec![(source.to_path_buf(), temporary.clone())];
    let mut made: Vec<PathBuf> = Vec::new();
    while let Some((from, to)) = folders.pop() {
        fs::create_dir(&to)?;
        made.push(to.clone());
        for item in fs::read_dir(&from)? {
            let item = item?;
            let kind = item.file_type()?;
            let name = item.file_name();
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                folders.push((item.path(), to.join(&name)));
            } else if kind.is_file() && !is_temporary(&name.to_string_lossy()) {
                hook("copy-file")?;
                copy_file_flushed(&item.path(), &to.join(&name))?;
            }
        }
    }
    for folder in made.iter().rev() {
        sync_folder(folder)?;
    }
    hook("rename")?;
    rename_with_retry(&temporary, target)?;
    sync_folder(parent)
}

/// Copy a file to the target folder under a temporary name, flush it, and rename it.
fn place_file(source: &Path, folder: &Path, name: &str) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let temporary = folder.join(format!(".tmp-panelscribe-{}", random_hex()));
    copy_file_flushed(source, &temporary)?;
    rename_with_retry(&temporary, &folder.join(name))
}

/// Merge `source` into the existing store `target` (Section 5.6, step 4). First the objects and the
/// pack files that only the source has, then the references in `refs/panelscribe/` that the target
/// does not have. Thus no reference points to a missing object. The caller checked both layouts.
pub fn merge_store(source: &Path, target: &Path, hook: StepHook<'_>) -> io::Result<()> {
    hook("merge-objects")?;
    let source_objects = source.join("objects");
    let target_objects = target.join("objects");
    let mut changed: Vec<PathBuf> = Vec::new();
    if let Ok(items) = fs::read_dir(&source_objects) {
        for item in items.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if !item.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            if name.len() == 2 && name.bytes().all(|b| b.is_ascii_hexdigit()) {
                for file in fs::read_dir(item.path())?.flatten() {
                    let file_name = file.file_name().to_string_lossy().into_owned();
                    if !file.file_type().is_ok_and(|kind| kind.is_file())
                        || is_temporary(&file_name)
                    {
                        continue;
                    }
                    let folder = target_objects.join(&name);
                    if fs::symlink_metadata(folder.join(&file_name)).is_ok() {
                        continue;
                    }
                    hook("merge-object")?;
                    place_file(&file.path(), &folder, &file_name)?;
                    changed.push(folder);
                }
            }
        }
    }
    // Pack files: the `.pack` and `.rev` files first, the `.idx` file last. Git uses a pack only when
    // its index exists.
    let source_pack = source_objects.join("pack");
    let target_pack = target_objects.join("pack");
    if let Ok(items) = fs::read_dir(&source_pack) {
        let mut names: Vec<String> = items
            .flatten()
            .filter(|item| item.file_type().is_ok_and(|kind| kind.is_file()))
            .map(|item| item.file_name().to_string_lossy().into_owned())
            .filter(|name| {
                name.ends_with(".pack") || name.ends_with(".idx") || name.ends_with(".rev")
            })
            .collect();
        names.sort_by_key(|name| (name.ends_with(".idx"), name.clone()));
        for name in names {
            if fs::symlink_metadata(target_pack.join(&name)).is_ok() {
                continue;
            }
            hook("merge-pack")?;
            place_file(&source_pack.join(&name), &target_pack, &name)?;
            changed.push(target_pack.clone());
        }
    }
    changed.sort();
    changed.dedup();
    for folder in &changed {
        sync_folder(folder)?;
    }
    sync_folder(&target_objects)?;

    hook("merge-refs")?;
    let existing: std::collections::BTreeSet<String> = super::snapshot_references(target)
        .into_iter()
        .map(|(name, _)| name)
        .collect();
    let mut ref_folders = Vec::new();
    for (name, id) in super::snapshot_references(source) {
        if existing.contains(&name) {
            continue;
        }
        let path = target.join(&name);
        let folder = path
            .parent()
            .ok_or_else(|| io::Error::other("a reference has no folder"))?
            .to_path_buf();
        fs::create_dir_all(&folder)?;
        let file_name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let temporary = folder.join(format!("{file_name}.lock"));
        fs::write(&temporary, format!("{id}\n"))?;
        super::sync_file(&temporary)?;
        hook("merge-ref")?;
        rename_with_retry(&temporary, &path)?;
        ref_folders.push(folder);
    }
    ref_folders.sort();
    ref_folders.dedup();
    for folder in &ref_folders {
        sync_folder(folder)?;
    }
    for folder in ["refs/panelscribe", "refs"] {
        let path = target.join(folder);
        if path.is_dir() {
            sync_folder(&path)?;
        }
    }
    Ok(())
}

/// Remove the left-overs of an interrupted copy: each folder `history.panelscribe-move-*` in `folder`.
/// The function never follows a link: it removes a link as a link. `min_age` keeps newer left-overs.
pub fn remove_move_leftovers(
    folder: &Path,
    now: crate::clock::Timestamp,
    min_age: std::time::Duration,
) -> usize {
    let Ok(items) = fs::read_dir(folder) else {
        return 0;
    };
    let mut removed = 0;
    for item in items.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if !name.starts_with("history.panelscribe-move-") {
            continue;
        }
        let path = item.path();
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !min_age.is_zero() {
            let old = super::prune::arrival_time(&metadata).is_some_and(|time| {
                let time = crate::clock::Timestamp::from_system_time(time);
                time < now && now.since(time) > min_age
            });
            if !old {
                continue;
            }
        }
        let result = if metadata.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
        if result.is_ok() {
            removed += 1;
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::Timestamp;
    use crate::history::linked::LinkPolicy;
    use crate::history::{HistoryStore, SnapshotInput};
    use crate::types::SnapshotKind;

    fn snapshot(store: &HistoryStore, root: &Path, millis: i64) -> String {
        store
            .write_snapshot(SnapshotInput {
                root,
                kind: SnapshotKind::Milestone,
                name: Some("m"),
                project_id: "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
                now: Timestamp::from_millis(millis),
                hash_only_above: super::super::HASH_ONLY_ABOVE,
                warn_above: super::super::WARN_ABOVE,
                dedupe: false,
                links: LinkPolicy {
                    root: root.to_path_buf(),
                    ..LinkPolicy::default()
                },
                cache: None,
                replace: None,
            })
            .unwrap()
            .snapshot
            .snapshot_id
    }

    #[test]
    fn copy_and_merge_keep_all_snapshots() {
        let dir = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(dir.path()).unwrap();
        let root = base.join("project");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "a").unwrap();
        let first = HistoryStore::open_or_create(&base.join("one/history")).unwrap();
        let id1 = snapshot(&first, &root, 1_797_240_600_000);
        fs::write(root.join("a.md"), "b").unwrap();
        let id2 = snapshot(&first, &root, 1_797_240_601_000);

        let target = base.join("two/history");
        copy_store(first.path(), &target, &no_hook).unwrap();
        let copied = HistoryStore::open_or_create(&target).unwrap();
        let ids: Vec<String> = copied
            .list()
            .unwrap()
            .into_iter()
            .map(|r| r.info.snapshot_id)
            .collect();
        assert_eq!(ids, [id2.clone(), id1.clone()]);
        assert_eq!(
            remove_move_leftovers(
                &base.join("two"),
                Timestamp::from_millis(0),
                std::time::Duration::ZERO
            ),
            0
        );

        fs::write(root.join("a.md"), "c").unwrap();
        let other = HistoryStore::open_or_create(&base.join("three/history")).unwrap();
        let id3 = snapshot(&other, &root, 1_797_240_602_000);
        merge_store(first.path(), other.path(), &no_hook).unwrap();
        let merged: Vec<String> = other
            .list()
            .unwrap()
            .into_iter()
            .map(|r| r.info.snapshot_id)
            .collect();
        assert_eq!(merged, [id3, id2.clone(), id1]);
        // Each snapshot can load: no object is missing.
        for record in other.list().unwrap() {
            other.load(&record.info.snapshot_id).unwrap();
        }
    }

    #[test]
    fn an_interrupted_copy_leaves_only_a_temporary_folder() {
        let dir = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(dir.path()).unwrap();
        let root = base.join("project");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "a").unwrap();
        let first = HistoryStore::open_or_create(&base.join("one/history")).unwrap();
        snapshot(&first, &root, 1_797_240_600_000);
        let target = base.join("two/history");
        let fail = |step: &str| {
            if step == "rename" {
                Err(io::Error::other("stop"))
            } else {
                Ok(())
            }
        };
        assert!(copy_store(first.path(), &target, &fail).is_err());
        assert!(!target.exists());
        assert_eq!(
            remove_move_leftovers(
                &base.join("two"),
                Timestamp::from_millis(0),
                std::time::Duration::ZERO
            ),
            1
        );
        assert_eq!(fs::read_dir(base.join("two")).unwrap().count(), 0);
    }
}
