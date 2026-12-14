//! Atomic file writes.
//!
//! A reader sees the old file or the new file. A reader never sees a half-written file.
//! The procedure:
//! 1. Write the bytes to a temporary file in the same folder.
//! 2. Flush the temporary file to the disk (fsync).
//! 3. Rename the temporary file to the target name.
//! 4. On Unix, flush the folder to the disk (fsync). This makes the rename durable.
//!
//! On Windows, an antivirus program or a sync program can hold the target file or the temporary file
//! for a short time. Then the rename fails with "access denied", "sharing violation" or "lock violation".
//! The function tries the rename again with a delay.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(any(windows, test))]
use std::time::Duration;

/// The start of the name of each temporary file. A file watcher can ignore these files.
pub const TEMP_FILE_PREFIX: &str = ".panelscribe-tmp-";

/// The delays between the rename attempts on Windows. The total is approximately 2.5 seconds.
#[cfg(any(windows, test))]
const RENAME_RETRY_DELAYS: [Duration; 8] = [
    Duration::from_millis(10),
    Duration::from_millis(20),
    Duration::from_millis(40),
    Duration::from_millis(80),
    Duration::from_millis(160),
    Duration::from_millis(320),
    Duration::from_millis(640),
    Duration::from_millis(1280),
];

/// The Windows error `ERROR_SHARING_VIOLATION`. Another program has the file open without `FILE_SHARE_DELETE`.
#[cfg(any(windows, test))]
const ERROR_SHARING_VIOLATION: i32 = 32;

/// The Windows error `ERROR_LOCK_VIOLATION`. Another program has a lock on a part of the file.
#[cfg(any(windows, test))]
const ERROR_LOCK_VIOLATION: i32 = 33;

/// The maximum number of attempts to make a temporary file with a new name.
const TEMP_NAME_ATTEMPTS: u32 = 100;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Write `bytes` to `path` atomically. Replace the file if it exists.
///
/// The folder of `path` must exist. If `path` is a symbolic link, the function replaces the link
/// with a normal file. It does not write to the target of the link.
/// On Unix, the new file keeps the permissions of the old file.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    atomic_write_with(path, |file| file.write_all(bytes))
}

/// Write a file atomically with a function that writes the content into the temporary file. Use this
/// function for content that does not fit into memory, for example a large blob of the history store.
///
/// If `write` gives an error, the function removes the temporary file. `path` does not change. Thus
/// `write` can also check the content, for example its hash, and refuse it. The other rules are the
/// rules of [`atomic_write`].
pub fn atomic_write_with(
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    let file_name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "the path has no file name"))?;
    if file_name.to_string_lossy().starts_with(TEMP_FILE_PREFIX) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the file name starts with the temporary file prefix",
        ));
    }
    let folder = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };

    let (temp_path, file) = create_temp_file(folder)?;
    let result = write_and_rename(file, &temp_path, path, write, folder);
    if result.is_err() {
        // Remove the temporary file. If the rename completed, the file does not exist. Ignore that error.
        let _ = fs::remove_file(&temp_path);
    }
    result
}

fn write_and_rename(
    mut file: File,
    temp_path: &Path,
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<()>,
    folder: &Path,
) -> io::Result<()> {
    write(&mut file)?;
    copy_permissions(path, &file)?;
    file.sync_all()?;
    drop(file);
    rename_into_place(temp_path, path)?;
    sync_folder(folder)
}

/// Make a new temporary file in the folder. The name is unique in this process.
/// `create_new` makes sure that the function never opens a file that exists.
fn create_temp_file(folder: &Path) -> io::Result<(PathBuf, File)> {
    let process = std::process::id();
    for _ in 0..TEMP_NAME_ATTEMPTS {
        let number = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp_path = folder.join(format!("{TEMP_FILE_PREFIX}{process}-{number}"));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
        {
            Ok(file) => return Ok((temp_path, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "no free name for a temporary file",
    ))
}

/// On Unix, give the new file the permissions of the old file.
#[cfg(unix)]
fn copy_permissions(path: &Path, file: &File) -> io::Result<()> {
    match fs::metadata(path) {
        Ok(metadata) => file.set_permissions(metadata.permissions()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

/// On Windows, the permissions contain only the read-only flag. Do not copy it,
/// because a read-only target makes the rename fail.
#[cfg(not(unix))]
fn copy_permissions(_path: &Path, _file: &File) -> io::Result<()> {
    Ok(())
}

/// Do an operation on a file. On Windows, try again with the delays of the rename if another program
/// (for example an antivirus program or a sync program) holds the file. On other systems, do it one time.
pub fn with_retry<T>(mut operation: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    #[cfg(windows)]
    {
        for &delay in &RENAME_RETRY_DELAYS {
            match operation() {
                Err(error) if is_held_by_other_program(&error) => std::thread::sleep(delay),
                other => return other,
            }
        }
    }
    operation()
}

/// Rename a file or a folder. On Windows, try again with a delay if another program holds it.
pub fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    rename_into_place(from, to)
}

#[cfg(windows)]
fn rename_into_place(from: &Path, to: &Path) -> io::Result<()> {
    retry_while_held(
        || fs::rename(from, to),
        &RENAME_RETRY_DELAYS,
        std::thread::sleep,
    )
}

#[cfg(not(windows))]
fn rename_into_place(from: &Path, to: &Path) -> io::Result<()> {
    fs::rename(from, to)
}

/// Return true if the error can come from another program that holds a file for a short time.
///
/// Rust gives the kind `PermissionDenied` only for `ERROR_ACCESS_DENIED`. The errors
/// `ERROR_SHARING_VIOLATION` and `ERROR_LOCK_VIOLATION` have no special kind. Thus the function
/// also compares the operating system code. The codes are Windows codes. Only Windows uses this function.
#[cfg(any(windows, test))]
fn is_held_by_other_program(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::PermissionDenied
        || matches!(
            error.raw_os_error(),
            Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION)
        )
}

/// Do the operation. If another program holds the file, wait and try again.
/// After the last delay, do one more attempt and return its result.
#[cfg(any(windows, test))]
fn retry_while_held(
    mut operation: impl FnMut() -> io::Result<()>,
    delays: &[Duration],
    mut sleep: impl FnMut(Duration),
) -> io::Result<()> {
    for &delay in delays {
        match operation() {
            Err(error) if is_held_by_other_program(&error) => sleep(delay),
            other => return other,
        }
    }
    operation()
}

/// Flush the folder entry to the disk, so that a rename or a new name stays after a power failure.
///
/// On Windows, the function does nothing. Windows cannot open a folder as a file without special flags.
/// NTFS writes the change of a folder entry through its log.
#[cfg(unix)]
pub fn sync_folder(folder: &Path) -> io::Result<()> {
    match File::open(folder)?.sync_all() {
        Ok(()) => Ok(()),
        // Some file systems cannot flush a folder. The data is on the disk with the new name, so continue.
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::InvalidInput | io::ErrorKind::Unsupported
            ) =>
        {
            Ok(())
        }
        Err(error) => Err(error),
    }
}

/// Windows cannot open a folder as a file without special flags. The rename is enough on NTFS.
#[cfg(not(unix))]
pub fn sync_folder(_folder: &Path) -> io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn temp_files_in(folder: &Path) -> Vec<String> {
        fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with(TEMP_FILE_PREFIX))
            .collect()
    }

    #[test]
    fn new_file_has_the_correct_content() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("growth.md");
        atomic_write(&path, b"# Growth\n").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"# Growth\n");
    }

    #[test]
    fn no_temporary_file_stays_after_a_write() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("growth.md");
        atomic_write(&path, b"one").unwrap();
        atomic_write(&path, b"two").unwrap();
        assert!(temp_files_in(dir.path()).is_empty());
        let names: Vec<_> = fs::read_dir(dir.path()).unwrap().collect();
        assert_eq!(names.len(), 1);
    }

    #[test]
    fn existing_file_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("legend.md");
        fs::write(&path, "old text that is longer than the new text").unwrap();
        atomic_write(&path, b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn empty_content_gives_an_empty_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("empty.md");
        fs::write(&path, "text").unwrap();
        atomic_write(&path, b"").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"");
    }

    #[test]
    fn missing_folder_gives_an_error_and_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("missing/growth.md");
        let error = atomic_write(&path, b"x").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        assert!(!path.exists());
        assert!(temp_files_in(dir.path()).is_empty());
    }

    #[test]
    fn folder_as_target_gives_an_error_and_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("figures");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep.txt"), "keep").unwrap();
        assert!(atomic_write(&target, b"x").is_err());
        assert!(target.is_dir());
        assert!(temp_files_in(dir.path()).is_empty());
    }

    #[test]
    fn temporary_file_name_is_refused_as_target() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(format!("{TEMP_FILE_PREFIX}x"));
        let error = atomic_write(&path, b"x").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn a_refused_stream_write_keeps_the_old_file_and_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("raw.bin");
        fs::write(&path, b"old").unwrap();
        let error = atomic_write_with(&path, |file| {
            file.write_all(b"part of the new content")?;
            Err(io::Error::new(io::ErrorKind::InvalidData, "bad hash"))
        })
        .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert!(temp_files_in(dir.path()).is_empty());
        atomic_write_with(&path, |file| file.write_all(b"new")).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn many_threads_write_the_same_file_without_damage() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shared.md");
        let contents: Vec<Vec<u8>> = (0..8u8).map(|n| vec![b'a' + n; 4096]).collect();
        std::thread::scope(|scope| {
            for content in &contents {
                let path = &path;
                scope.spawn(move || atomic_write(path, content).unwrap());
            }
        });
        let result = fs::read(&path).unwrap();
        assert!(contents.contains(&result));
        assert!(temp_files_in(dir.path()).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn existing_permissions_stay() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("script.R");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        atomic_write(&path, b"new").unwrap();
        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o640);
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_link_is_replaced_and_its_target_does_not_change() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("target.md");
        fs::write(&target, "target").unwrap();
        let link = dir.path().join("link.md");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        atomic_write(&link, b"new").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"target");
        assert_eq!(fs::read(&link).unwrap(), b"new");
        assert!(
            !fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink()
        );
    }

    #[test]
    fn retry_stops_after_success() {
        let attempts = Cell::new(0);
        let sleeps = Cell::new(0);
        let result = retry_while_held(
            || {
                attempts.set(attempts.get() + 1);
                if attempts.get() < 3 {
                    Err(io::Error::from(io::ErrorKind::PermissionDenied))
                } else {
                    Ok(())
                }
            },
            &RENAME_RETRY_DELAYS,
            |_| sleeps.set(sleeps.get() + 1),
        );
        assert!(result.is_ok());
        assert_eq!(attempts.get(), 3);
        assert_eq!(sleeps.get(), 2);
    }

    #[test]
    fn retry_gives_the_last_error_after_all_delays() {
        let attempts = Cell::new(0);
        let mut waited = Vec::new();
        let result = retry_while_held(
            || {
                attempts.set(attempts.get() + 1);
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            },
            &RENAME_RETRY_DELAYS,
            |delay| waited.push(delay),
        );
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(attempts.get(), RENAME_RETRY_DELAYS.len() + 1);
        assert_eq!(waited, RENAME_RETRY_DELAYS.to_vec());
    }

    #[test]
    fn sharing_and_lock_violations_are_retried() {
        for code in [ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION] {
            assert!(is_held_by_other_program(&io::Error::from_raw_os_error(
                code
            )));
            let attempts = Cell::new(0);
            let result = retry_while_held(
                || {
                    attempts.set(attempts.get() + 1);
                    if attempts.get() < 4 {
                        Err(io::Error::from_raw_os_error(code))
                    } else {
                        Ok(())
                    }
                },
                &RENAME_RETRY_DELAYS,
                |_| {},
            );
            assert!(result.is_ok(), "code {code}");
            assert_eq!(attempts.get(), 4, "code {code}");
        }
    }

    #[test]
    fn other_errors_are_not_held_errors() {
        assert!(is_held_by_other_program(&io::Error::from(
            io::ErrorKind::PermissionDenied
        )));
        for error in [
            io::Error::from(io::ErrorKind::NotFound),
            io::Error::from(io::ErrorKind::AlreadyExists),
            io::Error::from_raw_os_error(2),
        ] {
            assert!(!is_held_by_other_program(&error), "{error:?}");
        }
    }

    #[test]
    fn retry_does_not_repeat_other_errors() {
        let attempts = Cell::new(0);
        let result = retry_while_held(
            || {
                attempts.set(attempts.get() + 1);
                Err(io::Error::from(io::ErrorKind::NotFound))
            },
            &RENAME_RETRY_DELAYS,
            |_| panic!("no delay is necessary"),
        );
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_eq!(attempts.get(), 1);
    }
}
