//! The marker file of a change of many files (`docs/FORMAT.md`, Section 13.5).
//!
//! The backend writes `bulk-change.json` before a change of many files and removes it after the change.
//! If the file exists when a project opens, the change did not end.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::appdata::write_json;
use crate::project_fs::read_limited;
use crate::types::{InterruptedChange, InterruptedKind};

/// The name of the marker file in the project folder of the application data folder.
pub const BULK_FILE: &str = "bulk-change.json";

/// The content of `bulk-change.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkChangeRecord {
    /// Always 1.
    pub format_version: u32,
    /// The kind of the change.
    pub kind: InterruptedKind,
    /// The canonical root of the project.
    pub root: String,
    /// ISO 8601 UTC time.
    pub started_at: String,
    /// The snapshot from before the change.
    pub snapshot_id: Option<String>,
}

impl BulkChangeRecord {
    /// The interrupted change for the UI.
    pub fn interrupted(&self) -> InterruptedChange {
        InterruptedChange {
            kind: self.kind,
            started_at: self.started_at.clone(),
            snapshot_id: self.snapshot_id.clone(),
        }
    }
}

/// The path of the marker file.
pub fn bulk_path(project_dir: &Path) -> PathBuf {
    project_dir.join(BULK_FILE)
}

/// Read the marker. `None` if it does not exist or is not valid.
pub fn read_bulk(project_dir: &Path) -> Option<BulkChangeRecord> {
    let bytes = read_limited(&bulk_path(project_dir), 64 * 1024).ok()??;
    serde_json::from_slice::<BulkChangeRecord>(&bytes)
        .ok()
        .filter(|record| record.format_version == 1)
}

/// Write the marker atomically.
pub fn write_bulk(project_dir: &Path, record: &BulkChangeRecord) -> io::Result<()> {
    write_json(&bulk_path(project_dir), record)
}

/// Remove the marker. A missing marker is not an error.
pub fn remove_bulk(project_dir: &Path) -> io::Result<()> {
    match fs::remove_file(bulk_path(project_dir)) {
        Ok(()) => crate::atomic::sync_folder(project_dir),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marker_writes_reads_and_goes_away() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_bulk(dir.path()), None);
        let record = BulkChangeRecord {
            format_version: 1,
            kind: InterruptedKind::BulkRewrite,
            root: "/home/ada/paper".into(),
            started_at: "2026-12-14T09:20:00.000Z".into(),
            snapshot_id: Some("20261214-092000-000-12ab34cd".into()),
        };
        write_bulk(dir.path(), &record).unwrap();
        assert_eq!(read_bulk(dir.path()), Some(record.clone()));
        let value: serde_json::Value =
            serde_json::from_slice(&fs::read(bulk_path(dir.path())).unwrap()).unwrap();
        assert_eq!(value["kind"], "bulk-rewrite");
        assert_eq!(value["snapshotId"], "20261214-092000-000-12ab34cd");
        assert_eq!(record.interrupted().kind, InterruptedKind::BulkRewrite);
        remove_bulk(dir.path()).unwrap();
        remove_bulk(dir.path()).unwrap();
        assert_eq!(read_bulk(dir.path()), None);
    }

    #[test]
    fn marker_that_is_not_valid_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(bulk_path(dir.path()), "{\"formatVersion\": 2}").unwrap();
        assert_eq!(read_bulk(dir.path()), None);
    }
}
