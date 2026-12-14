//! Read UTF-8 text files in a project.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;

use crate::errors::AdapterError;
use crate::paths::{is_missing, resolve_in_project};

/// The maximum size of a text file that the function reads, in MiB.
pub const MAX_TEXT_FILE_MIB: u64 = 64;

/// The maximum size of a text file that the function reads, in bytes.
const MAX_TEXT_FILE_BYTES: u64 = MAX_TEXT_FILE_MIB * 1024 * 1024;

/// Read one UTF-8 text file in a project.
///
/// `relative` is relative to the project root. The function uses [`resolve_in_project`],
/// so it refuses paths outside the root.
///
/// The function reads only regular files. A FIFO or a device file can stop the read for ever.
/// It also refuses a file that is larger than [`MAX_TEXT_FILE_MIB`] MiB.
///
/// Error codes:
/// - `path.outside_project`: the path goes outside the root.
/// - `path.not_found`: the file or the root does not exist.
/// - `path.not_utf8`: the file is not valid UTF-8 text.
/// - `io.failed`: a different error, for example a folder or a FIFO in place of a file,
///   a file that is too large, or no permission.
///
/// The function returns the text without changes. A byte order mark stays in the text.
///
/// Limit: another process can replace the file with a FIFO after the check.
/// The attacker must have write access to the project folder at that time.
pub fn read_project_text(root: &Path, relative: &str) -> Result<String, AdapterError> {
    let path = resolve_in_project(root, relative)?;
    let metadata = fs::metadata(&path).map_err(|error| map_read_error(&error, relative))?;
    check_file(&metadata, relative)?;

    let file = File::open(&path).map_err(|error| map_read_error(&error, relative))?;
    // The file can change after the first check. Thus check the open file again.
    let metadata = file
        .metadata()
        .map_err(|error| map_read_error(&error, relative))?;
    check_file(&metadata, relative)?;

    let mut bytes = Vec::new();
    file.take(MAX_TEXT_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| map_read_error(&error, relative))?;
    if bytes.len() as u64 > MAX_TEXT_FILE_BYTES {
        return Err(too_large(relative));
    }
    String::from_utf8(bytes).map_err(|_| AdapterError::not_utf8(relative))
}

/// Refuse a path that is not a regular file, and a file that is too large.
fn check_file(metadata: &fs::Metadata, relative: &str) -> Result<(), AdapterError> {
    if !metadata.is_file() {
        return Err(AdapterError::not_a_file(relative));
    }
    if metadata.len() > MAX_TEXT_FILE_BYTES {
        return Err(too_large(relative));
    }
    Ok(())
}

fn too_large(relative: &str) -> AdapterError {
    // The limit is a small constant. Thus the conversion cannot fail.
    AdapterError::file_too_large(
        relative,
        i64::try_from(MAX_TEXT_FILE_MIB).unwrap_or(i64::MAX),
    )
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
        assert_eq!(error, AdapterError::not_a_file("results"));
        assert_eq!(error.code, ErrorCode::IoFailed);
    }

    /// A FIFO blocks a read until a different process writes to it. The function must not open it.
    #[cfg(unix)]
    #[test]
    fn fifo_gives_io_failed_and_does_not_block() {
        let dir = project();
        let fifo = dir.path().join("results/fifo.md");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .expect("mkfifo must be available");
        assert!(status.success());

        let root = dir.path().to_path_buf();
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = sender.send(read_project_text(&root, "results/fifo.md"));
        });
        let result = receiver
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("the read must not block");
        assert_eq!(
            result.unwrap_err(),
            AdapterError::not_a_file("results/fifo.md")
        );
    }

    #[test]
    fn file_larger_than_the_limit_gives_io_failed() {
        let dir = project();
        let path = dir.path().join("big.md");
        let file = File::create(&path).unwrap();
        // A sparse file uses almost no disk space.
        file.set_len(MAX_TEXT_FILE_BYTES + 1).unwrap();
        drop(file);
        let error = read_project_text(dir.path(), "big.md").unwrap_err();
        assert_eq!(
            error,
            AdapterError::file_too_large("big.md", MAX_TEXT_FILE_MIB as i64)
        );
        assert_eq!(error.code, ErrorCode::IoFailed);
    }

    #[test]
    fn path_outside_the_root_gives_outside_project() {
        let dir = project();
        let error = read_project_text(dir.path(), "../secret.txt").unwrap_err();
        assert_eq!(error, AdapterError::outside_project("../secret.txt"));
    }
}
