//! File access from the frontend: reserved paths, folder lists and text reads.
//!
//! `docs/M1-DESIGN.md`, Section 7.5, and `docs/IPC.md`, Section 1.1, give the rules.
//! [`resolve_frontend_path`] is the only way from a frontend path to a file system path.

use std::fs::{self, File, Metadata};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use crate::errors::AdapterError;
use crate::exclude::is_git_name;
use crate::hash::ContentHash;
use crate::paths::{PartRules, is_missing, resolve_in_project, split_relative};
use crate::types::TextFile;

/// The maximum size of a text file that the backend reads or writes: 64 MiB.
pub const MAX_TEXT_BYTES: u64 = 64 * 1024 * 1024;

/// The maximum size of a YAML file that the backend reads: 1 MiB.
pub const MAX_YAML_BYTES: u64 = 1024 * 1024;

/// The maximum number of names in a folder list.
pub const MAX_LIST_ENTRIES: usize = 20_000;

/// The macOS flag `SF_DATALESS`: the file content is only in the cloud.
pub const SF_DATALESS: u32 = 0x4000_0000;

/// The Windows attribute `FILE_ATTRIBUTE_OFFLINE`.
pub const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
/// The Windows attribute `FILE_ATTRIBUTE_RECALL_ON_OPEN`.
pub const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x4_0000;
/// The Windows attribute `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`.
pub const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x40_0000;

/// The result of the check of one part of a path.
enum PartRule {
    Accept,
    Reserved,
    Hidden,
}

/// Apply the rules of Section 7.5 to one part. `first` is true for the first part of the normal form.
fn check_part(part: &str, first: bool, hidden_allowed: bool) -> PartRule {
    // A ".." part that stays in the normal form goes above the root. resolve_in_project refuses it.
    if part == ".." {
        return PartRule::Accept;
    }
    // An NTFS stream name such as ".git::$INDEX_ALLOCATION" opens the folder ".git" on Windows.
    // Thus compare only the text before the first colon.
    let name = part.split(':').next().unwrap_or(part);
    let trimmed = crate::exclude::without_hfs_ignorables(name)
        .trim_end_matches(['.', ' '])
        .to_lowercase();
    if is_git_name(name) || is_short_name(&trimmed, "git~") {
        return PartRule::Reserved;
    }
    if first && (trimmed == ".panelscribe" || is_short_name(&trimmed, "panels~")) {
        return PartRule::Reserved;
    }
    if !hidden_allowed && part.starts_with('.') {
        return PartRule::Hidden;
    }
    PartRule::Accept
}

/// True for a Windows short name (8.3 name) such as `git~1`: the prefix and one or more digits.
fn is_short_name(lowercase: &str, prefix: &str) -> bool {
    lowercase
        .strip_prefix(prefix)
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
}

/// The normal parts of a relative path: no empty parts, no `.` parts, and `..` applied.
/// A `..` that goes above the root stays in the list. [`resolve_in_project`] refuses it later.
fn normal_parts(relative: &str) -> Vec<&str> {
    let mut parts: Vec<&str> = Vec::new();
    for part in relative.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                if parts.last().is_some_and(|last| *last != "..") {
                    parts.pop();
                } else {
                    parts.push(part);
                }
            }
            _ => parts.push(part),
        }
    }
    parts
}

/// Check the parts of a path. `error_path` is the path for the error message.
fn check_parts(relative: &str, hidden_allowed: bool, error_path: &str) -> Result<(), AdapterError> {
    let normal = normal_parts(relative);
    let raw = relative
        .split(['/', '\\'])
        .filter(|part| !matches!(*part, "" | "." | ".."));
    let checks = normal
        .iter()
        .enumerate()
        .map(|(index, part)| check_part(part, index == 0, hidden_allowed))
        .chain(raw.map(|part| check_part(part, false, hidden_allowed)));
    let mut hidden = false;
    for rule in checks {
        match rule {
            PartRule::Reserved => return Err(AdapterError::path_reserved(error_path)),
            PartRule::Hidden => hidden = true,
            PartRule::Accept => {}
        }
    }
    if hidden {
        return Err(AdapterError::path_hidden(error_path));
    }
    Ok(())
}

/// The rules of Section 7.5 for the given parts: `path.reserved` with the key `error.path_reserved`
/// or `error.path_hidden`.
pub fn check_not_reserved(relative: &str) -> Result<(), AdapterError> {
    check_parts(relative, false, relative)
}

/// The rules for `.git` and `.panelscribe` only. A restore and a trash restore use this check,
/// because a snapshot can contain hidden files of the user, for example `.gitignore`.
pub fn check_not_reserved_allow_hidden(relative: &str) -> Result<(), AdapterError> {
    check_parts(relative, true, relative)
}

/// Normal form: `/` separators, no `.` parts, no empty parts. `""` is the root.
///
/// The function applies the rules of [`split_relative`] with the rules of this platform. An absolute
/// path, a drive prefix and a `..` part that goes above the root give `path.outside_project`. On
/// Windows, a part with a character that Windows does not accept in a name gives `path.invalid_name`.
/// Thus a caller can join each part of the result to a folder path.
pub fn normalize_relative(relative: &str) -> Result<String, AdapterError> {
    Ok(split_relative(relative, PartRules::CURRENT)?.join("/"))
}

/// The canonical form of a project root.
pub fn canonical_root(root: &Path) -> Result<PathBuf, AdapterError> {
    match fs::canonicalize(root) {
        Ok(real) if real.is_dir() => Ok(real),
        Ok(_) => Err(AdapterError::not_found(&display_path(root))),
        Err(error) if is_missing(&error) => Err(AdapterError::not_found(&display_path(root))),
        Err(error) => Err(AdapterError::from_io(&error, &display_path(root))),
    }
}

/// The parts of `path` below `root`, joined with `/`. `None` if `path` is not below `root`.
pub fn relative_text(root: &Path, path: &Path) -> Option<String> {
    let rest = path.strip_prefix(root).ok()?;
    let parts: Vec<String> = rest
        .components()
        .map(|part| part.as_os_str().to_string_lossy().into_owned())
        .collect();
    Some(parts.join("/"))
}

/// The only way from a frontend path to a file system path (Section 7.5).
///
/// 1. Apply [`check_not_reserved`] to the given path.
/// 2. Call [`resolve_in_project`]. It refuses paths outside the root.
/// 3. Apply the rules again to the canonical result relative to the canonical root.
///    This finds a link in the project that points to `.git` or `.panelscribe`.
pub fn resolve_frontend_path(root: &Path, relative: &str) -> Result<PathBuf, AdapterError> {
    check_not_reserved(relative)?;
    resolve_checked(root, relative, false)
}

/// Resolve a path with the rules for `.git` and `.panelscribe` only (no rule for hidden names).
pub fn resolve_path_allow_hidden(root: &Path, relative: &str) -> Result<PathBuf, AdapterError> {
    check_not_reserved_allow_hidden(relative)?;
    resolve_checked(root, relative, true)
}

fn resolve_checked(
    root: &Path,
    relative: &str,
    hidden_allowed: bool,
) -> Result<PathBuf, AdapterError> {
    let resolved = resolve_in_project(root, relative)?;
    let canonical = canonical_root(root)?;
    let below = relative_text(&canonical, &resolved)
        .ok_or_else(|| AdapterError::outside_project(relative))?;
    check_parts(&below, hidden_allowed, relative)?;
    Ok(resolved)
}

/// Resolve the path of an item without following a link in its last part.
///
/// The function resolves the parent folder with [`resolve_frontend_path`] and adds the last name.
/// Thus a delete of a link moves the link, not its target. Returns the path and the normal relative path.
pub fn resolve_frontend_item(
    root: &Path,
    relative: &str,
) -> Result<(PathBuf, String), AdapterError> {
    check_not_reserved(relative)?;
    let normal = normalize_relative(relative)?;
    let Some((parent, name)) = split_last(&normal) else {
        return Ok((canonical_root(root)?, String::new()));
    };
    let parent_path = resolve_checked(root, parent, false).map_err(|mut error| {
        error.params.insert("path".into(), relative.into());
        error
    })?;
    Ok((parent_path.join(name), normal))
}

/// Split a normal relative path into the parent and the last name. `None` for the root.
pub fn split_last(normal: &str) -> Option<(&str, &str)> {
    if normal.is_empty() {
        return None;
    }
    Some(match normal.rfind('/') {
        Some(index) => (&normal[..index], &normal[index + 1..]),
        None => ("", normal),
    })
}

/// True if the macOS flags mean a file that a sync program keeps only in the cloud.
pub fn flags_mean_placeholder(st_flags: u32) -> bool {
    st_flags & SF_DATALESS != 0
}

/// True if the Windows attributes mean a file that a sync program keeps only in the cloud.
pub fn attributes_mean_placeholder(attributes: u32) -> bool {
    attributes
        & (FILE_ATTRIBUTE_OFFLINE
            | FILE_ATTRIBUTE_RECALL_ON_OPEN
            | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS)
        != 0
}

/// True for a file that a sync program keeps only in the cloud (Section 5.1). Reads no file data.
///
/// - macOS: the flag `SF_DATALESS` (File Provider: iCloud, Dropbox, OneDrive, Google Drive).
/// - Windows: the attributes of OneDrive Files On-Demand and of Dropbox.
/// - Linux: always false.
///
/// CI cannot make such a file. The unit tests examine the flag functions with fixed values.
pub fn is_cloud_placeholder(metadata: &Metadata) -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        flags_mean_placeholder(metadata.st_flags())
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        attributes_mean_placeholder(metadata.file_attributes())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = metadata;
        false
    }
}

/// List the names in a project folder. `""` is the root.
///
/// The names are in the order of UTF-16 code units. Names that are not valid Unicode are not in the list.
/// `Ok(None)` if the path does not exist or is not a folder.
/// The list of the root contains hidden names. A list of a hidden folder gives `path.reserved`.
pub fn list_project_dir(root: &Path, relative: &str) -> Result<Option<Vec<String>>, AdapterError> {
    let path = resolve_frontend_path(root, relative)?;
    let metadata = match fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if is_missing(&error) => return Ok(None),
        Err(error) => return Err(AdapterError::from_io(&error, relative)),
    };
    if !metadata.is_dir() {
        return Ok(None);
    }
    let entries = fs::read_dir(&path).map_err(|error| AdapterError::from_io(&error, relative))?;
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| AdapterError::from_io(&error, relative))?;
        if let Ok(name) = entry.file_name().into_string() {
            names.push(name);
            if names.len() > MAX_LIST_ENTRIES {
                return Err(AdapterError::folder_too_large(
                    relative,
                    MAX_LIST_ENTRIES as i64,
                ));
            }
        }
    }
    names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(Some(names))
}

/// Read a UTF-8 text file in a project and its hash (`read_project_text`).
pub fn read_text_file(root: &Path, relative: &str) -> Result<TextFile, AdapterError> {
    let path = resolve_frontend_path(root, relative)?;
    let bytes = read_regular_file(&path, relative, MAX_TEXT_BYTES)?;
    let content_hash = ContentHash::of_bytes(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| AdapterError::not_utf8(relative))?;
    Ok(TextFile { text, content_hash })
}

/// Read a regular file of `limit` bytes or less. The function never opens a FIFO or a device.
pub fn read_regular_file(path: &Path, relative: &str, limit: u64) -> Result<Vec<u8>, AdapterError> {
    let limit_mib = i64::try_from(limit / (1024 * 1024)).unwrap_or(i64::MAX);
    let metadata = fs::metadata(path).map_err(|error| AdapterError::from_io(&error, relative))?;
    if !metadata.is_file() {
        return Err(AdapterError::not_a_file(relative));
    }
    if metadata.len() > limit {
        return Err(AdapterError::file_too_large(relative, limit_mib));
    }
    let file = File::open(path).map_err(|error| AdapterError::from_io(&error, relative))?;
    // The file can change after the first check. Thus check the open file again.
    let metadata = file
        .metadata()
        .map_err(|error| AdapterError::from_io(&error, relative))?;
    if !metadata.is_file() {
        return Err(AdapterError::not_a_file(relative));
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| AdapterError::from_io(&error, relative))?;
    if bytes.len() as u64 > limit {
        return Err(AdapterError::file_too_large(relative, limit_mib));
    }
    Ok(bytes)
}

/// Read a regular file of `limit` bytes or less without the frontend rules.
/// `Ok(None)` if the file does not exist, is not a regular file, or is too large.
pub fn read_limited(path: &Path, limit: u64) -> io::Result<Option<Vec<u8>>> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if is_missing(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() > limit {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Ok(None);
    }
    Ok(Some(bytes))
}

/// Make sure that `path` is a real folder (Section 5.7).
///
/// If `path` is a symbolic link, a junction or a file, rename it to `<name>-damaged-<time>` in the same
/// folder and make a real folder. The rename moves only the link, not its target.
/// Returns the new path of the item that moved, or `None`.
pub fn ensure_real_folder(
    path: &Path,
    now: crate::clock::Timestamp,
) -> io::Result<Option<PathBuf>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => Ok(None),
        Ok(_) => {
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            let target = path.with_file_name(format!("{name}-damaged-{}", now.to_id_prefix()));
            crate::atomic::rename_with_retry(path, &target)?;
            fs::create_dir(path)?;
            if let Some(parent) = path.parent() {
                crate::atomic::sync_folder(parent)?;
            }
            Ok(Some(target))
        }
        Err(error) if is_missing(&error) => {
            fs::create_dir(path)?;
            if let Some(parent) = path.parent() {
                crate::atomic::sync_folder(parent)?;
            }
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

/// True if the path exists and is a real folder (not a link).
pub fn is_real_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir())
}

/// The path text for the user. On Windows, the function removes the prefix `\\?\` of a canonical path.
pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if cfg!(windows) {
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = text.strip_prefix(r"\\?\")
            && rest.as_bytes().get(1) == Some(&b':')
        {
            return rest.to_owned();
        }
    }
    text.into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("results")).unwrap();
        fs::write(dir.path().join("results/growth.md"), "# Growth\n").unwrap();
        fs::create_dir_all(dir.path().join(".git/hooks")).unwrap();
        fs::write(dir.path().join(".git/config"), "[core]\n").unwrap();
        fs::create_dir_all(dir.path().join(".panelscribe/history")).unwrap();
        dir
    }

    fn key(result: Result<(), AdapterError>) -> String {
        let error = result.unwrap_err();
        assert_eq!(error.code, ErrorCode::PathReserved);
        error.message_key
    }

    #[test]
    fn git_parts_are_reserved_at_each_level_and_with_each_spelling() {
        for path in [
            ".git/config",
            ".GIT/HEAD",
            "sub/.git/x",
            ".git./config",
            ".git /config",
            "GIT~1/config",
            "a\\Git~12\\x",
            ".git::$INDEX_ALLOCATION/config",
            "a/../.git/config",
            ".git",
            ".g\u{200c}it/hooks/post-checkout",
            ".panel\u{feff}scribe/history/HEAD",
        ] {
            assert_eq!(
                key(check_not_reserved(path)),
                "error.path_reserved",
                "{path}"
            );
        }
    }

    #[test]
    fn panelscribe_folder_is_reserved_only_at_the_root() {
        for path in [
            ".panelscribe/history/HEAD",
            ".Panelscribe/x",
            "PANELS~1/x",
            "./.panelscribe/x",
            "a/../.panelscribe",
        ] {
            assert_eq!(
                key(check_not_reserved(path)),
                "error.path_reserved",
                "{path}"
            );
        }
        assert_eq!(
            key(check_not_reserved("results/.panelscribe/x")),
            "error.path_hidden"
        );
        assert!(check_not_reserved("results/panels~1/x").is_ok());
    }

    #[test]
    fn hidden_parts_are_refused_with_their_own_key() {
        for path in [".vscode/tasks.json", ".envrc", "results/.hidden.md"] {
            assert_eq!(key(check_not_reserved(path)), "error.path_hidden", "{path}");
            assert!(check_not_reserved_allow_hidden(path).is_ok(), "{path}");
        }
        assert!(check_not_reserved_allow_hidden(".git/hooks/x").is_err());
    }

    #[test]
    fn normal_paths_are_accepted() {
        for path in [
            "",
            "results/growth.md",
            "results\\growth.md",
            "./a//b",
            "gitx/a",
            "git~/a",
            "git~a/b",
            "a..b",
        ] {
            assert!(check_not_reserved(path).is_ok(), "{path}");
        }
    }

    #[test]
    fn normal_form_has_slashes_and_no_dot_parts() {
        assert_eq!(normalize_relative("./a\\b//c/").unwrap(), "a/b/c");
        assert_eq!(normalize_relative("a/../b").unwrap(), "b");
        assert_eq!(normalize_relative("").unwrap(), "");
        assert_eq!(
            normalize_relative("../x").unwrap_err().code,
            ErrorCode::PathOutsideProject
        );
        assert_eq!(
            normalize_relative("/x").unwrap_err().code,
            ErrorCode::PathOutsideProject
        );
        // On Windows, a join with a drive-relative path such as `C:x` replaces the full path. Thus the
        // normal form refuses a drive prefix, as `resolve_in_project` does.
        for path in ["C:x", "d:/x", "c:"] {
            assert_eq!(
                normalize_relative(path).unwrap_err().code,
                ErrorCode::PathOutsideProject,
                "{path}"
            );
        }
        // A name with a colon later in the path is a Windows name problem. Only Windows refuses it here.
        let colon = normalize_relative("notes/C:x");
        if cfg!(windows) {
            assert_eq!(colon.unwrap_err().code, ErrorCode::PathInvalidName);
        } else {
            assert_eq!(colon.unwrap(), "notes/C:x");
        }
    }

    #[test]
    fn item_path_of_a_drive_relative_name_is_refused() {
        let dir = project();
        for path in ["C:x", "D:secret.txt"] {
            assert_eq!(
                resolve_frontend_item(dir.path(), path).unwrap_err().code,
                ErrorCode::PathOutsideProject,
                "{path}"
            );
        }
    }

    #[test]
    fn frontend_paths_resolve_inside_the_root() {
        let dir = project();
        let root = fs::canonicalize(dir.path()).unwrap();
        assert_eq!(
            resolve_frontend_path(dir.path(), "results/growth.md").unwrap(),
            root.join("results/growth.md")
        );
        assert_eq!(
            resolve_frontend_path(dir.path(), "../x").unwrap_err().code,
            ErrorCode::PathOutsideProject
        );
        assert_eq!(
            resolve_frontend_path(dir.path(), ".git/config")
                .unwrap_err()
                .code,
            ErrorCode::PathReserved
        );
    }

    #[cfg(unix)]
    #[test]
    fn link_to_the_git_folder_is_refused_by_the_canonical_check() {
        let dir = project();
        std::os::unix::fs::symlink(dir.path().join(".git"), dir.path().join("notes")).unwrap();
        std::os::unix::fs::symlink(".panelscribe", dir.path().join("store")).unwrap();
        for path in [
            "notes/config",
            "notes/hooks/post-checkout",
            "notes",
            "store/x",
        ] {
            let error = resolve_frontend_path(dir.path(), path).unwrap_err();
            assert_eq!(error.code, ErrorCode::PathReserved, "{path}");
            assert_eq!(error.params["path"], path.into());
        }
    }

    #[test]
    fn item_path_keeps_the_last_name() {
        let dir = project();
        let root = fs::canonicalize(dir.path()).unwrap();
        let (path, normal) = resolve_frontend_item(dir.path(), "results\\growth.md").unwrap();
        assert_eq!(path, root.join("results").join("growth.md"));
        assert_eq!(normal, "results/growth.md");
        let (path, normal) = resolve_frontend_item(dir.path(), "").unwrap();
        assert_eq!(path, root);
        assert_eq!(normal, "");
    }

    #[cfg(unix)]
    #[test]
    fn item_path_of_a_link_is_the_link() {
        let dir = project();
        let root = fs::canonicalize(dir.path()).unwrap();
        std::os::unix::fs::symlink(dir.path().join("results"), dir.path().join("alias")).unwrap();
        let (path, _) = resolve_frontend_item(dir.path(), "alias").unwrap();
        assert_eq!(path, root.join("alias"));
    }

    #[test]
    fn placeholder_flags_and_attributes() {
        assert!(flags_mean_placeholder(SF_DATALESS));
        assert!(flags_mean_placeholder(SF_DATALESS | 0x20));
        assert!(!flags_mean_placeholder(0));
        assert!(!flags_mean_placeholder(0x20));
        for attribute in [
            FILE_ATTRIBUTE_OFFLINE,
            FILE_ATTRIBUTE_RECALL_ON_OPEN,
            FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS,
            FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | 0x20,
        ] {
            assert!(attributes_mean_placeholder(attribute), "{attribute:#x}");
        }
        // FILE_ATTRIBUTE_ARCHIVE, FILE_ATTRIBUTE_NORMAL and FILE_ATTRIBUTE_PINNED.
        for attribute in [0x20, 0x80, 0x8_0000, 0] {
            assert!(!attributes_mean_placeholder(attribute), "{attribute:#x}");
        }
        let dir = project();
        let metadata = fs::metadata(dir.path().join("results/growth.md")).unwrap();
        assert!(!is_cloud_placeholder(&metadata));
    }

    #[test]
    fn root_list_is_sorted_and_shows_hidden_names() {
        let dir = project();
        fs::write(dir.path().join("b.md"), "").unwrap();
        // On macOS (APFS, default) and on Windows (NTFS), "B.md" and "b.md" are the same file.
        // There, the list has only "b.md". On Linux, the list has the two names.
        let case_sensitive = !dir.path().join("B.md").exists();
        if case_sensitive {
            fs::write(dir.path().join("B.md"), "").unwrap();
        }
        fs::write(dir.path().join("\u{e9}.md"), "").unwrap();
        fs::write(dir.path().join("\u{1f600}.md"), "").unwrap();
        fs::write(dir.path().join("\u{ff61}.md"), "").unwrap();
        let names = list_project_dir(dir.path(), "").unwrap().unwrap();
        // UTF-16 order: a character above U+FFFF (a surrogate pair, 0xD83D) comes before U+FF61.
        let mut expected = vec![".git", ".panelscribe"];
        if case_sensitive {
            expected.push("B.md");
        }
        expected.extend([
            "b.md",
            "results",
            "\u{e9}.md",
            "\u{1f600}.md",
            "\u{ff61}.md",
        ]);
        assert_eq!(names, expected);
    }

    #[test]
    fn list_gives_none_for_a_file_and_a_missing_path() {
        let dir = project();
        assert_eq!(
            list_project_dir(dir.path(), "results/growth.md").unwrap(),
            None
        );
        assert_eq!(list_project_dir(dir.path(), "missing").unwrap(), None);
        assert_eq!(
            list_project_dir(dir.path(), "results").unwrap().unwrap(),
            ["growth.md"]
        );
    }

    #[test]
    fn list_of_a_reserved_or_hidden_folder_is_refused() {
        let dir = project();
        fs::create_dir(dir.path().join(".vscode")).unwrap();
        for path in [".git", ".git/hooks", ".panelscribe", ".PANELSCRIBE/history"] {
            assert_eq!(
                list_project_dir(dir.path(), path).unwrap_err().message_key,
                "error.path_reserved",
                "{path}"
            );
        }
        assert_eq!(
            list_project_dir(dir.path(), ".vscode")
                .unwrap_err()
                .message_key,
            "error.path_hidden"
        );
    }

    #[test]
    fn list_of_a_large_folder_is_refused() {
        let dir = project();
        let big = dir.path().join("big");
        fs::create_dir(&big).unwrap();
        for index in 0..=MAX_LIST_ENTRIES {
            File::create(big.join(format!("{index}"))).unwrap();
        }
        let error = list_project_dir(dir.path(), "big").unwrap_err();
        assert_eq!(error.message_key, "error.folder_too_large");
        assert_eq!(error.params["limit"], 20_000.into());
    }

    #[cfg(unix)]
    #[test]
    fn names_that_are_not_unicode_are_not_in_the_list() {
        use std::os::unix::ffi::OsStrExt;
        let dir = project();
        let name = std::ffi::OsStr::from_bytes(b"caf\xe9.md");
        if File::create(dir.path().join("results").join(name)).is_err() {
            // Some file systems (for example on macOS) refuse such names. Then there is nothing to test.
            return;
        }
        assert_eq!(
            list_project_dir(dir.path(), "results").unwrap().unwrap(),
            ["growth.md"]
        );
    }

    #[test]
    fn text_read_gives_the_hash_of_the_bytes() {
        let dir = project();
        let file = read_text_file(dir.path(), "results/growth.md").unwrap();
        assert_eq!(file.text, "# Growth\n");
        assert_eq!(file.content_hash, ContentHash::of_bytes(b"# Growth\n"));
        assert_eq!(
            read_text_file(dir.path(), ".git/config").unwrap_err().code,
            ErrorCode::PathReserved
        );
        assert_eq!(
            read_text_file(dir.path(), "results")
                .unwrap_err()
                .message_key,
            "error.not_a_file"
        );
    }

    #[test]
    fn real_folder_check_makes_a_missing_folder() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("trash");
        let now = crate::clock::Timestamp::from_millis(0);
        assert_eq!(ensure_real_folder(&path, now).unwrap(), None);
        assert!(is_real_folder(&path));
        assert_eq!(ensure_real_folder(&path, now).unwrap(), None);
        let file = dir.path().join("restored");
        fs::write(&file, "x").unwrap();
        let moved = ensure_real_folder(&file, now).unwrap().unwrap();
        assert!(moved.ends_with("restored-damaged-19700101-000000-000"));
        assert!(is_real_folder(&file));
    }

    #[cfg(unix)]
    #[test]
    fn real_folder_check_moves_a_link_and_not_its_target() {
        let dir = project();
        let link = dir.path().join(".panelscribe/history-link");
        std::os::unix::fs::symlink(dir.path().join(".git"), &link).unwrap();
        let now = crate::clock::Timestamp::from_millis(0);
        let moved = ensure_real_folder(&link, now).unwrap().unwrap();
        assert!(
            fs::symlink_metadata(&moved)
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert!(is_real_folder(&link));
        assert!(dir.path().join(".git/config").exists());
    }

    #[test]
    fn display_path_has_no_verbatim_prefix() {
        let path = PathBuf::from("/home/ada/paper");
        assert_eq!(display_path(&path), "/home/ada/paper");
        if cfg!(windows) {
            assert_eq!(
                display_path(Path::new(r"\\?\C:\Users\Ada")),
                r"C:\Users\Ada"
            );
            assert_eq!(
                display_path(Path::new(r"\\?\UNC\server\share")),
                r"\\server\share"
            );
        }
    }
}
