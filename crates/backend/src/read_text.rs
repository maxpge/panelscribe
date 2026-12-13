//! Read UTF-8 text files in a project.

use std::fs;
use std::io;
use std::path::Path;

use crate::errors::AdapterError;
use crate::paths::{is_missing, resolve_in_project};

/// Read one UTF-8 text file in a project.
///
/// `relative` is relative to the project root. The function uses [`resolve_in_project`],
/// so it refuses paths outside the root.
///
/// Error codes:
/// - `path.outside_project`: the path goes outside the root.
/// - `path.not_found`: the file or the root does not exist.
/// - `path.not_utf8`: the file is not valid UTF-8 text.
/// - `io.failed`: a different error, for example a folder in place of a file, or no permission.
///
/// The text is returned without changes. A byte order mark stays in the text.
pub fn read_project_text(root: &Path, relative: &str) -> Result<String, AdapterError> {
    let path = resolve_in_project(root, relative)?;
    let bytes = fs::read(&path).map_err(|error| map_read_error(&error, relative))?;
    String::from_utf8(bytes).map_err(|_| AdapterError::not_utf8(relative))
}

fn map_read_error(error: &io::Error, relative: &str) -> AdapterError {
    if is_missing(error) {
        AdapterError::not_found(relative)
    } else {
        AdapterError::io_failed(relative)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("results")).unwrap();
        fs::write(
            dir.path().join("results/growth.md"),
            "# Growth\n\nTumour volume: 5 µm³.\n",
        )
        .unwrap();
        dir
    }

    #[test]
    fn utf8_file_is_read() {
        let dir = project();
        let text = read_project_text(dir.path(), "results/growth.md").unwrap();
        assert_eq!(text, "# Growth\n\nTumour volume: 5 µm³.\n");
    }

    #[test]
    fn byte_order_mark_stays() {
        let dir = project();
        fs::write(dir.path().join("bom.md"), b"\xEF\xBB\xBFtext").unwrap();
        let text = read_project_text(dir.path(), "bom.md").unwrap();
        assert_eq!(text, "\u{FEFF}text");
    }

    #[test]
    fn missing_file_gives_not_found() {
        let dir = project();
        let error = read_project_text(dir.path(), "results/missing.md").unwrap_err();
        assert_eq!(error, AdapterError::not_found("results/missing.md"));
        let error = read_project_text(dir.path(), "missing/folder/a.md").unwrap_err();
        assert_eq!(error.code, ErrorCode::PathNotFound);
    }

    #[test]
    fn path_below_a_file_gives_not_found() {
        let dir = project();
        let error = read_project_text(dir.path(), "results/growth.md/x").unwrap_err();
        assert_eq!(error.code, ErrorCode::PathNotFound);
    }

    #[test]
    fn file_that_is_not_utf8_gives_not_utf8() {
        let dir = project();
        fs::write(dir.path().join("latin1.md"), b"caf\xE9\n").unwrap();
        let error = read_project_text(dir.path(), "latin1.md").unwrap_err();
        assert_eq!(error, AdapterError::not_utf8("latin1.md"));
    }

    #[test]
    fn folder_gives_io_failed() {
        let dir = project();
        let error = read_project_text(dir.path(), "results").unwrap_err();
        assert_eq!(error, AdapterError::io_failed("results"));
    }

    #[test]
    fn path_outside_the_root_gives_outside_project() {
        let dir = project();
        let error = read_project_text(dir.path(), "../secret.txt").unwrap_err();
        assert_eq!(error, AdapterError::outside_project("../secret.txt"));
    }
}
