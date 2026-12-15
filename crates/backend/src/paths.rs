//! Resolution of paths inside a project folder.
//!
//! All file access from the UI goes through [`resolve_in_project`].
//! The function refuses each path that goes outside the project root.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use crate::errors::AdapterError;
use crate::names::{NameProblem, invalid_character, name_error};

/// The name rules that the resolution applies to each part before it reads the disk.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PartRules {
    /// Linux and macOS. The resolution splits each path at `/` and at `\`, on all platforms. Thus a
    /// part never contains these two characters. Each other character, except the null character, can
    /// be in a part.
    Unix,
    /// Windows. A part with a character that Windows does not accept in a name gives
    /// `path.invalid_name`. No file on Windows has such a name. Without this rule, Windows reads
    /// `a:b.md` as a drive-relative path and `a.md:x` as an NTFS stream of `a.md`.
    Windows,
}

impl PartRules {
    /// The rules of the platform of this build.
    pub const CURRENT: PartRules = if cfg!(windows) {
        PartRules::Windows
    } else {
        PartRules::Unix
    };
}

/// Resolve a relative path in a project. Return an absolute path inside the project root.
///
/// The function refuses these paths with the code `path.outside_project`:
/// - absolute paths, for example `/etc/passwd` or `\temp`,
/// - Windows drive prefixes, for example `C:\x` or `C:x`,
/// - Windows UNC and device prefixes, for example `\\server\share` or `\\?\C:\x`,
/// - `..` parts that go above the root,
/// - symbolic links that point outside the root,
/// - symbolic links whose target does not exist (the function cannot examine the target).
///
/// On Windows, a part with a character from `<>:"|?*` or a control character gives `path.invalid_name`
/// (see [`PartRules::Windows`]). Linux and macOS accept these characters in a name. There, the session
/// applies the Windows name rules to a new name after the resolution. Thus a new name such as
/// `notes/a:b.md` gives `path.invalid_name` on all platforms.
///
/// Both `/` and `\` are separators on all platforms. Thus a project gives the same result on all platforms.
///
/// The returned path starts with the canonical root. Each part of the path that exists is canonical.
/// Parts that do not exist yet (for example a new file) come after the canonical part.
///
/// If the root does not exist, the error code is `path.not_found` with the root as `path`.
///
/// Limit: another process can change a symbolic link after the check. The check does not prevent this.
pub fn resolve_in_project(root: &Path, relative: &str) -> Result<PathBuf, AdapterError> {
    let parts = split_relative(relative, PartRules::CURRENT)?;
    let canonical_root = canonical_root(root)?;

    let mut candidate = canonical_root.clone();
    candidate.extend(&parts);

    match fs::canonicalize(&candidate) {
        Ok(real) => {
            if real.starts_with(&canonical_root) {
                Ok(real)
            } else {
                Err(AdapterError::outside_project(relative))
            }
        }
        Err(error) if is_missing(&error) => {
            resolve_missing(&canonical_root, candidate, parts.len(), relative)
        }
        Err(_) => Err(AdapterError::io_failed(relative)),
    }
}

/// Split the relative path into normal parts. Remove `.` parts. Apply `..` parts.
///
/// The function examines the parts in their sequence. The first problem gives the error:
/// `path.outside_project` for an absolute path, a drive prefix or a `..` part above the root, and the
/// error of `check_normal_part` for a part. Each returned part is safe to join to a folder path.
pub fn split_relative(relative: &str, rules: PartRules) -> Result<Vec<&str>, AdapterError> {
    let outside = || AdapterError::outside_project(relative);

    // An absolute path, a UNC path or a device path starts with a separator.
    if relative.starts_with(['/', '\\']) {
        return Err(outside());
    }
    // A Windows drive prefix: a letter and a colon, for example "C:" or "c:notes.md".
    let bytes = relative.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(outside());
    }

    let mut parts: Vec<&str> = Vec::new();
    for part in relative.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                if parts.pop().is_none() {
                    return Err(outside());
                }
            }
            _ => {
                check_normal_part(relative, part, rules)?;
                parts.push(part);
            }
        }
    }
    Ok(parts)
}

/// Check one normal part of `relative` (not empty, not `.` and not `..`).
///
/// 1. With [`PartRules::Windows`], a character that Windows does not accept in a name gives
///    `path.invalid_name`. This rule comes first: such a part is a bad name, not a path outside.
/// 2. The platform must read the part as one normal name, else `path.outside_project`. On Windows,
///    for example, `C:` in the middle of a path is a drive prefix, and a join with it replaces the
///    full path. Rule 1 refuses such a part on Windows before this rule.
fn check_normal_part(relative: &str, part: &str, rules: PartRules) -> Result<(), AdapterError> {
    if rules == PartRules::Windows
        && let Some(character) = invalid_character(part)
    {
        return Err(name_error(
            relative,
            part,
            &NameProblem::InvalidCharacter(character),
        ));
    }
    let mut components = Path::new(part).components();
    let one_normal_part =
        matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none();
    if !one_normal_part {
        return Err(AdapterError::outside_project(relative));
    }
    Ok(())
}

/// Canonicalize the project root. The root must be a folder.
fn canonical_root(root: &Path) -> Result<PathBuf, AdapterError> {
    match fs::canonicalize(root) {
        Ok(real) if real.is_dir() => Ok(real),
        Ok(_) => Err(AdapterError::for_os_path(
            crate::ErrorCode::PathNotFound,
            root,
        )),
        Err(error) if is_missing(&error) => Err(AdapterError::for_os_path(
            crate::ErrorCode::PathNotFound,
            root,
        )),
        Err(_) => Err(AdapterError::for_os_path(crate::ErrorCode::IoFailed, root)),
    }
}

/// Resolve a path whose last parts do not exist.
///
/// Find the deepest part that exists. Canonicalize it and compare it with the root.
/// Then add the parts that do not exist.
fn resolve_missing(
    canonical_root: &Path,
    candidate: PathBuf,
    part_count: usize,
    relative: &str,
) -> Result<PathBuf, AdapterError> {
    let mut existing = candidate;
    let mut missing: Vec<OsString> = Vec::new();

    // Do not go above the root. The root exists, so the loop stops at the root or before it.
    while missing.len() < part_count {
        match fs::symlink_metadata(&existing) {
            Ok(_) => break,
            Err(error) if is_missing(&error) => {
                let Some(name) = existing.file_name() else {
                    return Err(AdapterError::io_failed(relative));
                };
                missing.push(name.to_owned());
                existing.pop();
            }
            Err(_) => return Err(AdapterError::io_failed(relative)),
        }
    }

    // The deepest part exists. If it is a symbolic link with a missing target,
    // canonicalize fails and the function refuses the path.
    let real = fs::canonicalize(&existing).map_err(|_| AdapterError::outside_project(relative))?;
    if !real.starts_with(canonical_root) {
        return Err(AdapterError::outside_project(relative));
    }
    let mut resolved = real;
    resolved.extend(missing.iter().rev());
    Ok(resolved)
}

/// Return true if the error means that a part of the path does not exist.
pub(crate) fn is_missing(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("results")).unwrap();
        fs::write(dir.path().join("results/growth.md"), "# Growth\n").unwrap();
        dir
    }

    fn canonical(path: &Path) -> PathBuf {
        fs::canonicalize(path).unwrap()
    }

    fn assert_outside(root: &Path, relative: &str) {
        let error = resolve_in_project(root, relative).unwrap_err();
        assert_eq!(
            error.code,
            ErrorCode::PathOutsideProject,
            "path {relative:?}"
        );
        assert_eq!(error.message_key, "error.path_outside_project");
        assert_eq!(error.params.get("path"), Some(&relative.into()));
    }

    #[test]
    fn existing_file_resolves_to_its_canonical_path() {
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "results/growth.md").unwrap();
        assert_eq!(resolved, canonical(&dir.path().join("results/growth.md")));
    }

    #[test]
    fn new_file_resolves_inside_the_root() {
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "results/new.md").unwrap();
        assert_eq!(
            resolved,
            canonical(dir.path()).join("results").join("new.md")
        );
        let nested = resolve_in_project(dir.path(), "a/b/c.md").unwrap();
        assert_eq!(
            nested,
            canonical(dir.path()).join("a").join("b").join("c.md")
        );
    }

    #[test]
    fn dot_parts_and_double_separators_are_removed() {
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "./results//./growth.md").unwrap();
        assert_eq!(resolved, canonical(&dir.path().join("results/growth.md")));
    }

    #[test]
    fn empty_path_resolves_to_the_root() {
        let dir = project();
        assert_eq!(
            resolve_in_project(dir.path(), "").unwrap(),
            canonical(dir.path())
        );
        assert_eq!(
            resolve_in_project(dir.path(), ".").unwrap(),
            canonical(dir.path())
        );
    }

    #[test]
    fn backslash_is_a_separator() {
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "results\\growth.md").unwrap();
        assert_eq!(resolved, canonical(&dir.path().join("results/growth.md")));
    }

    #[test]
    fn parent_part_inside_the_root_is_accepted() {
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "results/../results/growth.md").unwrap();
        assert_eq!(resolved, canonical(&dir.path().join("results/growth.md")));
    }

    #[test]
    fn parent_part_that_leaves_the_root_is_refused() {
        let dir = project();
        for relative in [
            "..",
            "../x",
            "results/../../x",
            "a/b/../../../x",
            "..\\x",
            "a\\..\\..\\x",
        ] {
            assert_outside(dir.path(), relative);
        }
    }

    #[test]
    fn absolute_paths_are_refused() {
        let dir = project();
        for relative in ["/etc/passwd", "/", "\\temp\\x", "\\"] {
            assert_outside(dir.path(), relative);
        }
        // The function also refuses an absolute path of the current platform.
        let absolute = dir.path().join("results/growth.md");
        assert_outside(dir.path(), absolute.to_str().unwrap());
    }

    #[test]
    fn windows_drive_prefixes_are_refused() {
        let dir = project();
        for relative in ["C:\\Windows\\win.ini", "C:x", "c:/x", "z:", "D:"] {
            assert_outside(dir.path(), relative);
        }
    }

    #[test]
    fn windows_unc_and_device_prefixes_are_refused() {
        let dir = project();
        for relative in [
            "\\\\server\\share\\x",
            "//server/share/x",
            "\\\\?\\C:\\x",
            "\\\\.\\COM1",
            "//?/C:/x",
        ] {
            assert_outside(dir.path(), relative);
        }
    }

    /// The Windows rules on all platforms: a bad name gives the name error, not the outside error.
    #[test]
    fn windows_rules_give_the_name_error_before_the_outside_error() {
        for (relative, name, character) in [
            // Windows reads these parts as drive-relative paths.
            ("notes/a:b.md", "a:b.md", ":"),
            ("notes/C:/x.md", "C:", ":"),
            ("notes\\C:x", "C:x", ":"),
            // Windows reads this part as an NTFS stream of `a.md`.
            ("notes/a.md:x", "a.md:x", ":"),
            ("notes/a?.md", "a?.md", "?"),
            ("a*/b.md", "a*", "*"),
            ("notes/a\u{1}.md", "a\u{1}.md", "U+0001"),
        ] {
            let error = split_relative(relative, PartRules::Windows).unwrap_err();
            assert_eq!(error.code, ErrorCode::PathInvalidName, "{relative}");
            assert_eq!(error.message_key, "error.name_invalid_character");
            assert_eq!(error.params["path"], relative.into());
            assert_eq!(error.params["name"], name.into());
            assert_eq!(error.params["character"], character.into());
        }
        // The check does not change the outside rules. The first problem in the path gives the error.
        for relative in ["C:x", "c:/x", "../a:b.md", "/a:b.md", "notes/../../a:b.md"] {
            assert_eq!(
                split_relative(relative, PartRules::Windows)
                    .unwrap_err()
                    .code,
                ErrorCode::PathOutsideProject,
                "{relative}"
            );
        }
        assert_eq!(
            split_relative("ab:c.md/../../x", PartRules::Windows)
                .unwrap_err()
                .code,
            ErrorCode::PathInvalidName
        );
        assert_eq!(
            split_relative("./notes//a.md", PartRules::Windows).unwrap(),
            vec!["notes", "a.md"]
        );
    }

    /// Linux and macOS accept these characters in a name. A drive prefix at the start stays outside.
    #[cfg(not(windows))]
    #[test]
    fn unix_rules_accept_the_windows_characters() {
        assert_eq!(
            split_relative("notes/a:b.md", PartRules::Unix).unwrap(),
            vec!["notes", "a:b.md"]
        );
        assert_eq!(
            split_relative("notes/C:x/a?.md", PartRules::Unix).unwrap(),
            vec!["notes", "C:x", "a?.md"]
        );
        assert_eq!(
            split_relative("C:x", PartRules::Unix).unwrap_err().code,
            ErrorCode::PathOutsideProject
        );
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "results/a:b.md").unwrap();
        assert_eq!(
            resolved,
            canonical(dir.path()).join("results").join("a:b.md")
        );
    }

    /// The resolution on Windows gives the name error for a part that is a drive-relative path or a
    /// stream name. Before the name rule, `notes/a:b.md` gave `path.outside_project` on Windows.
    #[cfg(windows)]
    #[test]
    fn windows_resolution_gives_the_name_error() {
        let dir = project();
        for relative in ["results/a:b.md", "results/growth.md:x", "results/C:"] {
            let error = resolve_in_project(dir.path(), relative).unwrap_err();
            assert_eq!(error.code, ErrorCode::PathInvalidName, "{relative}");
            assert_eq!(error.message_key, "error.name_invalid_character");
        }
    }

    #[test]
    fn missing_root_gives_not_found() {
        let dir = project();
        let root = dir.path().join("missing");
        let error = resolve_in_project(&root, "a.md").unwrap_err();
        assert_eq!(error.code, ErrorCode::PathNotFound);
        assert_eq!(
            error.params.get("path"),
            Some(&root.to_string_lossy().as_ref().into())
        );
    }

    #[test]
    fn file_as_root_gives_not_found() {
        let dir = project();
        let root = dir.path().join("results/growth.md");
        let error = resolve_in_project(&root, "a.md").unwrap_err();
        assert_eq!(error.code, ErrorCode::PathNotFound);
    }

    #[test]
    fn path_below_a_file_resolves_but_does_not_exist() {
        let dir = project();
        let resolved = resolve_in_project(dir.path(), "results/growth.md/x").unwrap();
        assert!(resolved.starts_with(canonical(dir.path())));
        assert!(!resolved.exists());
    }

    #[cfg(unix)]
    mod symlinks {
        use super::*;
        use std::os::unix::fs::symlink;

        #[test]
        fn link_to_a_folder_outside_is_refused() {
            let dir = project();
            let outside = tempfile::tempdir().unwrap();
            fs::write(outside.path().join("secret.txt"), "secret").unwrap();
            symlink(outside.path(), dir.path().join("link")).unwrap();
            assert_outside(dir.path(), "link");
            assert_outside(dir.path(), "link/secret.txt");
            assert_outside(dir.path(), "link/new.txt");
            assert_outside(dir.path(), "link/a/b/new.txt");
        }

        #[test]
        fn link_to_a_file_outside_is_refused() {
            let dir = project();
            let outside = tempfile::tempdir().unwrap();
            let secret = outside.path().join("secret.txt");
            fs::write(&secret, "secret").unwrap();
            symlink(&secret, dir.path().join("results/linked.md")).unwrap();
            assert_outside(dir.path(), "results/linked.md");
        }

        #[test]
        fn relative_link_that_climbs_out_is_refused() {
            let dir = project();
            symlink("../..", dir.path().join("results/up")).unwrap();
            assert_outside(dir.path(), "results/up");
            assert_outside(dir.path(), "results/up/x.md");
        }

        #[test]
        fn link_inside_the_root_is_accepted() {
            let dir = project();
            symlink(dir.path().join("results"), dir.path().join("alias")).unwrap();
            let resolved = resolve_in_project(dir.path(), "alias/growth.md").unwrap();
            assert_eq!(resolved, canonical(&dir.path().join("results/growth.md")));
            let new_file = resolve_in_project(dir.path(), "alias/new.md").unwrap();
            assert_eq!(
                new_file,
                canonical(dir.path()).join("results").join("new.md")
            );
        }

        #[test]
        fn link_with_a_missing_target_is_refused() {
            let dir = project();
            let outside = tempfile::tempdir().unwrap();
            symlink(
                outside.path().join("missing.txt"),
                dir.path().join("dangling"),
            )
            .unwrap();
            assert_outside(dir.path(), "dangling");
            assert_outside(dir.path(), "dangling/x.md");
        }

        #[test]
        fn root_that_is_a_link_is_accepted() {
            let dir = project();
            let holder = tempfile::tempdir().unwrap();
            let root_link = holder.path().join("project-link");
            symlink(dir.path(), &root_link).unwrap();
            let resolved = resolve_in_project(&root_link, "results/growth.md").unwrap();
            assert_eq!(resolved, canonical(&dir.path().join("results/growth.md")));
        }
    }
}
