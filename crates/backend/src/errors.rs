//! Errors that cross the IPC border.
//!
//! The JSON form agrees with `docs/IPC.md` and with `AdapterError` in
//! `packages/core/src/platform/adapter.ts`.

use std::collections::BTreeMap;
use std::fmt;
use std::path::Path;

use serde::{Deserialize, Serialize};

/// A stable error code. The JSON form is the dotted code from `docs/IPC.md`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ErrorCode {
    /// The path goes outside the project root.
    #[serde(rename = "path.outside_project")]
    PathOutsideProject,
    /// The file does not exist.
    #[serde(rename = "path.not_found")]
    PathNotFound,
    /// The file is not valid UTF-8 text.
    #[serde(rename = "path.not_utf8")]
    PathNotUtf8,
    /// A different input or output error.
    #[serde(rename = "io.failed")]
    IoFailed,
}

impl ErrorCode {
    /// All error codes of milestone M0.
    pub const ALL: [ErrorCode; 4] = [
        ErrorCode::PathOutsideProject,
        ErrorCode::PathNotFound,
        ErrorCode::PathNotUtf8,
        ErrorCode::IoFailed,
    ];

    /// The dotted code, for example `path.not_found`.
    pub fn as_str(self) -> &'static str {
        match self {
            ErrorCode::PathOutsideProject => "path.outside_project",
            ErrorCode::PathNotFound => "path.not_found",
            ErrorCode::PathNotUtf8 => "path.not_utf8",
            ErrorCode::IoFailed => "io.failed",
        }
    }

    /// The key of the message in the ui-text catalog (`en/common.json`).
    pub fn message_key(self) -> &'static str {
        match self {
            ErrorCode::PathOutsideProject => "error.path_outside_project",
            ErrorCode::PathNotFound => "error.path_not_found",
            ErrorCode::PathNotUtf8 => "error.path_not_utf8",
            ErrorCode::IoFailed => "error.io_failed",
        }
    }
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

    /// All specific message keys.
    pub const ALL: [&str; 5] = [
        DIALOG_FAILED,
        PATH_NOT_UNICODE,
        ROOT_NOT_SELECTED,
        NOT_A_FILE,
        FILE_TOO_LARGE,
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
        for code in ErrorCode::ALL {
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
        ];
        for (error, code, key) in cases {
            assert_eq!(error.code.as_str(), code);
            assert_eq!(error.message_key, key);
        }
        assert!(AdapterError::dialog_failed().params.is_empty());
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
        let text = std::fs::read_to_string(catalog_dir.join("common.json")).unwrap();
        let map: BTreeMap<String, String> = serde_json::from_str(&text).unwrap();
        for error in [
            AdapterError::dialog_failed(),
            AdapterError::path_not_unicode(Path::new("/a")),
            AdapterError::root_not_selected("/a"),
            AdapterError::not_a_file("a"),
            AdapterError::file_too_large("a", 1),
            AdapterError::io_failed("a"),
            AdapterError::outside_project("a"),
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
    fn display_shows_code_key_and_params() {
        let error = AdapterError::not_utf8("a.md");
        assert_eq!(
            error.to_string(),
            r#"path.not_utf8 (error.path_not_utf8) path="a.md""#
        );
    }
}
