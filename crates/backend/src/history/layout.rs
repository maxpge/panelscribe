//! The layout check of a history store (`docs/M1-DESIGN.md`, Section 5.7).
//!
//! A store can come from a different person through a sync program. Some Git files send reads or
//! writes to a different repository. The check refuses a store with such files, and a store with a
//! link in `objects/` or `refs/`. It reads only metadata and folder lists. It never follows a link.

use std::fs;
use std::path::{Path, PathBuf};

/// The fixed content of the `config` file of a store.
pub const STORE_CONFIG: &str = "[core]\n\trepositoryformatversion = 0\n\tbare = true\n\tfilemode = false\n\tlogallrefupdates = false\n";

/// The content of `HEAD` in a new store. The branch does not exist.
pub const STORE_HEAD: &str = "ref: refs/heads/main\n";

/// The largest number of items that the check examines. The check refuses a larger store.
const MAX_ITEMS: usize = 5_000_000;

/// The reason why the check refuses a store.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LayoutProblem {
    /// The path must be a folder, but it is a different item.
    NotAFolder(PathBuf),
    /// The path is a symbolic link or a junction.
    Link(PathBuf),
    /// The path must not exist.
    Forbidden(PathBuf),
}

impl LayoutProblem {
    /// The path of the problem.
    pub fn path(&self) -> &Path {
        match self {
            LayoutProblem::NotAFolder(path)
            | LayoutProblem::Link(path)
            | LayoutProblem::Forbidden(path) => path,
        }
    }
}

impl std::fmt::Display for LayoutProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LayoutProblem::NotAFolder(path) => write!(f, "not a folder: {}", path.display()),
            LayoutProblem::Link(path) => write!(f, "link: {}", path.display()),
            LayoutProblem::Forbidden(path) => write!(f, "forbidden item: {}", path.display()),
        }
    }
}

/// The kind of an item. `None` if it does not exist.
fn kind_of(path: &Path) -> Result<Option<fs::FileType>, LayoutProblem> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(metadata.file_type())),
        Err(error) if crate::paths::is_missing(&error) => Ok(None),
        // The check does not trust an item that it cannot read.
        Err(_) => Err(LayoutProblem::Forbidden(path.to_path_buf())),
    }
}

/// True for a symbolic link. On Windows, `is_symlink` is also true for a junction.
fn is_link(kind: &fs::FileType) -> bool {
    kind.is_symlink()
}

/// Refuse a store that can send reads or writes to a different location. A store folder that does
/// not exist passes: the caller makes a new store.
pub fn check_store_layout(dir: &Path) -> Result<(), LayoutProblem> {
    let Some(kind) = kind_of(dir)? else {
        return Ok(());
    };
    if is_link(&kind) {
        return Err(LayoutProblem::Link(dir.to_path_buf()));
    }
    if !kind.is_dir() {
        return Err(LayoutProblem::NotAFolder(dir.to_path_buf()));
    }
    for name in [
        "commondir",
        "gitdir",
        "worktrees",
        "objects/info/alternates",
        "objects/info/http-alternates",
    ] {
        let path = dir.join(name);
        if kind_of(&path)?.is_some() {
            return Err(LayoutProblem::Forbidden(path));
        }
    }
    // `HEAD`, `config` and `packed-refs` must not be links. A ref removal rewrites `packed-refs`,
    // and a link would send that write to a different location.
    for name in ["HEAD", "config", "packed-refs"] {
        let path = dir.join(name);
        if let Some(kind) = kind_of(&path)? {
            if is_link(&kind) {
                return Err(LayoutProblem::Link(path));
            }
            if kind.is_dir() {
                return Err(LayoutProblem::Forbidden(path));
            }
        }
    }
    let mut count = 0usize;
    for top in ["objects", "refs"] {
        let path = dir.join(top);
        match kind_of(&path)? {
            None => continue,
            Some(kind) if is_link(&kind) => return Err(LayoutProblem::Link(path)),
            Some(kind) if !kind.is_dir() => return Err(LayoutProblem::NotAFolder(path)),
            Some(_) => {}
        }
        let mut folders = vec![path];
        while let Some(folder) = folders.pop() {
            let items =
                fs::read_dir(&folder).map_err(|_| LayoutProblem::Forbidden(folder.clone()))?;
            for item in items {
                let item = item.map_err(|_| LayoutProblem::Forbidden(folder.clone()))?;
                count += 1;
                if count > MAX_ITEMS {
                    return Err(LayoutProblem::Forbidden(folder.clone()));
                }
                let child = item.path();
                let kind = item
                    .file_type()
                    .map_err(|_| LayoutProblem::Forbidden(child.clone()))?;
                if is_link(&kind) {
                    return Err(LayoutProblem::Link(child));
                }
                if kind.is_dir() {
                    folders.push(child);
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_store(dir: &Path) {
        for folder in ["objects/info", "objects/pack", "objects/ab", "refs/heads"] {
            fs::create_dir_all(dir.join(folder)).unwrap();
        }
        fs::write(dir.join("HEAD"), STORE_HEAD).unwrap();
        fs::write(dir.join("config"), STORE_CONFIG).unwrap();
        fs::write(dir.join("objects/ab/cdef"), "x").unwrap();
    }

    #[test]
    fn a_normal_store_passes() {
        let temp = tempfile::tempdir().unwrap();
        let store = temp.path().join("history");
        assert_eq!(check_store_layout(&store), Ok(()));
        make_store(&store);
        assert_eq!(check_store_layout(&store), Ok(()));
    }

    #[test]
    fn forbidden_files_are_refused() {
        for name in [
            "commondir",
            "gitdir",
            "objects/info/alternates",
            "objects/info/http-alternates",
        ] {
            let temp = tempfile::tempdir().unwrap();
            let store = temp.path().join("history");
            make_store(&store);
            fs::write(store.join(name), "../../.git").unwrap();
            assert_eq!(
                check_store_layout(&store),
                Err(LayoutProblem::Forbidden(store.join(name))),
                "{name}"
            );
        }
        let temp = tempfile::tempdir().unwrap();
        let store = temp.path().join("history");
        make_store(&store);
        fs::create_dir(store.join("worktrees")).unwrap();
        assert!(matches!(
            check_store_layout(&store),
            Err(LayoutProblem::Forbidden(_))
        ));
    }

    #[test]
    fn a_file_in_place_of_the_store_is_refused() {
        let temp = tempfile::tempdir().unwrap();
        let store = temp.path().join("history");
        fs::write(&store, "x").unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::NotAFolder(store.clone()))
        );
        let temp = tempfile::tempdir().unwrap();
        let store = temp.path().join("history");
        fs::create_dir(&store).unwrap();
        fs::write(store.join("objects"), "x").unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::NotAFolder(store.join("objects")))
        );
    }

    #[cfg(unix)]
    #[test]
    fn links_are_refused() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let outside = temp.path().join("outside");
        fs::create_dir_all(outside.join("objects")).unwrap();

        // The store folder is a link.
        let store = temp.path().join("history");
        symlink(&outside, &store).unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::Link(store.clone()))
        );

        // A linked objects folder.
        let store = temp.path().join("history2");
        make_store(&store);
        fs::remove_dir_all(store.join("objects")).unwrap();
        symlink(outside.join("objects"), store.join("objects")).unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::Link(store.join("objects")))
        );

        // A linked fan-out folder.
        let store = temp.path().join("history3");
        make_store(&store);
        symlink(&outside, store.join("objects/cd")).unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::Link(store.join("objects/cd")))
        );

        // A linked file below refs.
        let store = temp.path().join("history4");
        make_store(&store);
        fs::write(outside.join("ref"), "x").unwrap();
        symlink(outside.join("ref"), store.join("refs/heads/main")).unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::Link(store.join("refs/heads/main")))
        );

        // A linked packed-refs file.
        let store = temp.path().join("history5");
        make_store(&store);
        symlink(outside.join("ref"), store.join("packed-refs")).unwrap();
        assert_eq!(
            check_store_layout(&store),
            Err(LayoutProblem::Link(store.join("packed-refs")))
        );
    }
}
