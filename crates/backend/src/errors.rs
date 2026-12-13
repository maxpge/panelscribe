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
        for code in ErrorCode::ALL {
            assert!(
                keys.iter().any(|key| key == code.message_key()),
                "the catalog has no key {}",
                code.message_key()
            );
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
