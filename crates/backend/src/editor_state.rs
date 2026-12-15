//! The file `editor-state.json` in the folder of the project in the application data folder
//! (`docs/FORMAT.md`, Section 13.6, and `docs/M3-DESIGN.md`, Section 11).
//!
//! The file keeps the last place of the cursor in each file and the spelling language. It contains no
//! text of the manuscript. An invalid file gives the empty state. The next write replaces it.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::atomic::atomic_write;
use crate::clock::Timestamp;
use crate::errors::AdapterError;
use crate::paths::is_missing;
use crate::project_fs::normalize_relative;
use crate::spelling::Language;

/// The name of the file in the folder of the project.
pub const EDITOR_STATE_FILE: &str = "editor-state.json";

/// The maximum size of the file: 256 KiB.
pub const MAX_EDITOR_STATE_BYTES: u64 = 256 * 1024;

/// The maximum number of files. The entries with the oldest `at` go first.
pub const MAX_EDITOR_STATE_FILES: usize = 500;

/// The format version of the file.
pub const EDITOR_STATE_FORMAT_VERSION: u32 = 1;

/// The largest integer that JavaScript keeps exactly (`Number.MAX_SAFE_INTEGER`).
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

/// The last place of the cursor in one file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorPlace {
    /// The index of the top-level block, from 0.
    pub block: u64,
    /// The text offset in the block.
    pub offset: u64,
    /// The FNV-1a hash (32 bits) of the start of the block, as 8 lowercase hexadecimal digits.
    pub block_hash: String,
    /// ISO 8601 UTC time of the last change of the place.
    pub at: String,
}

/// The content of `editor-state.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorState {
    /// Always 1.
    pub format_version: u32,
    /// The spelling language, or `None` for the language of the system.
    pub spelling_language: Option<Language>,
    /// One entry for each file. The key is the normal relative path with `/` separators.
    pub files: BTreeMap<String, EditorPlace>,
}

impl Default for EditorState {
    fn default() -> Self {
        EditorState::empty()
    }
}

impl EditorState {
    /// The empty state.
    pub fn empty() -> Self {
        EditorState {
            format_version: EDITOR_STATE_FORMAT_VERSION,
            spelling_language: None,
            files: BTreeMap::new(),
        }
    }

    /// Read a state from JSON and apply the rules: a valid state with [`MAX_EDITOR_STATE_FILES`]
    /// entries or fewer. Return `None` for an invalid state.
    pub fn from_value(value: serde_json::Value) -> Option<Self> {
        let state: EditorState = serde_json::from_value(value).ok()?;
        state.normalized()
    }

    /// Check the state. Remove the entries with the oldest `at` if there are more than
    /// [`MAX_EDITOR_STATE_FILES`]. Return `None` for an invalid state.
    pub fn normalized(self) -> Option<Self> {
        if self.format_version != EDITOR_STATE_FORMAT_VERSION {
            return None;
        }
        let mut entries: Vec<(Timestamp, String, EditorPlace)> = Vec::new();
        for (path, place) in self.files {
            if path.is_empty() || normalize_relative(&path).ok()? != path {
                return None;
            }
            if place.block > MAX_SAFE_INTEGER || place.offset > MAX_SAFE_INTEGER {
                return None;
            }
            let hash = place.block_hash.as_bytes();
            if hash.len() != 8 || !hash.iter().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
                return None;
            }
            let at = Timestamp::parse_iso(&place.at)?;
            entries.push((at, path, place));
        }
        // The newest entries first. For equal times, the order of the paths.
        entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        entries.truncate(MAX_EDITOR_STATE_FILES);
        Some(EditorState {
            format_version: EDITOR_STATE_FORMAT_VERSION,
            spelling_language: self.spelling_language,
            files: entries
                .into_iter()
                .map(|(_, path, place)| (path, place))
                .collect(),
        })
    }
}

/// Read `editor-state.json` in `folder`. A missing file, an invalid file and a file larger than
/// [`MAX_EDITOR_STATE_BYTES`] give the empty state. Other read errors give `io.failed`.
pub fn read_editor_state(folder: &Path) -> Result<EditorState, AdapterError> {
    let path = folder.join(EDITOR_STATE_FILE);
    let io_error = |error: &io::Error| AdapterError::from_io(error, EDITOR_STATE_FILE);
    let file = match File::open(&path) {
        Ok(file) => file,
        Err(error) if is_missing(&error) => return Ok(EditorState::empty()),
        Err(error) => return Err(io_error(&error)),
    };
    let mut bytes = Vec::new();
    file.take(MAX_EDITOR_STATE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| io_error(&error))?;
    if bytes.len() as u64 > MAX_EDITOR_STATE_BYTES {
        return Ok(EditorState::empty());
    }
    Ok(serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(EditorState::from_value)
        .unwrap_or_default())
}

/// The JSON text of a state for the file. `input.invalid` with the field `state` if the text is larger
/// than [`MAX_EDITOR_STATE_BYTES`].
pub fn editor_state_bytes(state: &EditorState) -> Result<Vec<u8>, AdapterError> {
    let bytes = serde_json::to_vec(state).map_err(|_| AdapterError::input_invalid("state"))?;
    if bytes.len() as u64 > MAX_EDITOR_STATE_BYTES {
        return Err(AdapterError::input_invalid("state"));
    }
    Ok(bytes)
}

/// Write the state into `editor-state.json` in `folder` with an atomic write. Make the folder if it
/// does not exist. The state must come from [`EditorState::normalized`].
pub fn write_editor_state(folder: &Path, state: &EditorState) -> Result<(), AdapterError> {
    let bytes = editor_state_bytes(state)?;
    let io_error = |error: &io::Error| AdapterError::from_io(error, EDITOR_STATE_FILE);
    fs::create_dir_all(folder).map_err(|error| io_error(&error))?;
    atomic_write(&folder.join(EDITOR_STATE_FILE), &bytes).map_err(|error| io_error(&error))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;
    use serde_json::json;

    fn place(block: u64, at: &str) -> EditorPlace {
        EditorPlace {
            block,
            offset: 3,
            block_hash: "9f2c01ab".to_owned(),
            at: at.to_owned(),
        }
    }

    fn time(index: usize) -> String {
        Timestamp::from_millis(1_800_000_000_000 + index as i64 * 1000).to_iso()
    }

    #[test]
    fn the_json_has_the_form_of_the_format() {
        let mut state = EditorState::empty();
        state.spelling_language = Some(Language::EnGb);
        state.files.insert(
            "sections/introduction.md".to_owned(),
            place(12, "2026-12-14T09:30:00.123Z"),
        );
        let value = serde_json::to_value(&state).unwrap();
        assert_eq!(
            value,
            json!({
                "formatVersion": 1,
                "spellingLanguage": "en-GB",
                "files": {
                    "sections/introduction.md": {
                        "block": 12,
                        "offset": 3,
                        "blockHash": "9f2c01ab",
                        "at": "2026-12-14T09:30:00.123Z"
                    }
                }
            })
        );
        assert_eq!(EditorState::from_value(value), Some(state));
        assert_eq!(
            serde_json::to_value(EditorState::empty()).unwrap(),
            json!({ "formatVersion": 1, "spellingLanguage": null, "files": {} })
        );
    }

    #[test]
    fn a_missing_file_gives_the_empty_state() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_editor_state(dir.path()).unwrap(), EditorState::empty());
        assert_eq!(
            read_editor_state(&dir.path().join("absent")).unwrap(),
            EditorState::empty()
        );
    }

    #[test]
    fn a_write_and_a_read_give_the_same_state() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("projects").join("id");
        let mut state = EditorState::empty();
        state.spelling_language = Some(Language::EnUs);
        state
            .files
            .insert("results/r1.md".to_owned(), place(0, &time(1)));
        write_editor_state(&folder, &state).unwrap();
        assert_eq!(read_editor_state(&folder).unwrap(), state);
        let names: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|item| item.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names, [EDITOR_STATE_FILE]);
    }

    #[test]
    fn invalid_json_gives_the_empty_state() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(EDITOR_STATE_FILE);
        for text in [
            "",
            "{",
            "null",
            "[]",
            r#"{"formatVersion":2,"spellingLanguage":null,"files":{}}"#,
            r#"{"formatVersion":1,"spellingLanguage":"de-DE","files":{}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":[]}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"a.md":{"block":-1,"offset":0,"blockHash":"00000000","at":"2026-12-14T09:30:00.000Z"}}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"a.md":{"block":0,"offset":0,"blockHash":"ABCDEF00","at":"2026-12-14T09:30:00.000Z"}}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"a.md":{"block":0,"offset":0,"blockHash":"00000000","at":"yesterday"}}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"../a.md":{"block":0,"offset":0,"blockHash":"00000000","at":"2026-12-14T09:30:00.000Z"}}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"a//b.md":{"block":0,"offset":0,"blockHash":"00000000","at":"2026-12-14T09:30:00.000Z"}}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"":{"block":0,"offset":0,"blockHash":"00000000","at":"2026-12-14T09:30:00.000Z"}}}"#,
            r#"{"formatVersion":1,"spellingLanguage":null,"files":{"a.md":{"block":9007199254740992,"offset":0,"blockHash":"00000000","at":"2026-12-14T09:30:00.000Z"}}}"#,
        ] {
            fs::write(&path, text).unwrap();
            assert_eq!(
                read_editor_state(dir.path()).unwrap(),
                EditorState::empty(),
                "{text}"
            );
        }
        // Bytes that are not UTF-8.
        fs::write(&path, b"\xff\xfe{}").unwrap();
        assert_eq!(read_editor_state(dir.path()).unwrap(), EditorState::empty());
    }

    #[test]
    fn a_file_larger_than_the_limit_gives_the_empty_state() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(EDITOR_STATE_FILE);
        // A valid JSON object with white space to a size of 256 KiB + 1.
        let core = r#"{"formatVersion":1,"spellingLanguage":"en-GB","files":{}}"#;
        let padding = " ".repeat(MAX_EDITOR_STATE_BYTES as usize + 1 - core.len());
        fs::write(&path, format!("{padding}{core}")).unwrap();
        assert_eq!(read_editor_state(dir.path()).unwrap(), EditorState::empty());
        // At the limit, the file is valid.
        let padding = " ".repeat(MAX_EDITOR_STATE_BYTES as usize - core.len());
        fs::write(&path, format!("{padding}{core}")).unwrap();
        assert_eq!(
            read_editor_state(dir.path()).unwrap().spelling_language,
            Some(Language::EnGb)
        );
    }

    #[test]
    fn a_state_larger_than_the_limit_is_not_written() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = EditorState::empty();
        // 500 entries with long paths make more than 256 KiB.
        for index in 0..MAX_EDITOR_STATE_FILES {
            let path = format!("sections/{index:04}-{}.md", "x".repeat(600));
            state.files.insert(path, place(index as u64, &time(index)));
        }
        let state = state.normalized().unwrap();
        let error = write_editor_state(dir.path(), &state).unwrap_err();
        assert_eq!(error.code, ErrorCode::InputInvalid);
        assert_eq!(error, AdapterError::input_invalid("state"));
        assert!(!dir.path().join(EDITOR_STATE_FILE).exists());
    }

    #[test]
    fn with_501_entries_the_oldest_entry_goes() {
        let mut state = EditorState::empty();
        for index in 0..=MAX_EDITOR_STATE_FILES {
            // Entry 0 is the oldest. The path order is not the time order.
            let path = format!("sections/{}.md", MAX_EDITOR_STATE_FILES - index);
            state.files.insert(path, place(index as u64, &time(index)));
        }
        assert_eq!(state.files.len(), 501);
        let normalized = state.normalized().unwrap();
        assert_eq!(normalized.files.len(), MAX_EDITOR_STATE_FILES);
        let oldest = format!("sections/{MAX_EDITOR_STATE_FILES}.md");
        assert!(!normalized.files.contains_key(&oldest));
        assert!(normalized.files.contains_key("sections/0.md"));

        let dir = tempfile::tempdir().unwrap();
        write_editor_state(dir.path(), &normalized).unwrap();
        let read = read_editor_state(dir.path()).unwrap();
        assert_eq!(read, normalized);
    }

    #[test]
    fn a_read_of_a_file_with_too_many_entries_keeps_the_newest() {
        let mut files = serde_json::Map::new();
        for index in 0..(MAX_EDITOR_STATE_FILES + 2) {
            files.insert(
                format!("s/{index}.md"),
                json!({ "block": 0, "offset": 0, "blockHash": "0000abcd", "at": time(index) }),
            );
        }
        let value = json!({ "formatVersion": 1, "spellingLanguage": null, "files": files });
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join(EDITOR_STATE_FILE),
            serde_json::to_vec(&value).unwrap(),
        )
        .unwrap();
        let state = read_editor_state(dir.path()).unwrap();
        assert_eq!(state.files.len(), MAX_EDITOR_STATE_FILES);
        assert!(!state.files.contains_key("s/0.md"));
        assert!(!state.files.contains_key("s/1.md"));
        assert!(state.files.contains_key("s/2.md"));
    }

    #[test]
    fn a_folder_in_place_of_the_file_gives_io_failed() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join(EDITOR_STATE_FILE)).unwrap();
        let read = read_editor_state(dir.path());
        // Linux gives an error at the read, not at the open. Both give the error io.failed.
        let error = read.unwrap_err();
        assert_eq!(error.code, ErrorCode::IoFailed);
        assert!(write_editor_state(dir.path(), &EditorState::empty()).is_err());
    }
}
