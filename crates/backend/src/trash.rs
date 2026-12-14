//! The project trash in `.panelscribe/trash/` (`docs/FORMAT.md`, Section 12.3).
//!
//! Each entry is one folder `<entryId>/` with `entry.json` and `content/<name>`.
//! The backend writes `entry.json` first. Then it renames the item into `content/`.
//! Both paths are on the same volume, thus the rename is atomic.
//!
//! The backend does not trust the trash. A project can come from a different person. Thus a restore
//! checks `originalPath` with the rules for `.git` and `.panelscribe` and with the canonical path
//! (`docs/M1-DESIGN.md`, Section 5.7). An entry that breaks a rule is not an entry.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::appdata::write_json;
use crate::atomic::{rename_with_retry, sync_folder};
use crate::clock::{Timestamp, is_time_id, new_time_id};
use crate::errors::AdapterError;
use crate::names::check_windows_name;
use crate::paths::is_missing;
use crate::project_fs::{
    check_not_reserved_allow_hidden, is_real_folder, normalize_relative, read_limited,
    resolve_path_allow_hidden, split_last,
};
use crate::types::{ItemKind, TrashEntry, TrashReason, TrashRestoreResult};

/// The maximum size of `entry.json` that the backend reads.
const MAX_ENTRY_BYTES: u64 = 64 * 1024;

/// The content of `entry.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryFile {
    format_version: u32,
    entry_id: String,
    original_path: String,
    kind: ItemKind,
    deleted_at: String,
    reason: TrashReason,
    file_count: u64,
    size: u64,
}

impl EntryFile {
    fn entry(&self) -> TrashEntry {
        TrashEntry {
            entry_id: self.entry_id.clone(),
            original_path: self.original_path.clone(),
            kind: self.kind,
            deleted_at: self.deleted_at.clone(),
            reason: self.reason,
            file_count: self.file_count,
            size: self.size,
        }
    }
}

/// The trash of one project.
#[derive(Debug)]
pub struct Trash {
    root: PathBuf,
    dir: PathBuf,
}

impl Trash {
    /// The trash of the project with the given canonical root.
    pub fn new(project_root: &Path) -> Self {
        Trash {
            root: project_root.to_path_buf(),
            dir: project_root.join(".panelscribe").join("trash"),
        }
    }

    /// The trash folder.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Move a file or a folder of the project into the trash.
    ///
    /// `relative` is a normal relative path that the caller checked. The function moves the item
    /// itself. If the item is a link, it moves the link, not its target.
    pub fn move_in(
        &self,
        relative: &str,
        reason: TrashReason,
        now: Timestamp,
    ) -> Result<TrashEntry, AdapterError> {
        let Some((_, name)) = split_last(relative) else {
            return Err(AdapterError::path_reserved(relative));
        };
        let item = self.root.join(relative);
        let metadata =
            fs::symlink_metadata(&item).map_err(|error| AdapterError::from_io(&error, relative))?;
        let kind = if metadata.is_dir() {
            ItemKind::Folder
        } else {
            ItemKind::File
        };
        let (file_count, size) = count_files(&item, &metadata);
        self.prepare_dir()
            .map_err(|error| AdapterError::from_io(&error, relative))?;

        let (entry_id, entry_dir) = self
            .new_entry_dir(now)
            .map_err(|error| AdapterError::from_io(&error, relative))?;
        let file = EntryFile {
            format_version: 1,
            entry_id: entry_id.clone(),
            original_path: relative.to_owned(),
            kind,
            deleted_at: now.to_iso(),
            reason,
            file_count,
            size,
        };
        let result = (|| -> io::Result<()> {
            write_json(&entry_dir.join("entry.json"), &file)?;
            let content = entry_dir.join("content");
            fs::create_dir(&content)?;
            sync_folder(&entry_dir)?;
            // This rename is the step that moves the item.
            rename_with_retry(&item, &content.join(name))?;
            sync_folder(&content)?;
            if let Some(parent) = item.parent() {
                sync_folder(parent)?;
            }
            Ok(())
        })();
        if let Err(error) = result {
            // The item did not move. Remove the incomplete entry.
            let _ = fs::remove_dir_all(&entry_dir);
            return Err(AdapterError::from_io(&error, relative));
        }
        Ok(file.entry())
    }

    /// List the trash, newest first. Entries that break a rule are not in the list.
    pub fn list(&self) -> Result<Vec<TrashEntry>, AdapterError> {
        let mut entries = Vec::new();
        for id in self.entry_ids() {
            if let Some((file, _)) = self.load_entry(&id) {
                entries.push(file.entry());
            }
        }
        entries.sort_by(|a, b| b.entry_id.cmp(&a.entry_id));
        Ok(entries)
    }

    /// Move an item from the trash back to its original path.
    ///
    /// Errors: `trash.not_found` for an unknown entry or an entry that breaks a rule,
    /// `path.exists` if the original path is not free.
    pub fn restore(&self, entry_id: &str) -> Result<TrashRestoreResult, AdapterError> {
        let not_found = || AdapterError::trash_not_found(entry_id);
        if !is_time_id(entry_id) {
            return Err(not_found());
        }
        let (file, content_item) = self.load_entry(entry_id).ok_or_else(not_found)?;
        let original = file.original_path.as_str();
        let (parent, name) = split_last(original).ok_or_else(not_found)?;
        // Resolve the parent with the canonical check. A link to `.git` or outside the project fails.
        let parent_path = resolve_path_allow_hidden(&self.root, parent).map_err(|_| not_found())?;
        let target = parent_path.join(name);
        match fs::symlink_metadata(&target) {
            Ok(_) => return Err(AdapterError::path_exists(original)),
            Err(error) if is_missing(&error) => {}
            Err(error) => return Err(AdapterError::from_io(&error, original)),
        }
        // Each new part must agree with the Windows name rules.
        let mut missing = Vec::new();
        let mut current = parent_path.clone();
        while !current.exists() && current.starts_with(&self.root) && current != self.root {
            missing.push(current.clone());
            if !current.pop() {
                break;
            }
        }
        // The item itself existed with its name. Only new folders get the check.
        for folder in &missing {
            let part = folder
                .file_name()
                .map(|part| part.to_string_lossy().into_owned())
                .unwrap_or_default();
            if check_windows_name(&part).is_some() {
                return Err(not_found());
            }
        }
        if !missing.is_empty() {
            fs::create_dir_all(&parent_path)
                .map_err(|error| AdapterError::from_io(&error, original))?;
        }
        rename_with_retry(&content_item, &target)
            .map_err(|error| AdapterError::from_io(&error, original))?;
        let _ = sync_folder(&parent_path);
        let entry_dir = self.dir.join(entry_id);
        let _ = fs::remove_file(entry_dir.join("entry.json"));
        let _ = fs::remove_dir(entry_dir.join("content"));
        let _ = fs::remove_dir(&entry_dir);
        let _ = sync_folder(&self.dir);
        Ok(TrashRestoreResult {
            restored_path: original.to_owned(),
        })
    }

    /// Remove the entry folders of interrupted moves: `entry.json` exists and `content/` has no item.
    /// An entry folder with no `entry.json` stays. Returns the number of removed folders.
    ///
    /// `min_age` keeps newer entries. In a cloud folder, the sync program can copy `entry.json` of a
    /// different computer before `content/<name>`. A removal at that time would go back to all
    /// computers and remove the item in the trash. Thus a project in a cloud folder gives the age of
    /// 24 h, as for the other left-overs (`docs/M1-DESIGN.md`, Section 11.1, step 8).
    pub fn remove_incomplete_entries(
        &self,
        now: Timestamp,
        min_age: Duration,
    ) -> io::Result<usize> {
        let mut removed = 0;
        for id in self.entry_ids() {
            let entry_dir = self.dir.join(&id);
            if !is_real_folder(&entry_dir) {
                continue;
            }
            let entry_file = entry_dir.join("entry.json");
            let Ok(entry_metadata) = fs::symlink_metadata(&entry_file) else {
                continue;
            };
            if !min_age.is_zero() {
                let newest = [Some(entry_metadata), fs::symlink_metadata(&entry_dir).ok()]
                    .into_iter()
                    .flatten()
                    .filter_map(|metadata| crate::history::prune::arrival_time(&metadata))
                    .max();
                let old_enough = newest.is_some_and(|time| {
                    let time = Timestamp::from_system_time(time);
                    time < now && now.since(time) > min_age
                });
                if !old_enough {
                    continue;
                }
            }
            let content = entry_dir.join("content");
            let empty = match fs::read_dir(&content) {
                Ok(mut items) => items.next().is_none(),
                Err(error) if is_missing(&error) => true,
                Err(_) => false,
            };
            if empty {
                fs::remove_dir_all(&entry_dir)?;
                removed += 1;
            }
        }
        if removed > 0 {
            sync_folder(&self.dir)?;
        }
        Ok(removed)
    }

    fn prepare_dir(&self) -> io::Result<()> {
        let panelscribe = self.dir.parent().unwrap_or(&self.root);
        for folder in [panelscribe, self.dir.as_path()] {
            match fs::symlink_metadata(folder) {
                Ok(metadata) if metadata.is_dir() => {}
                Ok(_) => {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "the trash folder is not a real folder",
                    ));
                }
                Err(error) if is_missing(&error) => fs::create_dir(folder)?,
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    fn new_entry_dir(&self, now: Timestamp) -> io::Result<(String, PathBuf)> {
        for _ in 0..16 {
            let id = new_time_id(now);
            let dir = self.dir.join(&id);
            match fs::create_dir(&dir) {
                Ok(()) => return Ok((id, dir)),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }
        Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "no free trash entry ID",
        ))
    }

    /// The names of the trash folder that have the form of an entry ID.
    fn entry_ids(&self) -> Vec<String> {
        if !is_real_folder(&self.dir) {
            return Vec::new();
        }
        let Ok(items) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        items
            .filter_map(|item| item.ok()?.file_name().into_string().ok())
            .filter(|name| is_time_id(name))
            .collect()
    }

    /// Read and check one entry. Returns the entry and the path of its item in `content/`.
    fn load_entry(&self, entry_id: &str) -> Option<(EntryFile, PathBuf)> {
        let entry_dir = self.dir.join(entry_id);
        if !is_real_folder(&self.dir) || !is_real_folder(&entry_dir) {
            return None;
        }
        let entry_file = entry_dir.join("entry.json");
        if !fs::symlink_metadata(&entry_file).ok()?.is_file() {
            return None;
        }
        let bytes = read_limited(&entry_file, MAX_ENTRY_BYTES).ok()??;
        let file: EntryFile = serde_json::from_slice(&bytes).ok()?;
        if file.entry_id != entry_id || file.format_version != 1 {
            return None;
        }
        // The original path must be a normal path that passes the rules for `.git` and `.panelscribe`.
        let normal = normalize_relative(&file.original_path).ok()?;
        if normal != file.original_path || normal.is_empty() {
            return None;
        }
        check_not_reserved_allow_hidden(&normal).ok()?;
        let (_, name) = split_last(&normal)?;
        let content = entry_dir.join("content");
        if !is_real_folder(&content) {
            return None;
        }
        let item = content.join(name);
        let metadata = fs::symlink_metadata(&item).ok()?;
        // The item in content/ must not be a link. A link would let a restore point outside.
        if metadata.file_type().is_symlink() {
            return None;
        }
        Some((file, item))
    }
}

/// The number of files and the total size of an item. The walk does not follow links.
fn count_files(item: &Path, metadata: &fs::Metadata) -> (u64, u64) {
    if !metadata.is_dir() {
        return (
            1,
            if metadata.is_file() {
                metadata.len()
            } else {
                0
            },
        );
    }
    let (mut count, mut size) = (0u64, 0u64);
    let mut stack = vec![item.to_path_buf()];
    while let Some(folder) = stack.pop() {
        let Ok(items) = fs::read_dir(&folder) else {
            continue;
        };
        for entry in items.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                stack.push(entry.path());
            } else {
                count += 1;
                if file_type.is_file() {
                    size += entry.metadata().map(|m| m.len()).unwrap_or(0);
                }
            }
        }
    }
    (count, size)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;

    const NOW: Timestamp = Timestamp::from_millis(1_797_240_600_123);

    fn project() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join("figures/growth")).unwrap();
        fs::write(root.join("figures/growth/figure.yaml"), "id: growth\n").unwrap();
        fs::write(root.join("figures/growth/legend.md"), "# Legend\n").unwrap();
        fs::write(root.join("results.md"), "text").unwrap();
        (dir, root)
    }

    #[test]
    fn folder_moves_in_and_back() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let entry = trash
            .move_in("figures/growth", TrashReason::Delete, NOW)
            .unwrap();
        assert_eq!(entry.kind, ItemKind::Folder);
        assert_eq!(entry.file_count, 2);
        assert_eq!(entry.size, 11 + 9);
        assert_eq!(entry.deleted_at, "2026-12-14T09:30:00.123Z");
        assert!(entry.entry_id.starts_with("20261214-093000-123-"));
        assert!(!root.join("figures/growth").exists());
        let stored = trash
            .dir()
            .join(&entry.entry_id)
            .join("content/growth/legend.md");
        assert_eq!(fs::read_to_string(stored).unwrap(), "# Legend\n");
        assert_eq!(trash.list().unwrap(), vec![entry.clone()]);

        let result = trash.restore(&entry.entry_id).unwrap();
        assert_eq!(result.restored_path, "figures/growth");
        assert_eq!(
            fs::read_to_string(root.join("figures/growth/legend.md")).unwrap(),
            "# Legend\n"
        );
        assert!(trash.list().unwrap().is_empty());
        assert!(!trash.dir().join(&entry.entry_id).exists());
    }

    #[test]
    fn entry_file_has_the_documented_fields() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let entry = trash
            .move_in("results.md", TrashReason::Restore, NOW)
            .unwrap();
        let text =
            fs::read_to_string(trash.dir().join(&entry.entry_id).join("entry.json")).unwrap();
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["formatVersion"], 1);
        assert_eq!(value["originalPath"], "results.md");
        assert_eq!(value["kind"], "file");
        assert_eq!(value["reason"], "restore");
        assert_eq!(value["fileCount"], 1);
        assert_eq!(value["size"], 4);
    }

    #[test]
    fn list_is_newest_first() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let first = trash
            .move_in("results.md", TrashReason::Delete, NOW)
            .unwrap();
        let later = NOW.plus(std::time::Duration::from_secs(1));
        let second = trash
            .move_in("figures/growth", TrashReason::Delete, later)
            .unwrap();
        let ids: Vec<String> = trash
            .list()
            .unwrap()
            .into_iter()
            .map(|e| e.entry_id)
            .collect();
        assert_eq!(ids, [second.entry_id, first.entry_id]);
    }

    #[test]
    fn restore_needs_a_free_original_path() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let entry = trash
            .move_in("results.md", TrashReason::Delete, NOW)
            .unwrap();
        fs::write(root.join("results.md"), "new").unwrap();
        let error = trash.restore(&entry.entry_id).unwrap_err();
        assert_eq!(error, AdapterError::path_exists("results.md"));
        assert_eq!(fs::read_to_string(root.join("results.md")).unwrap(), "new");
    }

    #[test]
    fn restore_makes_missing_parent_folders() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let entry = trash
            .move_in("figures/growth/legend.md", TrashReason::Delete, NOW)
            .unwrap();
        fs::remove_dir_all(root.join("figures")).unwrap();
        trash.restore(&entry.entry_id).unwrap();
        assert!(root.join("figures/growth/legend.md").is_file());
    }

    #[test]
    fn unknown_and_malformed_ids_give_not_found() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        for id in [
            "",
            "../../x",
            "20261214-093000-123-a1b2c3d4",
            "20261214-093000-123-A1B2C3D4",
        ] {
            assert_eq!(
                trash.restore(id).unwrap_err().code,
                ErrorCode::TrashNotFound,
                "{id}"
            );
        }
    }

    #[test]
    fn incomplete_entries_go_away_and_entries_without_entry_file_stay() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let entry = trash
            .move_in("results.md", TrashReason::Delete, NOW)
            .unwrap();
        // An interrupted move: entry.json and an empty content folder.
        let incomplete = trash.dir().join("20261214-093000-124-00000000");
        fs::create_dir_all(incomplete.join("content")).unwrap();
        fs::write(incomplete.join("entry.json"), "{}").unwrap();
        // No entry.json: the backend does not change it.
        let unknown = trash.dir().join("20261214-093000-125-00000000");
        fs::create_dir_all(&unknown).unwrap();
        assert_eq!(
            trash
                .remove_incomplete_entries(NOW, Duration::ZERO)
                .unwrap(),
            1
        );
        assert!(!incomplete.exists());
        assert!(unknown.exists());
        assert_eq!(trash.list().unwrap().len(), 1);
        assert_eq!(trash.list().unwrap()[0].entry_id, entry.entry_id);
    }

    /// In a cloud folder, `entry.json` can arrive before `content/<name>`. A young incomplete entry
    /// stays. An entry older than the minimum age goes away.
    #[test]
    fn a_young_incomplete_entry_stays_with_a_minimum_age() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let incomplete = trash.dir().join("20261214-093000-124-00000000");
        fs::create_dir_all(incomplete.join("content")).unwrap();
        fs::write(incomplete.join("entry.json"), "{}").unwrap();
        let now = Timestamp::from_system_time(std::time::SystemTime::now());
        let day = Duration::from_secs(24 * 3600);
        assert_eq!(trash.remove_incomplete_entries(now, day).unwrap(), 0);
        assert!(incomplete.exists());
        let later = now.plus(day + Duration::from_secs(60));
        assert_eq!(trash.remove_incomplete_entries(later, day).unwrap(), 1);
        assert!(!incomplete.exists());
    }

    #[test]
    fn move_of_a_missing_item_gives_not_found_and_no_entry() {
        let (_dir, root) = project();
        let trash = Trash::new(&root);
        let error = trash
            .move_in("missing.md", TrashReason::Delete, NOW)
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::PathNotFound);
        assert!(trash.list().unwrap().is_empty());
        assert_eq!(
            trash
                .move_in("", TrashReason::Delete, NOW)
                .unwrap_err()
                .code,
            ErrorCode::PathReserved
        );
    }
}
