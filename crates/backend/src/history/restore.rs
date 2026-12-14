//! The file steps of a restore (`docs/M1-DESIGN.md`, Section 5.3, steps 5 to 12).
//!
//! The session does the other steps: the gate, the check of the snapshot, the `before-restore`
//! snapshot and the marker. A restore never writes to a path outside the project folder. It never
//! writes into `.git` or `.panelscribe/history/`. Each write target is a real folder below the
//! canonical root after step 7, and its path passes the rules of Section 7.5 for `.git` and
//! `.panelscribe`.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use super::collect::walk_project;
use super::linked::restored_file_name;
use super::manifest::{MANIFEST_FORMAT_VERSION, RestoreRecord, RestoredFileRecord};
use super::{
    BlobWriteError, HistoryStore, MAX_MEMORY_BLOB, SnapshotContent, TreeFile, WrittenBlob,
};
use crate::appdata::write_json;
use crate::atomic::{rename_with_retry, sync_folder};
use crate::clock::{Timestamp, new_time_id};
use crate::errors::AdapterError;
use crate::hash::git_blob_id_of_file;
use crate::names::check_windows_name;
use crate::project_fs::{
    check_not_reserved_allow_hidden, display_path, ensure_real_folder, is_cloud_placeholder,
};
use crate::trash::Trash;
use crate::types::{FileNotRestored, NotRestoredReason, RestoredLinkedFile, TrashReason};
use crate::watcher::{Expected, OwnWrites};

/// The folder for the old versions of the linked files (step 12).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LinkedFolder {
    /// `.panelscribe/restored/` in the project folder.
    Project,
    /// A folder on the local disk, outside the project folder: `<appdata>/projects/<id>/restored/`.
    /// A project in a cloud folder uses it. A sync program sends each file in the project folder to
    /// each person who shares the folder. A linked file from outside that folder is possibly private.
    Local(PathBuf),
}

/// The data that the file steps need.
pub struct RestoreContext<'a> {
    /// The canonical project root.
    pub root: &'a Path,
    /// The store.
    pub store: &'a HistoryStore,
    /// The checked snapshot.
    pub content: &'a SnapshotContent,
    /// The trash of the project.
    pub trash: &'a Trash,
    /// The own writes of the session.
    pub own: &'a OwnWrites,
    /// False on a volume that ignores case.
    pub case_sensitive: bool,
    /// True on Windows: the names of Section 10 apply.
    pub windows_names: bool,
    /// The time of the restore.
    pub now: Timestamp,
    /// The files that the `before-restore` snapshot did not store: files with only a hash and skipped
    /// files. Before step 8 replaces such a file, it moves the file to the trash. Else the content
    /// would be in no snapshot and not in the trash.
    pub not_saved: &'a HashSet<String>,
    /// The folder for the old versions of the linked files.
    pub linked_folder: &'a LinkedFolder,
    /// Called with a relative path before a move or a rename of that path.
    pub before_move: &'a dyn Fn(&str),
    /// Called with a relative path after a move or a rename of that path.
    pub after_move: &'a dyn Fn(&str),
}

impl std::fmt::Debug for RestoreContext<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RestoreContext")
            .field("root", &self.root)
            .field("case_sensitive", &self.case_sensitive)
            .finish_non_exhaustive()
    }
}

/// The result of the file steps.
#[derive(Debug, Default)]
pub struct RestoreOutcome {
    /// The number of written files.
    pub written: u64,
    /// The paths that went to the trash.
    pub moved_to_trash: Vec<String>,
    /// The restored linked files.
    pub linked: Vec<RestoredLinkedFile>,
    /// The files that the restore did not restore.
    pub not_restored: Vec<FileNotRestored>,
}

/// The folded form of a name (Section 5.5). On macOS, the name is first changed to NFC.
pub fn fold_name(name: &str) -> String {
    if cfg!(target_os = "macos") {
        use unicode_normalization::UnicodeNormalization;
        name.nfc().collect::<String>().to_lowercase()
    } else {
        name.to_lowercase()
    }
}

fn fold_path(path: &str) -> String {
    path.split('/').map(fold_name).collect::<Vec<_>>().join("/")
}

fn io_error(error: std::io::Error, relative: &str) -> AdapterError {
    AdapterError::from_io(&error, relative)
}

fn parent_of(relative: &str) -> &str {
    relative
        .rsplit_once('/')
        .map(|(parent, _)| parent)
        .unwrap_or("")
}

/// The names in a folder.
fn folder_names(folder: &Path) -> Vec<String> {
    fs::read_dir(folder)
        .map(|items| {
            items
                .flatten()
                .filter_map(|item| item.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default()
}

/// A random suffix of 8 hexadecimal digits.
fn random_hex() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..8].to_owned()
}

/// Steps 5 to 12. Each step stops at the first error.
pub fn restore_files(ctx: &RestoreContext<'_>) -> Result<RestoreOutcome, AdapterError> {
    let root = ctx.root;
    let mut outcome = RestoreOutcome::default();

    // Step 5: the plan.
    let mut targets: BTreeMap<String, TreeFile> = BTreeMap::new();
    for (path, file) in &ctx.content.files {
        if ctx.windows_names
            && path
                .split('/')
                .any(|part| check_windows_name(part).is_some())
        {
            outcome.not_restored.push(FileNotRestored {
                path: path.clone(),
                reason: NotRestoredReason::NameNotPermitted,
            });
            continue;
        }
        targets.insert(path.clone(), *file);
    }
    if !ctx.case_sensitive {
        // The first spelling of each folded folder wins. The first file of each folded path wins.
        let mut folder_spelling: BTreeMap<String, String> = BTreeMap::new();
        let mut seen: BTreeMap<String, String> = BTreeMap::new();
        let mut kept = BTreeMap::new();
        for (path, file) in targets {
            let parts: Vec<&str> = path.split('/').collect();
            let mut spelled = Vec::new();
            for index in 0..parts.len() - 1 {
                let prefix = parts[..=index].join("/");
                let folded = fold_path(&prefix);
                let winner = folder_spelling.entry(folded).or_insert(prefix);
                spelled.push(
                    winner
                        .rsplit_once('/')
                        .map(|(_, last)| last.to_owned())
                        .unwrap_or_else(|| winner.clone()),
                );
            }
            spelled.push(parts[parts.len() - 1].to_owned());
            let spelled = spelled.join("/");
            let folded = fold_path(&spelled);
            if seen.contains_key(&folded) {
                outcome.not_restored.push(FileNotRestored {
                    path,
                    reason: NotRestoredReason::CaseCollision,
                });
                continue;
            }
            seen.insert(folded, spelled.clone());
            kept.insert(spelled, file);
        }
        targets = kept;
    }
    let keep_on_disk: HashSet<String> = ctx
        .content
        .manifest
        .hash_only_files
        .iter()
        .map(|file| file.path.clone())
        .chain(
            ctx.content
                .manifest
                .skipped
                .iter()
                .map(|file| file.path.clone()),
        )
        .collect();

    // Step 6: align names on a volume that ignores case.
    if !ctx.case_sensitive {
        let mut done: HashSet<String> = HashSet::new();
        for path in targets.keys() {
            let parts: Vec<&str> = path.split('/').collect();
            for index in 0..parts.len() {
                let wanted = parts[..=index].join("/");
                if !done.insert(wanted.clone()) {
                    continue;
                }
                let parent = parent_of(&wanted);
                let folder = if parent.is_empty() {
                    root.to_path_buf()
                } else {
                    root.join(parent)
                };
                if !fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir()) {
                    break;
                }
                let name = parts[index];
                let names = folder_names(&folder);
                if names.iter().any(|stored| stored == name) {
                    continue;
                }
                let folded = fold_name(name);
                let Some(stored) = names.iter().find(|stored| fold_name(stored) == folded) else {
                    break;
                };
                let old_relative = if parent.is_empty() {
                    stored.clone()
                } else {
                    format!("{parent}/{stored}")
                };
                (ctx.before_move)(&old_relative);
                ctx.own.register(&old_relative, Expected::Absent, true);
                let temporary = folder.join(format!(".panelscribe-case-{}", random_hex()));
                rename_with_retry(&folder.join(stored), &temporary)
                    .map_err(|error| io_error(error, &old_relative))?;
                rename_with_retry(&temporary, &folder.join(name))
                    .map_err(|error| io_error(error, &wanted))?;
                sync_folder(&folder).map_err(|error| io_error(error, &wanted))?;
                (ctx.after_move)(&wanted);
            }
        }
    }

    // Step 7: clear the way.
    let mut checked: HashSet<String> = HashSet::new();
    for path in targets.keys() {
        let parts: Vec<&str> = path.split('/').collect();
        for index in 0..parts.len() - 1 {
            let prefix = parts[..=index].join("/");
            if !checked.insert(prefix.clone()) {
                continue;
            }
            let full = root.join(&prefix);
            match fs::symlink_metadata(&full) {
                Ok(metadata) if metadata.is_dir() => {}
                Ok(_) => {
                    // A file, a symbolic link or a junction where a folder must be. The rename moves
                    // only the link, not its target.
                    move_to_trash(ctx, &prefix, &mut outcome)?;
                    create_folder(ctx, &prefix)?;
                }
                Err(_) => {}
            }
        }
        let full = root.join(path);
        if let Ok(metadata) = fs::symlink_metadata(&full)
            && metadata.is_dir()
        {
            move_to_trash(ctx, path, &mut outcome)?;
        }
    }

    // Step 8: write files.
    for (path, file) in &targets {
        let full = root.join(path);
        let parent = parent_of(path);
        if !parent.is_empty() {
            create_folders(ctx, parent)?;
        }
        check_target(root, path)?;
        match current_state(ctx, path, &full, file)? {
            Current::Same => {}
            Current::Replace => {
                write_blob(ctx, file.blob, &full, Some(path))?;
                outcome.written += 1;
            }
            Current::KeepInTrash => {
                // The `before-restore` snapshot does not contain this item. Move it to the trash
                // first, so that the restore of that snapshot or the trash can give it back.
                move_to_trash(ctx, path, &mut outcome)?;
                write_blob(ctx, file.blob, &full, Some(path))?;
                outcome.written += 1;
            }
        }
        set_mode(&full, file.executable).map_err(|error| io_error(error, path))?;
    }

    // Step 9: move the other files to the trash.
    let walk = walk_project(root, "", None).map_err(|error| io_error(error, ""))?;
    let target_folded: HashSet<String> = if ctx.case_sensitive {
        HashSet::new()
    } else {
        targets.keys().map(|path| fold_path(path)).collect()
    };
    let mut emptied: BTreeSet<String> = BTreeSet::new();
    for item in walk.files() {
        let path = &item.relative;
        let in_targets = if ctx.case_sensitive {
            targets.contains_key(path)
        } else {
            target_folded.contains(&fold_path(path))
        };
        if in_targets || keep_on_disk.contains(path) {
            continue;
        }
        // Read the folder list again. Move the file only if the list contains its exact name.
        let parent = parent_of(path);
        let name = path.rsplit('/').next().unwrap_or(path);
        let folder = if parent.is_empty() {
            root.to_path_buf()
        } else {
            root.join(parent)
        };
        if !folder_names(&folder).iter().any(|stored| stored == name) {
            continue;
        }
        move_to_trash(ctx, path, &mut outcome)?;
        if !parent.is_empty() {
            emptied.insert(parent.to_owned());
        }
    }

    // Step 10: examine the files with only a hash.
    for file in &ctx.content.manifest.hash_only_files {
        let same = crate::hash::hash_file(&root.join(&file.path))
            .ok()
            .flatten()
            .is_some_and(|(hash, _)| hash == file.sha256);
        if !same {
            outcome.not_restored.push(FileNotRestored {
                path: file.path.clone(),
                reason: NotRestoredReason::HashOnly,
            });
        }
    }

    // Step 11: remove the folders that became empty in step 9. A folder that was empty before the
    // restore is not in the list, because it contained no file.
    for folder in emptied.iter().rev() {
        let mut current = folder.clone();
        loop {
            let full = root.join(&current);
            let empty = fs::read_dir(&full).is_ok_and(|mut items| items.next().is_none());
            if !empty || !fs::symlink_metadata(&full).is_ok_and(|m| m.is_dir()) {
                break;
            }
            ctx.own.register(&current, Expected::Absent, false);
            if fs::remove_dir(&full).is_err() {
                break;
            }
            match current.rsplit_once('/') {
                Some((parent, _)) => current = parent.to_owned(),
                None => break,
            }
        }
    }

    // Step 12: the stored linked files.
    outcome.linked = restore_linked(ctx)?;
    outcome.not_restored.sort_by(|a, b| a.path.cmp(&b.path));
    outcome.moved_to_trash.sort();
    Ok(outcome)
}

/// The state of the item at a target path before step 8.
enum Current {
    /// The file has the content of the snapshot.
    Same,
    /// No item, or a file that the `before-restore` snapshot stored. Write the blob.
    Replace,
    /// An item that the `before-restore` snapshot did not store. Move it to the trash, then write.
    KeepInTrash,
}

/// Compare the item at a target path with the snapshot. The function never reads a cloud placeholder,
/// because a read would start a download. A file that the `before-restore` snapshot did not store can
/// be larger than 2 GiB. Thus the function reads such a file only if the sizes agree.
fn current_state(
    ctx: &RestoreContext<'_>,
    relative: &str,
    full: &Path,
    file: &TreeFile,
) -> Result<Current, AdapterError> {
    let metadata = match fs::symlink_metadata(full) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(Current::Replace),
    };
    if !metadata.is_file() {
        // A symbolic link or a special file. The `before-restore` snapshot skips it.
        return Ok(Current::KeepInTrash);
    }
    if is_cloud_placeholder(&metadata) {
        return Ok(Current::KeepInTrash);
    }
    let not_saved = ctx.not_saved.contains(relative);
    if not_saved {
        let size = ctx
            .store
            .blob_size(file.blob)
            .map_err(|error| error.to_adapter(&display_path(ctx.store.path())))?;
        if size != metadata.len() {
            return Ok(Current::KeepInTrash);
        }
    }
    let same = git_blob_id_of_file(full).is_ok_and(|id| id == file.blob);
    Ok(match (same, not_saved) {
        (true, _) => Current::Same,
        (false, false) => Current::Replace,
        (false, true) => Current::KeepInTrash,
    })
}

/// Write a blob to a file with an atomic write. A blob larger than 64 MiB goes through a stream. With a
/// relative project path, the function registers the own write first. The watcher does not hash a
/// file larger than 64 MiB, thus such a write has the expected state `Unhashed`.
fn write_blob(
    ctx: &RestoreContext<'_>,
    blob: gix::ObjectId,
    full: &Path,
    relative: Option<&str>,
) -> Result<WrittenBlob, AdapterError> {
    let store_label = || display_path(ctx.store.path());
    if let Some(relative) = relative {
        let size = ctx
            .store
            .blob_size(blob)
            .map_err(|error| error.to_adapter(&store_label()))?;
        if size <= MAX_MEMORY_BLOB {
            let bytes = ctx
                .store
                .read_blob(blob)
                .map_err(|error| error.to_adapter(&store_label()))?;
            ctx.own.register(
                relative,
                Expected::File(crate::hash::ContentHash::of_bytes(&bytes)),
                false,
            );
        } else {
            ctx.own.register(relative, Expected::Unhashed, false);
        }
    }
    let label = relative.unwrap_or(".panelscribe/restored");
    ctx.store
        .write_blob_file(blob, full)
        .map_err(|error| match error {
            BlobWriteError::Store(error) => error.to_adapter(&store_label()),
            BlobWriteError::Write(error) => io_error(error, label),
        })
}

/// Check a write target: rules of Section 7.5 for `.git` and `.panelscribe`, and the canonical parent
/// in the canonical root.
fn check_target(root: &Path, relative: &str) -> Result<(), AdapterError> {
    check_not_reserved_allow_hidden(relative)?;
    let parent = parent_of(relative);
    let parent_path = if parent.is_empty() {
        root.to_path_buf()
    } else {
        root.join(parent)
    };
    let canonical = fs::canonicalize(&parent_path).map_err(|error| io_error(error, relative))?;
    let below = crate::project_fs::relative_text(root, &canonical)
        .ok_or_else(|| AdapterError::outside_project(relative))?;
    if !below.is_empty() {
        check_not_reserved_allow_hidden(&below)?;
    }
    Ok(())
}

fn move_to_trash(
    ctx: &RestoreContext<'_>,
    relative: &str,
    outcome: &mut RestoreOutcome,
) -> Result<(), AdapterError> {
    check_not_reserved_allow_hidden(relative)?;
    (ctx.before_move)(relative);
    ctx.own.register(relative, Expected::Absent, true);
    let result = ctx.trash.move_in(relative, TrashReason::Restore, ctx.now);
    (ctx.after_move)(relative);
    result?;
    outcome.moved_to_trash.push(relative.to_owned());
    Ok(())
}

fn create_folder(ctx: &RestoreContext<'_>, relative: &str) -> Result<(), AdapterError> {
    ctx.own.register(relative, Expected::Folder, false);
    let full = ctx.root.join(relative);
    fs::create_dir(&full).map_err(|error| io_error(error, relative))?;
    if let Some(parent) = full.parent() {
        sync_folder(parent).map_err(|error| io_error(error, relative))?;
    }
    Ok(())
}

/// Make each missing folder of a path. Each existing part must be a real folder after step 7.
fn create_folders(ctx: &RestoreContext<'_>, relative: &str) -> Result<(), AdapterError> {
    let parts: Vec<&str> = relative.split('/').collect();
    for index in 0..parts.len() {
        let prefix = parts[..=index].join("/");
        match fs::symlink_metadata(ctx.root.join(&prefix)) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return Err(AdapterError::path_exists(&prefix)),
            Err(_) => create_folder(ctx, &prefix)?,
        }
    }
    Ok(())
}

/// Set the mode `0o755` or `0o644` on Unix. Windows has no execute bit.
fn set_mode(path: &Path, executable: bool) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if executable { 0o755 } else { 0o644 };
        let current = fs::symlink_metadata(path)?.permissions().mode() & 0o777;
        if current != mode {
            fs::set_permissions(path, fs::Permissions::from_mode(mode))?;
        }
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = (path, executable);
        Ok(())
    }
}

/// Step 12. Write the stored linked files to `<restoreId>/` in the folder of [`LinkedFolder`], and
/// `restore.json`.
fn restore_linked(ctx: &RestoreContext<'_>) -> Result<Vec<RestoredLinkedFile>, AdapterError> {
    let stored: Vec<_> = ctx
        .content
        .manifest
        .linked_files
        .iter()
        .filter(|record| record.stored)
        .filter_map(|record| {
            let entry = record.entry.as_ref()?;
            let blob = ctx.content.linked.get(entry)?;
            let index: usize = entry.rsplit('/').next()?.parse().ok()?;
            Some((record, *blob, index))
        })
        .collect();
    if stored.is_empty() {
        return Ok(Vec::new());
    }
    let label = ".panelscribe/restored";
    let restored = match ctx.linked_folder {
        LinkedFolder::Project => {
            let panelscribe = ctx.root.join(".panelscribe");
            let restored = panelscribe.join("restored");
            for folder in [&panelscribe, &restored] {
                if fs::symlink_metadata(folder).is_err() {
                    fs::create_dir(folder).map_err(|error| io_error(error, label))?;
                }
                ensure_real_folder(folder, ctx.now).map_err(|error| io_error(error, label))?;
            }
            restored
        }
        LinkedFolder::Local(folder) => {
            fs::create_dir_all(folder).map_err(|error| io_error(error, label))?;
            folder.clone()
        }
    };
    let restore_id = new_time_id(ctx.now);
    let folder = restored.join(&restore_id);
    fs::create_dir(&folder).map_err(|error| io_error(error, label))?;
    let mut records = Vec::new();
    let mut result = Vec::new();
    for (record, blob, index) in stored {
        let name = restored_file_name(index, &record.link);
        let target: PathBuf = folder.join(&name);
        let written = write_blob(ctx, blob, &target, None)?;
        let restored_path = match ctx.linked_folder {
            LinkedFolder::Project => Some(format!("{label}/{restore_id}/{name}")),
            LinkedFolder::Local(_) => None,
        };
        records.push(RestoredFileRecord {
            declared_in: record.declared_in.clone(),
            field: record.field,
            link: record.link.clone(),
            file: name,
            size: written.size,
            sha256: written.sha256,
        });
        result.push(RestoredLinkedFile {
            declared_in: record.declared_in.clone(),
            field: record.field,
            link: record.link.clone(),
            absolute_path: display_path(&target),
            restored_path,
        });
    }
    let record = RestoreRecord {
        format_version: MANIFEST_FORMAT_VERSION,
        restore_id,
        snapshot_id: ctx.content.record.info.snapshot_id.clone(),
        created_at: ctx.now.to_iso(),
        files: records,
    };
    write_json(&folder.join("restore.json"), &record).map_err(|error| io_error(error, label))?;
    sync_folder(&restored).map_err(|error| io_error(error, label))?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folded_names_ignore_case() {
        assert_eq!(fold_name("Growth.MD"), "growth.md");
        assert_eq!(fold_path("Results/Growth.md"), "results/growth.md");
    }
}
