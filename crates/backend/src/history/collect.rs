//! The walk of the project folder and the safe read of files for a snapshot
//! (`docs/M1-DESIGN.md`, Section 5.1).

use std::collections::HashMap;
use std::fs::{self, File, Metadata};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use crate::exclude::is_excluded;
use crate::types::{SkipReason, SkippedFile};

/// The kind of an item of the walk.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WalkKind {
    /// A regular file.
    File,
    /// A real folder.
    Folder,
}

/// One item of the walk.
#[derive(Debug)]
pub struct WalkItem {
    /// The relative path with `/` separators.
    pub relative: String,
    /// The kind.
    pub kind: WalkKind,
    /// The metadata of the item. The walk does not follow links.
    pub metadata: Metadata,
}

/// The result of a walk.
#[derive(Debug, Default)]
pub struct Walk {
    /// The files and folders, sorted by the UTF-8 bytes of their paths.
    pub items: Vec<WalkItem>,
    /// The items that a snapshot does not contain.
    pub skipped: Vec<SkippedFile>,
    /// True if the walk stopped at the limit.
    pub truncated: bool,
}

impl Walk {
    /// The files of the walk.
    pub fn files(&self) -> impl Iterator<Item = &WalkItem> {
        self.items.iter().filter(|item| item.kind == WalkKind::File)
    }
}

fn join(relative: &str, name: &str) -> String {
    if relative.is_empty() {
        name.to_owned()
    } else {
        format!("{relative}/{name}")
    }
}

/// Walk the project folder from the canonical root, or from a folder below it. The walk uses a stack,
/// not recursion. It never follows a symbolic link or a junction (`FileType::is_symlink` is true for
/// both on Windows). It applies the rules of FORMAT.md, Section 12.1. `limit` stops the walk after
/// that number of items.
pub fn walk_project(root: &Path, start: &str, limit: Option<usize>) -> io::Result<Walk> {
    let mut walk = Walk::default();
    let mut folders = vec![start.to_owned()];
    let mut first = true;
    while let Some(relative) = folders.pop() {
        let folder = if relative.is_empty() {
            root.to_path_buf()
        } else {
            root.join(&relative)
        };
        let items = match fs::read_dir(&folder) {
            Ok(items) => items,
            Err(error) if first => return Err(error),
            Err(_) => {
                walk.skipped.push(SkippedFile {
                    path: relative.clone(),
                    reason: SkipReason::ReadFailed,
                });
                continue;
            }
        };
        first = false;
        for item in items {
            let Ok(item) = item else {
                walk.skipped.push(SkippedFile {
                    path: relative.clone(),
                    reason: SkipReason::ReadFailed,
                });
                continue;
            };
            let raw_name = item.file_name();
            let lossy = raw_name.to_string_lossy().into_owned();
            let child = join(&relative, &lossy);
            let parts: Vec<&str> = child.split('/').collect();
            if is_excluded(&parts) {
                continue;
            }
            if raw_name.to_str().is_none() {
                walk.skipped.push(SkippedFile {
                    path: child,
                    reason: SkipReason::NameNotUnicode,
                });
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(item.path()) else {
                walk.skipped.push(SkippedFile {
                    path: child,
                    reason: SkipReason::ReadFailed,
                });
                continue;
            };
            let kind = metadata.file_type();
            let walk_kind = if kind.is_symlink() {
                walk.skipped.push(SkippedFile {
                    path: child,
                    reason: SkipReason::SymbolicLink,
                });
                continue;
            } else if kind.is_dir() {
                folders.push(child.clone());
                WalkKind::Folder
            } else if kind.is_file() {
                WalkKind::File
            } else {
                walk.skipped.push(SkippedFile {
                    path: child,
                    reason: SkipReason::SpecialFile,
                });
                continue;
            };
            walk.items.push(WalkItem {
                relative: child,
                kind: walk_kind,
                metadata,
            });
            if let Some(limit) = limit
                && walk.items.len() >= limit
            {
                walk.truncated = true;
                folders.clear();
                break;
            }
        }
    }
    walk.items.sort_by(|a, b| a.relative.cmp(&b.relative));
    walk.skipped.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(walk)
}

/// The stat key of a file for the blob cache (Section 5.1).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct StatKey {
    size: u64,
    modified: Option<SystemTime>,
    extra: [i128; 3],
}

impl StatKey {
    /// The key of the metadata.
    ///
    /// On Unix, the key has the size, the modification time, the change time (`ctime`), the device and
    /// the inode. On Windows, it has the size, the modification time and the creation time. Stable Rust
    /// gives no file ID on Windows.
    pub fn of(metadata: &Metadata) -> Self {
        #[cfg(unix)]
        let extra = {
            use std::os::unix::fs::MetadataExt;
            [
                i128::from(metadata.ctime()) * 1_000_000_000 + i128::from(metadata.ctime_nsec()),
                i128::from(metadata.dev()),
                i128::from(metadata.ino()),
            ]
        };
        #[cfg(not(unix))]
        let extra = {
            let created = metadata
                .created()
                .ok()
                .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|duration| duration.as_nanos() as i128)
                .unwrap_or(-1);
            [created, 0, 0]
        };
        StatKey {
            size: metadata.len(),
            modified: metadata.modified().ok(),
            extra,
        }
    }
}

/// The cache from a file path to its blob ID (Section 5.1). Each watcher event for a path removes the
/// entry of that path. A rescan clears the cache.
#[derive(Debug, Default)]
pub struct BlobCache {
    entries: Mutex<HashMap<PathBuf, (StatKey, gix::ObjectId)>>,
}

impl BlobCache {
    /// The blob ID for a path with this key.
    pub fn get(&self, path: &Path, key: &StatKey) -> Option<gix::ObjectId> {
        let entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries
            .get(path)
            .filter(|(stored, _)| stored == key)
            .map(|(_, id)| *id)
    }

    /// Keep the blob ID of a path.
    pub fn put(&self, path: PathBuf, key: StatKey, id: gix::ObjectId) {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.insert(path, (key, id));
    }

    /// Remove the entry of a path and of each path below it.
    pub fn invalidate(&self, path: &Path) {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|stored, _| !stored.starts_with(path));
    }

    /// Remove all entries.
    pub fn clear(&self) {
        self.entries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }

    /// The number of entries.
    pub fn len(&self) -> usize {
        self.entries.lock().unwrap_or_else(|e| e.into_inner()).len()
    }

    /// True if the cache has no entry.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// The reason why a safe read failed.
#[derive(Debug)]
pub enum ReadProblem {
    /// The open or the read failed.
    Failed(io::Error),
    /// The file is not the item of the walk, or a different program changed it during the read.
    Changed,
}

/// True if two metadata values show no change of the size and the modification time.
fn same_state(a: &Metadata, b: &Metadata) -> bool {
    a.len() == b.len() && a.modified().ok() == b.modified().ok()
}

/// True if the file is the item of the walk. Thus the snapshot does not read a different file (for
/// example a link) that replaced the item after the walk.
///
/// - On Unix, the device and the inode must agree.
/// - On Windows, stable Rust gives no file ID (volume serial number and file index). The workspace
///   refuses `unsafe` code for a direct call of `GetFileInformationByHandle`. Thus the creation times
///   must agree. `File::open` follows a symbolic link or a junction. The open handle then gives the
///   metadata of the target, with the creation time of the target. A write or an atomic save of the
///   same file keeps the creation time. NTFS file system tunnelling keeps it for a new file with the
///   same name. The test `a_replaced_file_is_not_read` runs on the Windows CI, if the runner can
///   make a symbolic link.
fn same_file(walked: Option<&Metadata>, opened: &Metadata) -> bool {
    let Some(walked) = walked else {
        return true;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        walked.dev() == opened.dev() && walked.ino() == opened.ino()
    }
    #[cfg(not(unix))]
    {
        walked.created().ok() == opened.created().ok()
    }
}

/// True if the modification time is less than `window` before `now`, or after `now`. Some file systems
/// keep the time in steps of 1 s or 2 s. Linux keeps a coarse time. Thus a write in the same step
/// possibly does not change the time. The blob cache uses this rule (Section 5.1).
pub fn is_recent(metadata: &Metadata, now: SystemTime, window: Duration) -> bool {
    match metadata.modified() {
        Ok(modified) => match now.duration_since(modified) {
            Ok(age) => age < window,
            Err(_) => true,
        },
        Err(_) => true,
    }
}

/// The window of [`is_recent`].
pub const RECENT_WINDOW: Duration = Duration::from_secs(2);

/// The quiet period of a snapshot (Section 5.1, step 7). Each file that the snapshot reads from the disk
/// must have the same content again when this time has passed after the read. The application measures
/// the time with its own monotonic clock, not with the file time.
///
/// The value is 500 ms for these reasons:
///
/// - A program that writes a file in place can stop in the middle of a version. The scheduler of a
///   loaded computer can stop a thread for some time slices. The book "Windows Internals" gives
///   12 clock ticks (approximately 190 ms) for one time slice on Windows Server. The project did not
///   measure this value. Thus 500 ms is an assumption: it is longer than two such stops.
/// - The snapshot waits for this time one time, or two times if a file changed. The check also reads
///   each file again that the snapshot read from the disk. Thus a snapshot takes up to 1 s more, plus
///   the time of the second read of these files. A blob from the cache needs no check.
pub const QUIET_PERIOD: Duration = Duration::from_millis(500);

/// One read of a file of a snapshot.
#[derive(Debug)]
pub struct FileRead {
    /// The bytes of the file.
    pub bytes: Vec<u8>,
    /// The metadata of the open file after the read.
    pub metadata: Metadata,
    /// The time of the end of the read on the monotonic clock of the application.
    pub done: Instant,
}

/// Read a file of `limit` bytes or less one time, with the rules of Section 5.1, step 5.
///
/// The function opens the file and reads its size from the open file. After the read, it reads the
/// metadata of the open file again. If the file is not the item of the walk, or if the size or the
/// modification time changed, the result is [`ReadProblem::Changed`]. The caller then reads the file
/// one more time.
///
/// This read alone cannot find a program that stopped in the middle of a write. Such a stop changes
/// neither the size nor the modification time. Thus the caller must also do the check after the quiet
/// period ([`current_blob_id`]).
///
/// `Ok(None)` means that the file is larger than `limit`.
pub fn read_checked(
    path: &Path,
    walked: Option<&Metadata>,
    limit: u64,
) -> Result<Option<FileRead>, ReadProblem> {
    let mut file = File::open(path).map_err(ReadProblem::Failed)?;
    let before = file.metadata().map_err(ReadProblem::Failed)?;
    if !before.is_file() {
        return Err(ReadProblem::Failed(io::Error::other("not a file")));
    }
    if !same_file(walked, &before) {
        return Err(ReadProblem::Changed);
    }
    if before.len() > limit {
        return Ok(None);
    }
    let bytes = read_all(&mut file, before.len()).map_err(ReadProblem::Failed)?;
    let after = file.metadata().map_err(ReadProblem::Failed)?;
    if !same_state(&before, &after) || bytes.len() as u64 != before.len() {
        return Err(ReadProblem::Changed);
    }
    Ok(Some(FileRead {
        bytes,
        metadata: after,
        done: Instant::now(),
    }))
}

/// The Git blob ID of the content that the file has now. The check after the quiet period compares this
/// ID with the blob that the snapshot stored. Thus the check keeps only a hash, not a second copy of the
/// bytes in memory.
///
/// `None` means that the file is not the file of `expected`, that the read failed, or that the size or
/// the modification time changed during the read.
pub fn current_blob_id(path: &Path, expected: &Metadata) -> Option<gix::ObjectId> {
    let (mut file, before) = open_checked(path, Some(expected)).ok()??;
    let size = before.len();
    let mut hasher = gix::hash::hasher(gix::hash::Kind::Sha1);
    hasher.update(format!("blob {size}\0").as_bytes());
    let mut buffer = vec![0u8; size.saturating_add(1).min(HASH_BLOCK) as usize];
    let mut total = 0u64;
    loop {
        let count = match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return None,
        };
        total += count as u64;
        if total > size {
            return None;
        }
        hasher.update(&buffer[..count]);
    }
    if total != size || !unchanged(&file, &before) {
        return None;
    }
    hasher.try_finalize().ok()
}

/// The size of one read block of [`current_blob_id`].
const HASH_BLOCK: u64 = 1024 * 1024;

/// Wait until `deadline` on the monotonic clock. The function returns at once if the time is past.
///
/// The sleep of the operating system can use a different clock than [`Instant`]. Thus the function
/// reads the monotonic clock after each sleep and sleeps again until the deadline is past.
pub fn wait_until(deadline: Instant) {
    loop {
        let now = Instant::now();
        if now >= deadline {
            return;
        }
        std::thread::sleep(deadline - now);
    }
}

/// The metadata of a file for its second read (Section 5.1, step 7).
///
/// A save with a temporary file and a rename gives a new file after the walk. The second read cannot
/// compare such a file with the metadata of the walk. Thus the function reads the metadata again, with
/// the rules of the walk:
///
/// - The item must be a file, not a link, and not a cloud placeholder. Its size must be `max_size` or
///   less.
/// - `path` must be canonical (the project root and a walked relative path, or the canonical target of
///   a linked file). The function makes the path canonical again and compares it with `path`. Thus no
///   part of the path is a link at this time, as in the walk.
///
/// The read then compares this metadata with the open file. `None` means that the file does not agree
/// with these rules.
pub fn metadata_again(path: &Path, max_size: u64) -> Option<Metadata> {
    // The metadata comes first. On Windows, `canonicalize` opens the file, and an open of a cloud
    // placeholder can start a download.
    let metadata = fs::symlink_metadata(path).ok()?;
    if !metadata.is_file()
        || crate::project_fs::is_cloud_placeholder(&metadata)
        || metadata.len() > max_size
    {
        return None;
    }
    (fs::canonicalize(path).ok()? == path).then_some(metadata)
}

/// Read up to `expected + 1` bytes. One more byte shows that the file grew.
fn read_all(file: &mut File, expected: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::with_capacity(expected.min(64 * 1024 * 1024) as usize);
    file.take(expected + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// A reader that gives exactly `size` bytes of a file. It gives an `InvalidData` error if the file has
/// fewer or more bytes. It also feeds a SHA-256 hasher.
#[derive(Debug)]
pub struct ExactReader<'a> {
    inner: &'a mut File,
    remaining: u64,
    hasher: &'a mut crate::hash::StreamHasher,
}

impl<'a> ExactReader<'a> {
    /// A reader for `size` bytes.
    pub fn new(inner: &'a mut File, size: u64, hasher: &'a mut crate::hash::StreamHasher) -> Self {
        ExactReader {
            inner,
            remaining: size,
            hasher,
        }
    }
}

impl Read for ExactReader<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.remaining == 0 {
            let mut probe = [0u8; 1];
            return match self.inner.read(&mut probe)? {
                0 => Ok(0),
                _ => Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "the file grew during the read",
                )),
            };
        }
        let length = buffer
            .len()
            .min(self.remaining.min(usize::MAX as u64) as usize);
        let count = self.inner.read(&mut buffer[..length])?;
        if count == 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "the file became smaller during the read",
            ));
        }
        self.remaining -= count as u64;
        self.hasher.update(&buffer[..count]);
        Ok(count)
    }
}

/// Open a file for a stream read. Gives the open file and its metadata, or `None` if the file is not
/// the item of the walk.
pub fn open_checked(
    path: &Path,
    walked: Option<&Metadata>,
) -> io::Result<Option<(File, Metadata)>> {
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || !same_file(walked, &metadata) {
        return Ok(None);
    }
    Ok(Some((file, metadata)))
}

/// True if the open file did not change after `before`.
pub fn unchanged(file: &File, before: &Metadata) -> bool {
    file.metadata()
        .is_ok_and(|after| same_state(before, &after))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn the_walk_applies_the_rules_of_the_format() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for folder in [
            "sections",
            ".git/objects",
            ".panelscribe/history",
            "exports",
            "sub/.git",
        ] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        fs::write(root.join("panelscribe.yaml"), "x").unwrap();
        fs::write(root.join("sections/intro.md"), "x").unwrap();
        fs::write(root.join(".git/HEAD"), "x").unwrap();
        fs::write(root.join("exports/a.pdf"), "x").unwrap();
        fs::write(root.join(".DS_Store"), "x").unwrap();
        fs::write(root.join("sections/.panelscribe-tmp-1"), "x").unwrap();
        fs::write(root.join("sub/.git/config"), "x").unwrap();
        fs::write(root.join(".gitignore"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("sections", root.join("latest")).unwrap();

        let walk = walk_project(root, "", None).unwrap();
        let paths: Vec<&str> = walk
            .items
            .iter()
            .map(|item| item.relative.as_str())
            .collect();
        assert_eq!(
            paths,
            [
                ".gitignore",
                "panelscribe.yaml",
                "sections",
                "sections/intro.md",
                "sub"
            ]
        );
        #[cfg(unix)]
        assert_eq!(
            walk.skipped,
            vec![SkippedFile {
                path: "latest".to_owned(),
                reason: SkipReason::SymbolicLink
            }]
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn names_that_are_not_unicode_and_special_files_are_skipped() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join(OsStr::from_bytes(b"bad\xffname")), "x").unwrap();
        let socket = root.join("socket");
        let _listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        let walk = walk_project(root, "", None).unwrap();
        assert!(walk.items.is_empty());
        let reasons: Vec<SkipReason> = walk.skipped.iter().map(|s| s.reason).collect();
        assert_eq!(
            reasons,
            [SkipReason::NameNotUnicode, SkipReason::SpecialFile]
        );
    }

    #[test]
    fn the_limit_stops_the_walk() {
        let dir = tempfile::tempdir().unwrap();
        for index in 0..10 {
            fs::write(dir.path().join(format!("f{index}")), "x").unwrap();
        }
        let walk = walk_project(dir.path(), "", Some(5)).unwrap();
        assert_eq!(walk.items.len(), 5);
        assert!(walk.truncated);
    }

    #[test]
    fn a_checked_read_gives_the_bytes_and_the_blob_id_agrees() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a");
        fs::write(&path, b"hello").unwrap();
        let metadata = fs::symlink_metadata(&path).unwrap();
        let read = read_checked(&path, Some(&metadata), 100).unwrap().unwrap();
        assert_eq!(read.bytes, b"hello");
        assert!(read_checked(&path, Some(&metadata), 2).unwrap().is_none());
        let id = crate::hash::git_blob_id(b"hello").unwrap();
        assert_eq!(current_blob_id(&path, &read.metadata), Some(id));
        // A write in place with the same size gives a different ID.
        fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .write_all(b"HELLO")
            .unwrap();
        assert_ne!(current_blob_id(&path, &read.metadata), Some(id));
        let empty = dir.path().join("empty");
        fs::write(&empty, b"").unwrap();
        let metadata = fs::symlink_metadata(&empty).unwrap();
        assert_eq!(
            current_blob_id(&empty, &metadata),
            Some(crate::hash::git_blob_id(b"").unwrap())
        );
    }

    #[test]
    fn the_wait_ends_at_the_deadline() {
        let start = Instant::now();
        wait_until(start + Duration::from_millis(30));
        assert!(start.elapsed() >= Duration::from_millis(30));
        let later = Instant::now();
        wait_until(later - Duration::from_millis(1));
        assert!(later.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn a_replaced_file_is_not_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a");
        // Make the other file first. Thus it cannot get the inode number of the removed file, and it
        // has a different creation time.
        fs::write(dir.path().join("b"), b"other").unwrap();
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&path, b"hello").unwrap();
        let metadata = fs::symlink_metadata(&path).unwrap();
        fs::remove_file(&path).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("b"), &path).unwrap();
        #[cfg(windows)]
        if let Err(error) = std::os::windows::fs::symlink_file(dir.path().join("b"), &path) {
            println!("NOTE: this Windows account cannot make a symbolic link: {error}");
            return;
        }
        assert!(matches!(
            read_checked(&path, Some(&metadata), 100),
            Err(ReadProblem::Changed)
        ));
        assert!(matches!(open_checked(&path, Some(&metadata)), Ok(None)));
        assert_eq!(current_blob_id(&path, &metadata), None);
    }

    #[test]
    fn the_exact_reader_refuses_a_changed_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a");
        fs::write(&path, b"hello").unwrap();
        let mut hasher = crate::hash::StreamHasher::default();
        let mut file = File::open(&path).unwrap();
        let mut out = Vec::new();
        ExactReader::new(&mut file, 5, &mut hasher)
            .read_to_end(&mut out)
            .unwrap();
        assert_eq!(out, b"hello");
        assert_eq!(
            hasher.finish().0,
            crate::hash::ContentHash::of_bytes(b"hello")
        );

        let mut hasher = crate::hash::StreamHasher::default();
        let mut file = File::open(&path).unwrap();
        let error = ExactReader::new(&mut file, 4, &mut hasher)
            .read_to_end(&mut Vec::new())
            .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        let mut hasher = crate::hash::StreamHasher::default();
        let mut file = File::open(&path).unwrap();
        let error = ExactReader::new(&mut file, 6, &mut hasher)
            .read_to_end(&mut Vec::new())
            .unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
    }

    #[test]
    fn the_cache_uses_the_stat_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a");
        fs::write(&path, b"hello").unwrap();
        let key = StatKey::of(&fs::metadata(&path).unwrap());
        let cache = BlobCache::default();
        let id = crate::hash::git_blob_id(b"hello").unwrap();
        cache.put(path.clone(), key.clone(), id);
        assert_eq!(cache.get(&path, &key), Some(id));
        fs::write(&path, b"hello, world").unwrap();
        let new_key = StatKey::of(&fs::metadata(&path).unwrap());
        assert_eq!(cache.get(&path, &new_key), None);
        cache.invalidate(dir.path());
        assert!(cache.is_empty());
    }
}
