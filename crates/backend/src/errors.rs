//! Errors that cross the IPC border.
//!
//! The JSON form agrees with `docs/IPC.md` and with `AdapterError` in
//! `packages/core/src/platform/adapter.ts`.

use std::collections::BTreeMap;
use std::fmt;
use std::path::Path;

use serde::{Deserialize, Serialize};

/// Declare the error codes with their dotted JSON form and their default message key.
macro_rules! error_codes {
    ($( $(#[$doc:meta])* $variant:ident => $code:literal, $key:literal; )*) => {
        /// A stable error code. The JSON form is the dotted code from `docs/IPC.md`.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum ErrorCode {
            $( $(#[$doc])* #[serde(rename = $code)] $variant, )*
        }

        impl ErrorCode {
            /// All error codes of `docs/IPC.md`, Section 9.1.
            pub const ALL: &'static [ErrorCode] = &[ $( ErrorCode::$variant, )* ];

            /// The dotted code, for example `path.not_found`.
            pub fn as_str(self) -> &'static str {
                match self { $( ErrorCode::$variant => $code, )* }
            }

            /// The default key of the message in the ui-text catalog (`docs/IPC.md`, Section 9.2).
            pub fn message_key(self) -> &'static str {
                match self { $( ErrorCode::$variant => $key, )* }
            }
        }
    };
}

error_codes! {
    /// The path goes outside the project root.
    PathOutsideProject => "path.outside_project", "error.path_outside_project";
    /// The file does not exist.
    PathNotFound => "path.not_found", "error.path_not_found";
    /// The file is not valid UTF-8 text.
    PathNotUtf8 => "path.not_utf8", "error.path_not_utf8";
    /// The path is in `.panelscribe/`, contains a `.git` part or contains a hidden part.
    PathReserved => "path.reserved", "error.path_reserved";
    /// The target path is not free.
    PathExists => "path.exists", "error.path_exists";
    /// A part of the path does not agree with the Windows name rules.
    PathInvalidName => "path.invalid_name", "error.name_invalid_character";
    /// A new folder name is not a valid ID.
    IdInvalid => "id.invalid", "id.problem.invalid_character";
    /// The condition of a write is false.
    FileConflict => "file.conflict", "error.file_conflict";
    /// A different input or output error.
    IoFailed => "io.failed", "error.io_failed";
    /// A different program holds the file, also after all retries.
    IoLocked => "io.locked", "error.file_locked";
    /// The disk has no free space.
    IoDiskFull => "io.disk_full", "error.disk_full";
    /// The session ID is unknown or closed.
    SessionNotFound => "session.not_found", "error.session_not_found";
    /// The folder has no `panelscribe.yaml`.
    ProjectFileMissing => "project.file_missing", "validate.project_file_missing";
    /// The session is read-only.
    ProjectReadOnly => "project.read_only", "error.project_read_only_file_invalid";
    /// The backend cannot change the `project_id` line, or no other folder has the same ID.
    ProjectIdNotEditable => "project.id_not_editable", "error.project_id_not_editable";
    /// The snapshot ID is unknown.
    HistoryNotFound => "history.not_found", "error.snapshot_not_found";
    /// The history store cannot open or read an object.
    HistoryDamaged => "history.damaged", "error.history_damaged";
    /// A different operation used the history store for more than 30 s.
    HistoryBusy => "history.busy", "error.history_busy";
    /// A snapshot refers to an object that the store does not contain.
    HistoryObjectMissing => "history.object_missing", "error.history_object_missing";
    /// The milestone name is not valid.
    HistoryNameInvalid => "history.name_invalid", "error.milestone_name_empty";
    /// The trash entry ID is unknown.
    TrashNotFound => "trash.not_found", "error.trash_entry_not_found";
    /// The edit ID is unknown.
    RecoveryNotFound => "recovery.not_found", "error.recovered_edit_not_found";
    /// A change of many files is active.
    BulkActive => "bulk.active", "error.bulk_change_active";
    /// No change of many files is active.
    BulkNotActive => "bulk.not_active", "error.bulk_change_not_active";
    /// The watcher cannot start or stopped.
    WatcherFailed => "watcher.failed", "error.watcher_failed";
    /// Only the adapter stubs of the frontend use this code.
    AppNotImplemented => "app.not_implemented", "error.not_implemented";
    /// An argument is not in its limits. New in M3.
    InputInvalid => "input.invalid", "error.input_invalid";
    /// The URL is not an `http`, `https` or `mailto` URL, or it is too long. New in M3.
    LinkInvalid => "link.invalid", "error.link_invalid";
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Message keys for errors that need a more specific text than the default key of their code.
/// The code of the error does not change. Each key must be in the ui-text catalog.
pub mod message_keys {
    /// `io.failed`: the folder dialog did not open or did not give a path.
    pub const DIALOG_FAILED: &str = "error.dialog_failed";
    /// `io.failed`: the selected path is not valid Unicode. JSON cannot hold it.
    pub const PATH_NOT_UNICODE: &str = "error.path_not_unicode";
    /// `path.outside_project`: the user did not select this project root in this session.
    pub const ROOT_NOT_SELECTED: &str = "error.root_not_selected";
    /// `io.failed`: the path is a folder or a special file, for example a FIFO.
    pub const NOT_A_FILE: &str = "error.not_a_file";
    /// `io.failed`: the file is larger than the read limit.
    pub const FILE_TOO_LARGE: &str = "error.file_too_large";
    /// `io.failed`: the folder has too many names.
    pub const FOLDER_TOO_LARGE: &str = "error.folder_too_large";
    /// `path.reserved`: a part of the path starts with a dot.
    pub const PATH_HIDDEN: &str = "error.path_hidden";
    /// `path.invalid_name`: a Windows device name.
    pub const NAME_WINDOWS_RESERVED: &str = "error.name_windows_reserved";
    /// `path.invalid_name`: a character that Windows does not accept.
    pub const NAME_INVALID_CHARACTER: &str = "error.name_invalid_character";
    /// `path.invalid_name`: the name ends with a dot or a space.
    pub const NAME_TRAILING_DOT_OR_SPACE: &str = "error.name_trailing_dot_or_space";
    /// `path.invalid_name`: the name is too long.
    pub const NAME_TOO_LONG: &str = "error.name_too_long";
    /// `path.invalid_name`: the relative path is too long.
    pub const PATH_TOO_LONG: &str = "error.path_too_long";
    /// `project.read_only`: the format version is newer.
    pub const READ_ONLY_FORMAT_TOO_NEW: &str = "error.project_read_only_format_too_new";
    /// `project.read_only`: the format version is older.
    pub const READ_ONLY_NEEDS_MIGRATION: &str = "error.project_read_only_needs_migration";
    /// `project.read_only`: `panelscribe.yaml` is not valid.
    pub const READ_ONLY_FILE_INVALID: &str = "error.project_read_only_file_invalid";
    /// `project.read_only`: a different process has the project open.
    pub const READ_ONLY_LOCKED: &str = "error.project_read_only_locked";
    /// `project.id_not_editable`: no other folder has the same project ID.
    pub const PROJECT_ID_NOT_SHARED: &str = "error.project_id_not_shared";
    /// `history.name_invalid`: the name is empty.
    pub const MILESTONE_NAME_EMPTY: &str = "error.milestone_name_empty";
    /// `history.name_invalid`: the name is too long.
    pub const MILESTONE_NAME_TOO_LONG: &str = "error.milestone_name_too_long";
    /// `history.name_invalid`: the name has a line break or a control character.
    pub const MILESTONE_NAME_INVALID_CHARACTER: &str = "error.milestone_name_invalid_character";
    /// `io.failed`: the system cannot open the URL. New in M3.
    pub const LINK_OPEN_FAILED: &str = "error.link_open_failed";

    /// All specific message keys.
    pub const ALL: [&str; 21] = [
        DIALOG_FAILED,
        PATH_NOT_UNICODE,
        ROOT_NOT_SELECTED,
        NOT_A_FILE,
        FILE_TOO_LARGE,
        FOLDER_TOO_LARGE,
        PATH_HIDDEN,
        NAME_WINDOWS_RESERVED,
        NAME_INVALID_CHARACTER,
        NAME_TRAILING_DOT_OR_SPACE,
        NAME_TOO_LONG,
        PATH_TOO_LONG,
        READ_ONLY_FORMAT_TOO_NEW,
        READ_ONLY_NEEDS_MIGRATION,
        READ_ONLY_FILE_INVALID,
        READ_ONLY_LOCKED,
        PROJECT_ID_NOT_SHARED,
        MILESTONE_NAME_EMPTY,
        MILESTONE_NAME_TOO_LONG,
        MILESTONE_NAME_INVALID_CHARACTER,
        LINK_OPEN_FAILED,
    ];
}

/// One value for a placeholder in a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ParamValue {
    /// A text value.
    Text(String),
    /// An integer value.
    Integer(i64),
}

impl From<&str> for ParamValue {
    fn from(value: &str) -> Self {
        ParamValue::Text(value.to_owned())
    }
}

impl From<String> for ParamValue {
    fn from(value: String) -> Self {
        ParamValue::Text(value)
    }
}

impl From<i64> for ParamValue {
    fn from(value: i64) -> Self {
        ParamValue::Integer(value)
    }
}

/// An error that crosses the IPC border.
///
/// The UI shows the message from the ui-text catalog. It does not show a text from Rust.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdapterError {
    /// A stable error code.
    pub code: ErrorCode,
    /// A key in the ui-text catalog.
    pub message_key: String,
    /// Values for the placeholders in the message.
    #[serde(default)]
    pub params: BTreeMap<String, ParamValue>,
}

impl AdapterError {
    /// Make an error with the message key of the code and no parameters.
    pub fn new(code: ErrorCode) -> Self {
        AdapterError {
            code,
            message_key: code.message_key().to_owned(),
            params: BTreeMap::new(),
        }
    }

    /// Make an error with a specific message key and no parameters.
    pub fn with_message_key(code: ErrorCode, message_key: &str) -> Self {
        AdapterError {
            code,
            message_key: message_key.to_owned(),
            params: BTreeMap::new(),
        }
    }

    /// Add one parameter for the message.
    pub fn with_param(mut self, name: &str, value: impl Into<ParamValue>) -> Self {
        self.params.insert(name.to_owned(), value.into());
        self
    }

    /// Make an error of the given code with the parameter `path`.
    pub fn for_path(code: ErrorCode, path: &str) -> Self {
        AdapterError::new(code).with_param("path", path)
    }

    /// The path goes outside the project root.
    pub fn outside_project(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::PathOutsideProject, path)
    }

    /// The file does not exist.
    pub fn not_found(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::PathNotFound, path)
    }

    /// The file is not valid UTF-8 text.
    pub fn not_utf8(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::PathNotUtf8, path)
    }

    /// A different input or output error.
    pub fn io_failed(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::IoFailed, path)
    }

    /// Make an error from an operating system path. A path that is not
    /// valid Unicode gets replacement characters in the parameter.
    pub fn for_os_path(code: ErrorCode, path: &Path) -> Self {
        AdapterError::for_path(code, &path.to_string_lossy())
    }

    /// The folder dialog did not open or did not give a path. The code is `io.failed`.
    pub fn dialog_failed() -> Self {
        AdapterError::with_message_key(ErrorCode::IoFailed, message_keys::DIALOG_FAILED)
    }

    /// The selected path is not valid Unicode. The code is `io.failed`.
    /// The parameter `path` has replacement characters for the bytes that are not valid.
    pub fn path_not_unicode(path: &Path) -> Self {
        AdapterError::with_message_key(ErrorCode::IoFailed, message_keys::PATH_NOT_UNICODE)
            .with_param("path", path.to_string_lossy().into_owned())
    }

    /// The user did not select this project root in this session. The code is `path.outside_project`.
    pub fn root_not_selected(root: &str) -> Self {
        AdapterError::with_message_key(
            ErrorCode::PathOutsideProject,
            message_keys::ROOT_NOT_SELECTED,
        )
        .with_param("path", root)
    }

    /// The path is a folder or a special file. The code is `io.failed`.
    pub fn not_a_file(path: &str) -> Self {
        AdapterError::with_message_key(ErrorCode::IoFailed, message_keys::NOT_A_FILE)
            .with_param("path", path)
    }

    /// The file is larger than `limit_mib` MiB. The code is `io.failed`.
    pub fn file_too_large(path: &str, limit_mib: i64) -> Self {
        AdapterError::with_message_key(ErrorCode::IoFailed, message_keys::FILE_TOO_LARGE)
            .with_param("path", path)
            .with_param("limit", limit_mib)
    }
}

/// Constructors for the errors of milestone M1 (`docs/IPC.md`, Section 9.2).
impl AdapterError {
    /// The folder has more than `limit` names. The code is `io.failed`.
    pub fn folder_too_large(path: &str, limit: i64) -> Self {
        AdapterError::with_message_key(ErrorCode::IoFailed, message_keys::FOLDER_TOO_LARGE)
            .with_param("path", path)
            .with_param("limit", limit)
    }

    /// The path is in `.panelscribe/` or contains a `.git` part.
    pub fn path_reserved(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::PathReserved, path)
    }

    /// A part of the path starts with a dot. The code is `path.reserved`.
    pub fn path_hidden(path: &str) -> Self {
        AdapterError::with_message_key(ErrorCode::PathReserved, message_keys::PATH_HIDDEN)
            .with_param("path", path)
    }

    /// The target path is not free.
    pub fn path_exists(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::PathExists, path)
    }

    /// The condition of a write is false.
    pub fn file_conflict(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::FileConflict, path)
    }

    /// A new folder name is not a valid ID. `reason` is a reason of `docs/FORMAT.md`, Section 3.
    pub fn id_invalid(id: &str, reason: &str) -> Self {
        AdapterError::with_message_key(ErrorCode::IdInvalid, &format!("id.problem.{reason}"))
            .with_param("id", id)
    }

    /// The session ID is unknown or closed.
    pub fn session_not_found() -> Self {
        AdapterError::new(ErrorCode::SessionNotFound)
    }

    /// The folder has no `panelscribe.yaml`.
    pub fn project_file_missing() -> Self {
        AdapterError::new(ErrorCode::ProjectFileMissing)
    }

    /// The snapshot ID is unknown.
    pub fn snapshot_not_found(snapshot_id: &str) -> Self {
        AdapterError::new(ErrorCode::HistoryNotFound).with_param("snapshotId", snapshot_id)
    }

    /// The history store has damage. `path` is the absolute path of the store.
    pub fn history_damaged(path: &str) -> Self {
        AdapterError::for_path(ErrorCode::HistoryDamaged, path)
    }

    /// A different operation uses the history store.
    pub fn history_busy() -> Self {
        AdapterError::new(ErrorCode::HistoryBusy)
    }

    /// A snapshot refers to an object that the store does not contain.
    pub fn history_object_missing(snapshot_id: &str) -> Self {
        AdapterError::new(ErrorCode::HistoryObjectMissing).with_param("snapshotId", snapshot_id)
    }

    /// The trash entry ID is unknown.
    pub fn trash_not_found(entry_id: &str) -> Self {
        AdapterError::new(ErrorCode::TrashNotFound).with_param("entryId", entry_id)
    }

    /// The edit ID is unknown.
    pub fn recovered_edit_not_found(edit_id: &str) -> Self {
        AdapterError::new(ErrorCode::RecoveryNotFound).with_param("editId", edit_id)
    }

    /// A change of many files is active.
    pub fn bulk_active() -> Self {
        AdapterError::new(ErrorCode::BulkActive)
    }

    /// No change of many files is active.
    pub fn bulk_not_active() -> Self {
        AdapterError::new(ErrorCode::BulkNotActive)
    }

    /// The watcher cannot start or stopped.
    pub fn watcher_failed() -> Self {
        AdapterError::new(ErrorCode::WatcherFailed)
    }

    /// The backend cannot change the `project_id` line.
    pub fn project_id_not_editable() -> Self {
        AdapterError::new(ErrorCode::ProjectIdNotEditable)
    }

    /// No other project folder has the same `project_id`. The code is `project.id_not_editable`.
    pub fn project_id_not_shared() -> Self {
        AdapterError::with_message_key(
            ErrorCode::ProjectIdNotEditable,
            message_keys::PROJECT_ID_NOT_SHARED,
        )
    }

    /// The milestone name is empty. The code is `history.name_invalid`.
    pub fn milestone_name_empty() -> Self {
        AdapterError::with_message_key(
            ErrorCode::HistoryNameInvalid,
            message_keys::MILESTONE_NAME_EMPTY,
        )
    }

    /// The milestone name has more than `limit` characters.
    pub fn milestone_name_too_long(limit: i64) -> Self {
        AdapterError::with_message_key(
            ErrorCode::HistoryNameInvalid,
            message_keys::MILESTONE_NAME_TOO_LONG,
        )
        .with_param("limit", limit)
    }

    /// The milestone name has a line break or a control character.
    pub fn milestone_name_invalid_character() -> Self {
        AdapterError::with_message_key(
            ErrorCode::HistoryNameInvalid,
            message_keys::MILESTONE_NAME_INVALID_CHARACTER,
        )
    }

    /// An argument is not in its limits. `field` is the name of the argument.
    pub fn input_invalid(field: &str) -> Self {
        AdapterError::new(ErrorCode::InputInvalid).with_param("field", field)
    }

    /// The URL is not permitted. The parameter `url` has the first 200 characters of the URL.
    pub fn link_invalid(url: &str) -> Self {
        let start: String = url.chars().take(200).collect();
        AdapterError::new(ErrorCode::LinkInvalid).with_param("url", start)
    }

    /// The system cannot open the URL. The code is `io.failed`.
    pub fn link_open_failed(url: &str) -> Self {
        let start: String = url.chars().take(200).collect();
        AdapterError::with_message_key(ErrorCode::IoFailed, message_keys::LINK_OPEN_FAILED)
            .with_param("url", start)
    }

    /// Map an input or output error to the error of `docs/M1-DESIGN.md`, Section 4.4.
    /// `path` is the relative path for the message. Never give a path of the application data folder.
    pub fn from_io(error: &std::io::Error, path: &str) -> Self {
        use std::io::ErrorKind;
        match error.kind() {
            ErrorKind::NotFound | ErrorKind::NotADirectory => AdapterError::not_found(path),
            ErrorKind::StorageFull => AdapterError::for_path(ErrorCode::IoDiskFull, path),
            ErrorKind::InvalidData => AdapterError::not_utf8(path),
            _ if is_windows_lock_error(error) => AdapterError::for_path(ErrorCode::IoLocked, path),
            _ => AdapterError::io_failed(path),
        }
    }
}

/// True for the Windows errors 32 (`ERROR_SHARING_VIOLATION`) and 33 (`ERROR_LOCK_VIOLATION`).
/// The function compares the raw codes only on Windows. Other systems use these numbers for other errors.
fn is_windows_lock_error(error: &std::io::Error) -> bool {
    cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33))
}

impl fmt::Display for AdapterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.code, self.message_key)?;
        for (name, value) in &self.params {
            match value {
                ParamValue::Text(text) => write!(f, " {name}={text:?}")?,
                ParamValue::Integer(number) => write!(f, " {name}={number}")?,
            }
        }
        Ok(())
    }
}

impl std::error::Error for AdapterError {}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn json_form_agrees_with_the_ipc_document() {
        let error = AdapterError::outside_project("../x");
        let text = serde_json::to_string(&error).unwrap();
        assert_eq!(
            text,
            r#"{"code":"path.outside_project","messageKey":"error.path_outside_project","params":{"path":"../x"}}"#
        );
    }

    #[test]
    fn json_form_reads_back_to_the_same_error() {
        let error = AdapterError::not_found("results/growth.md").with_param("line", 12);
        let value = serde_json::to_value(&error).unwrap();
        assert_eq!(
            value,
            json!({
                "code": "path.not_found",
                "messageKey": "error.path_not_found",
                "params": { "line": 12, "path": "results/growth.md" }
            })
        );
        let back: AdapterError = serde_json::from_value(value).unwrap();
        assert_eq!(back, error);
    }

    #[test]
    fn json_without_params_reads_as_empty_params() {
        let error: AdapterError =
            serde_json::from_str(r#"{"code":"io.failed","messageKey":"error.io_failed"}"#).unwrap();
        assert_eq!(error, AdapterError::new(ErrorCode::IoFailed));
    }

    #[test]
    fn each_code_has_the_dotted_json_form() {
        assert_eq!(ErrorCode::ALL.len(), 28);
        for &code in ErrorCode::ALL {
            let text = serde_json::to_string(&code).unwrap();
            assert_eq!(text, format!("\"{}\"", code.as_str()));
        }
    }

    #[test]
    fn constructors_use_the_correct_code_and_key() {
        let cases = [
            (
                AdapterError::outside_project("a"),
                "path.outside_project",
                "error.path_outside_project",
            ),
            (
                AdapterError::not_found("a"),
                "path.not_found",
                "error.path_not_found",
            ),
            (
                AdapterError::not_utf8("a"),
                "path.not_utf8",
                "error.path_not_utf8",
            ),
            (AdapterError::io_failed("a"), "io.failed", "error.io_failed"),
        ];
        for (error, code, key) in cases {
            assert_eq!(error.code.as_str(), code);
            assert_eq!(error.message_key, key);
            assert_eq!(error.params.get("path"), Some(&ParamValue::from("a")));
        }
    }

    /// The message keys must be in the ui-text catalog. The test reads the
    /// catalog from the repository, so it finds a key that is missing.
    #[test]
    fn each_message_key_is_in_the_ui_text_catalog() {
        let catalog_dir =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/core/src/ui-text/en");
        let mut keys = Vec::new();
        for file in ["common.json", "app.json", "cli.json"] {
            let text = std::fs::read_to_string(catalog_dir.join(file)).unwrap();
            let map: BTreeMap<String, serde_json::Value> = serde_json::from_str(&text).unwrap();
            keys.extend(map.into_keys());
        }
        let used = ErrorCode::ALL
            .iter()
            .map(|code| code.message_key())
            .chain(message_keys::ALL);
        for used_key in used {
            assert!(
                keys.iter().any(|key| key == used_key),
                "the catalog has no key {used_key}"
            );
        }
    }

    #[test]
    fn specific_errors_keep_the_code_of_the_contract() {
        let cases = [
            (
                AdapterError::dialog_failed(),
                "io.failed",
                "error.dialog_failed",
            ),
            (
                AdapterError::path_not_unicode(Path::new("/data/paper")),
                "io.failed",
                "error.path_not_unicode",
            ),
            (
                AdapterError::root_not_selected("/data/paper"),
                "path.outside_project",
                "error.root_not_selected",
            ),
            (
                AdapterError::not_a_file("results"),
                "io.failed",
                "error.not_a_file",
            ),
            (
                AdapterError::file_too_large("big.md", 64),
                "io.failed",
                "error.file_too_large",
            ),
            (
                AdapterError::input_invalid("words"),
                "input.invalid",
                "error.input_invalid",
            ),
            (
                AdapterError::link_invalid("file:///etc"),
                "link.invalid",
                "error.link_invalid",
            ),
            (
                AdapterError::link_open_failed("https://example.org"),
                "io.failed",
                "error.link_open_failed",
            ),
        ];
        for (error, code, key) in cases {
            assert_eq!(error.code.as_str(), code);
            assert_eq!(error.message_key, key);
        }
        assert!(AdapterError::dialog_failed().params.is_empty());
        let long = "x".repeat(300);
        for error in [
            AdapterError::link_invalid(&long),
            AdapterError::link_open_failed(&long),
        ] {
            assert_eq!(
                error.params.get("url"),
                Some(&ParamValue::from("x".repeat(200).as_str()))
            );
        }
        assert_eq!(
            AdapterError::file_too_large("big.md", 64)
                .params
                .get("limit"),
            Some(&ParamValue::Integer(64))
        );
    }

    /// Each placeholder in the catalog text must have a parameter. Otherwise the UI shows "{path}".
    #[test]
    fn each_placeholder_of_a_specific_message_has_a_parameter() {
        let catalog_dir =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/core/src/ui-text/en");
        let mut map: BTreeMap<String, String> = BTreeMap::new();
        for file in ["common.json", "app.json"] {
            let text = std::fs::read_to_string(catalog_dir.join(file)).unwrap();
            let part: BTreeMap<String, String> = serde_json::from_str(&text).unwrap();
            map.extend(part);
        }
        for error in [
            AdapterError::folder_too_large("a", 20_000),
            AdapterError::path_reserved("a"),
            AdapterError::path_hidden("a"),
            AdapterError::path_exists("a"),
            AdapterError::file_conflict("a"),
            AdapterError::id_invalid("A", "uppercase"),
            AdapterError::session_not_found(),
            AdapterError::project_file_missing(),
            AdapterError::snapshot_not_found("x"),
            AdapterError::history_damaged("/a"),
            AdapterError::history_busy(),
            AdapterError::history_object_missing("x"),
            AdapterError::trash_not_found("x"),
            AdapterError::recovered_edit_not_found("x"),
            AdapterError::bulk_active(),
            AdapterError::bulk_not_active(),
            AdapterError::watcher_failed(),
            AdapterError::project_id_not_editable(),
            AdapterError::project_id_not_shared(),
            AdapterError::milestone_name_empty(),
            AdapterError::milestone_name_too_long(100),
            AdapterError::milestone_name_invalid_character(),
            AdapterError::for_path(ErrorCode::IoLocked, "a"),
            AdapterError::for_path(ErrorCode::IoDiskFull, "a"),
            AdapterError::dialog_failed(),
            AdapterError::path_not_unicode(Path::new("/a")),
            AdapterError::root_not_selected("/a"),
            AdapterError::not_a_file("a"),
            AdapterError::file_too_large("a", 1),
            AdapterError::io_failed("a"),
            AdapterError::outside_project("a"),
            AdapterError::input_invalid("words"),
            AdapterError::link_invalid("javascript:x"),
            AdapterError::link_open_failed("https://example.org"),
        ] {
            let message = &map[&error.message_key];
            for part in message.split('{').skip(1) {
                let name = part.split('}').next().unwrap();
                assert!(
                    error.params.contains_key(name),
                    "{} has no parameter {name}",
                    error.message_key
                );
            }
        }
    }

    #[test]
    fn io_errors_map_to_the_codes_of_the_design() {
        use std::io;
        let cases = [
            (io::Error::from(io::ErrorKind::NotFound), "path.not_found"),
            (io::Error::from(io::ErrorKind::StorageFull), "io.disk_full"),
            (io::Error::from(io::ErrorKind::InvalidData), "path.not_utf8"),
            (io::Error::from(io::ErrorKind::CrossesDevices), "io.failed"),
            (
                io::Error::from(io::ErrorKind::PermissionDenied),
                "io.failed",
            ),
        ];
        for (error, code) in cases {
            assert_eq!(AdapterError::from_io(&error, "a.md").code.as_str(), code);
        }
        let locked = AdapterError::from_io(&io::Error::from_raw_os_error(32), "a.md");
        let expected = if cfg!(windows) {
            "io.locked"
        } else {
            "io.failed"
        };
        assert_eq!(locked.code.as_str(), expected);
    }

    #[test]
    fn display_shows_code_key_and_params() {
        let error = AdapterError::not_utf8("a.md");
        assert_eq!(
            error.to_string(),
            r#"path.not_utf8 (error.path_not_utf8) path="a.md""#
        );
    }
}
