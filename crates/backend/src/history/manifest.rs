//! The snapshot manifest, the commit message and `restore.json` (FORMAT.md, Sections 12.1, 12.2
//! and 12.5).

use serde::{Deserialize, Serialize};

use crate::clock::{Timestamp, is_time_id};
use crate::hash::ContentHash;
use crate::types::{LinkField, LinkedReason, SkippedFile, SnapshotKind};

/// The path of the manifest in the tree of a snapshot.
pub const MANIFEST_PATH: &str = ".panelscribe/snapshot.json";

/// The folder of the stored linked files in the tree of a snapshot.
pub const LINKED_PREFIX: &str = ".panelscribe/linked/";

/// The format version of the manifest and of `restore.json`.
pub const MANIFEST_FORMAT_VERSION: u32 = 1;

/// The largest manifest that the backend reads from a store.
pub const MAX_MANIFEST_BYTES: usize = 16 * 1024 * 1024;

/// The largest commit message that the backend reads from a store.
pub const MAX_MESSAGE_BYTES: usize = 64 * 1024;

/// The largest milestone name, in characters.
pub const MAX_MILESTONE_NAME: usize = 100;

/// A file larger than the limit. The snapshot keeps only its hash.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HashOnlyFile {
    /// The relative path.
    pub path: String,
    /// The size in bytes.
    pub size: u64,
    /// The SHA-256 hash.
    pub sha256: ContentHash,
}

/// One linked file in the manifest.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedFileRecord {
    /// The YAML file with the link.
    pub declared_in: String,
    /// The field with the link.
    pub field: LinkField,
    /// The link text.
    pub link: String,
    /// True if the snapshot contains the file.
    pub stored: bool,
    /// The tree path of the stored file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub entry: Option<String>,
    /// The size of the stored file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    /// The SHA-256 hash of the stored file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<ContentHash>,
    /// The reason why the snapshot does not contain the file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<LinkedReason>,
}

/// The manifest `.panelscribe/snapshot.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotManifest {
    /// Always 1.
    pub format_version: u32,
    /// The project ID at the time of the snapshot.
    pub project_id: String,
    /// The files with only a hash.
    #[serde(default)]
    pub hash_only_files: Vec<HashOnlyFile>,
    /// The files that the snapshot does not contain.
    #[serde(default)]
    pub skipped: Vec<SkippedFile>,
    /// The linked files.
    #[serde(default)]
    pub linked_files: Vec<LinkedFileRecord>,
}

impl SnapshotManifest {
    /// The bytes of the manifest: JSON with 2 spaces of indentation and one line end.
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut bytes = serde_json::to_vec_pretty(self).expect("the manifest is valid JSON");
        bytes.push(b'\n');
        bytes
    }

    /// Read a manifest from the bytes of a store. `None` if it is too large or not valid.
    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        if bytes.len() > MAX_MANIFEST_BYTES {
            return None;
        }
        serde_json::from_slice(bytes).ok()
    }
}

/// One file of `restore.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredFileRecord {
    /// The YAML file with the link.
    pub declared_in: String,
    /// The field with the link.
    pub field: LinkField,
    /// The link text.
    pub link: String,
    /// The file name in the restore folder.
    pub file: String,
    /// The size.
    pub size: u64,
    /// The SHA-256 hash.
    pub sha256: ContentHash,
}

/// The file `.panelscribe/restored/<restoreId>/restore.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreRecord {
    /// Always 1.
    pub format_version: u32,
    /// The restore ID.
    pub restore_id: String,
    /// The restored snapshot.
    pub snapshot_id: String,
    /// The time of the restore.
    pub created_at: String,
    /// The files.
    pub files: Vec<RestoredFileRecord>,
}

/// The data in the commit message of a snapshot.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommitMeta {
    /// The kind.
    pub kind: SnapshotKind,
    /// The milestone name.
    pub name: Option<String>,
    /// The snapshot time with milliseconds.
    pub time: Timestamp,
    /// The project ID.
    pub project_id: String,
    /// The number of project files in the tree.
    pub files: u64,
    /// The number of linked files in the tree.
    pub linked: u64,
}

/// The commit message of FORMAT.md, Section 12.1.
pub fn commit_message(meta: &CommitMeta) -> String {
    let mut text = format!(
        "Panelscribe snapshot: {}\n\nPanelscribe-Format: 1\nPanelscribe-Kind: {}\n",
        meta.kind.as_str(),
        meta.kind.as_str()
    );
    if let Some(name) = &meta.name {
        text.push_str(&format!("Panelscribe-Name: {name}\n"));
    }
    text.push_str(&format!(
        "Panelscribe-Time: {}\nPanelscribe-Project: {}\nPanelscribe-Files: {}\nPanelscribe-Linked: {}\n",
        meta.time.to_iso(),
        meta.project_id,
        meta.files,
        meta.linked
    ));
    text
}

/// Read a commit message. `None` if the message does not agree with FORMAT.md, Section 12.1.
pub fn parse_commit_message(text: &str) -> Option<CommitMeta> {
    if text.len() > MAX_MESSAGE_BYTES {
        return None;
    }
    let mut lines = text.lines();
    let title_kind = lines.next()?.strip_prefix("Panelscribe snapshot: ")?;
    let mut format = None;
    let mut kind = None;
    let mut name = None;
    let mut time = None;
    let mut project_id = None;
    let mut files = None;
    let mut linked = None;
    for line in lines {
        let Some((key, value)) = line.split_once(": ") else {
            continue;
        };
        match key {
            "Panelscribe-Format" => format = Some(value),
            "Panelscribe-Kind" => kind = SnapshotKind::parse(value),
            "Panelscribe-Name" => name = Some(value.to_owned()),
            "Panelscribe-Time" => time = Timestamp::parse_iso(value),
            "Panelscribe-Project" => project_id = Some(value.to_owned()),
            "Panelscribe-Files" => files = value.parse::<u64>().ok(),
            "Panelscribe-Linked" => linked = value.parse::<u64>().ok(),
            _ => {}
        }
    }
    let kind = kind?;
    if format != Some("1") || title_kind != kind.as_str() {
        return None;
    }
    if let Some(name) = &name
        && name.chars().count() > MAX_MILESTONE_NAME
    {
        return None;
    }
    if kind == SnapshotKind::Milestone && name.is_none() {
        return None;
    }
    Some(CommitMeta {
        kind,
        name: if kind == SnapshotKind::Milestone {
            name
        } else {
            None
        },
        time: time?,
        project_id: project_id?,
        files: files?,
        linked: linked?,
    })
}

/// The reference name of a snapshot.
pub fn reference_name(snapshot_id: &str, kind: SnapshotKind) -> String {
    if kind == SnapshotKind::Milestone {
        format!("refs/panelscribe/milestones/{snapshot_id}")
    } else {
        format!("refs/panelscribe/snapshots/{snapshot_id}")
    }
}

/// Read a reference name. Gives the snapshot ID and true for a milestone. `None` for each other name.
pub fn parse_reference_name(name: &str) -> Option<(String, bool)> {
    if let Some(id) = name.strip_prefix("refs/panelscribe/milestones/") {
        return is_time_id(id).then(|| (id.to_owned(), true));
    }
    if let Some(id) = name.strip_prefix("refs/panelscribe/snapshots/") {
        return is_time_id(id).then(|| (id.to_owned(), false));
    }
    None
}

/// Check a milestone name (IPC.md, Section 6). Gives the name with no spaces at the start and the end.
pub fn check_milestone_name(name: &str) -> Result<String, crate::errors::AdapterError> {
    use crate::errors::AdapterError;
    let name = name.trim();
    if name.is_empty() {
        return Err(AdapterError::milestone_name_empty());
    }
    if name.chars().count() > MAX_MILESTONE_NAME {
        return Err(AdapterError::milestone_name_too_long(
            MAX_MILESTONE_NAME as i64,
        ));
    }
    if name.chars().any(char::is_control) {
        return Err(AdapterError::milestone_name_invalid_character());
    }
    Ok(name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta() -> CommitMeta {
        CommitMeta {
            kind: SnapshotKind::Milestone,
            name: Some("Sent to PI".to_owned()),
            time: Timestamp::parse_iso("2026-12-14T09:30:00.123Z").unwrap(),
            project_id: "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b".to_owned(),
            files: 21,
            linked: 1,
        }
    }

    #[test]
    fn the_commit_message_agrees_with_the_format() {
        let text = commit_message(&meta());
        assert_eq!(
            text,
            "Panelscribe snapshot: milestone\n\nPanelscribe-Format: 1\nPanelscribe-Kind: milestone\nPanelscribe-Name: Sent to PI\nPanelscribe-Time: 2026-12-14T09:30:00.123Z\nPanelscribe-Project: 3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b\nPanelscribe-Files: 21\nPanelscribe-Linked: 1\n"
        );
        assert_eq!(parse_commit_message(&text), Some(meta()));
    }

    #[test]
    fn bad_commit_messages_are_refused() {
        let good = commit_message(&meta());
        assert_eq!(
            parse_commit_message(&good.replace("Format: 1", "Format: 2")),
            None
        );
        assert_eq!(
            parse_commit_message(&good.replace("snapshot: milestone", "snapshot: auto")),
            None
        );
        assert_eq!(
            parse_commit_message(&good.replace("Panelscribe-Name: Sent to PI\n", "")),
            None
        );
        let long = good.replace("Sent to PI", &"x".repeat(101));
        assert_eq!(parse_commit_message(&long), None);
        let huge = format!("{good}{}", "y".repeat(MAX_MESSAGE_BYTES));
        assert_eq!(parse_commit_message(&huge), None);
        assert_eq!(parse_commit_message("hello"), None);
    }

    #[test]
    fn reference_names_need_a_valid_id() {
        let id = "20261214-093000-123-a1b2c3d4";
        assert_eq!(
            parse_reference_name(&reference_name(id, SnapshotKind::Auto)),
            Some((id.to_owned(), false))
        );
        assert_eq!(
            parse_reference_name(&reference_name(id, SnapshotKind::Milestone)),
            Some((id.to_owned(), true))
        );
        assert_eq!(
            parse_reference_name(&format!(
                "refs/panelscribe/snapshots/{id} (conflicted copy)"
            )),
            None
        );
        assert_eq!(parse_reference_name("refs/heads/main"), None);
    }

    #[test]
    fn milestone_names_are_checked() {
        assert_eq!(check_milestone_name("  Sent to PI ").unwrap(), "Sent to PI");
        assert_eq!(
            check_milestone_name("   ").unwrap_err().message_key,
            "error.milestone_name_empty"
        );
        assert_eq!(
            check_milestone_name(&"x".repeat(101))
                .unwrap_err()
                .message_key,
            "error.milestone_name_too_long"
        );
        assert_eq!(
            check_milestone_name("a\nb").unwrap_err().message_key,
            "error.milestone_name_invalid_character"
        );
    }

    #[test]
    fn the_manifest_reads_back() {
        let manifest = SnapshotManifest {
            format_version: 1,
            project_id: "p".to_owned(),
            hash_only_files: vec![],
            skipped: vec![],
            linked_files: vec![LinkedFileRecord {
                declared_in: "figures/growth/figure.yaml".to_owned(),
                field: LinkField::SourceData,
                link: "../../../raw.h5".to_owned(),
                stored: false,
                entry: None,
                size: None,
                sha256: None,
                reason: Some(LinkedReason::TooLarge),
            }],
        };
        let bytes = manifest.to_bytes();
        assert!(bytes.ends_with(b"}\n"));
        let text = String::from_utf8(bytes.clone()).unwrap();
        assert!(text.contains("\"reason\": \"too_large\""));
        assert!(!text.contains("\"entry\""));
        assert_eq!(SnapshotManifest::from_bytes(&bytes), Some(manifest));
    }
}
