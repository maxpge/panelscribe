//! Resolution of paths inside a project folder.
//!
//! All file access from the UI goes through [`resolve_in_project`].
//! The function refuses each path that goes outside the project root.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use crate::errors::AdapterError;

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
/// Both `/` and `\` are separators on all platforms. Thus a project gives the same result on all platforms.
///
/// The returned path starts with the canonical root. Each part of the path that exists is canonical.
/// Parts that do not exist yet (for example a new file) come after the canonical part.
///
/// If the root does not exist, the error code is `path.not_found` with the root as `path`.
///
/// Limit: another process can change a symbolic link after the check. The check does not prevent this.
pub fn resolve_in_project(root: &Path, relative: &str) -> Result<PathBuf, AdapterError> {
    let parts = relative_parts(relative)?;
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
fn relative_parts(relative: &str) -> Result<Vec<&str>, AdapterError> {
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
                // The platform must read the part as one normal name.
                // On Windows, for example, "C:" in the middle of a path is a drive prefix.
                let mut components = Path::new(part).components();
                let one_normal_part = matches!(components.next(), Some(Component::Normal(_)))
                    && components.next().is_none();
                if !one_normal_part {
                    return Err(outside());
                }
                parts.push(part);
            }
        }
    }
    Ok(parts)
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
