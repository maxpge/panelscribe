//! The permitted project roots (`docs/IPC.md`, Section 1.2).
//!
//! `read_project_file`, `list_project_dir` and `open_project` get the project root from the frontend.
//! The backend does not trust this value. It accepts only a root that the user selected with
//! `select_project_folder` in this session, or a root from the list of recent projects. The shell adds
//! the recent roots at the start, in `list_recent_projects` and in `open_project`.
//! `forget_recent_project` removes the root. Thus a script in the WebView cannot read files from a
//! different folder.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use panelscribe_backend::AdapterError;
use panelscribe_backend::read_text::read_project_text;

/// The set of permitted project roots. The set contains canonical paths.
#[derive(Debug, Clone, Default)]
pub struct ProjectRoots {
    roots: Arc<Mutex<HashSet<PathBuf>>>,
}

impl ProjectRoots {
    /// Permit a root that the user selected.
    pub fn allow(&self, root: &Path) {
        let canonical = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        self.lock().insert(canonical);
    }

    /// Remove a root, for example after `forget_recent_project`.
    pub fn forget(&self, root: &Path) {
        let canonical = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        let mut roots = self.lock();
        roots.remove(&canonical);
        roots.remove(root);
    }

    /// Return true if the user selected this root before.
    pub fn is_allowed(&self, root: &Path) -> bool {
        match fs::canonicalize(root) {
            Ok(canonical) => self.lock().contains(&canonical),
            Err(_) => false,
        }
    }

    /// Read a UTF-8 text file in a permitted root.
    ///
    /// If the user did not select the root, the error code is `path.outside_project`
    /// with the message key `error.root_not_selected`.
    pub fn read_text(
        &self,
        project_root: &str,
        relative_path: &str,
    ) -> Result<String, AdapterError> {
        let root = Path::new(project_root);
        if !self.is_allowed(root) {
            return Err(AdapterError::root_not_selected(project_root));
        }
        read_project_text(root, relative_path)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashSet<PathBuf>> {
        // A panic in a different thread cannot make the set incorrect. Thus use the set.
        self.roots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use panelscribe_backend::ErrorCode;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("abstract.md"), "Text.\n").unwrap();
        dir
    }

    #[test]
    fn root_that_the_user_did_not_select_is_refused() {
        let dir = project();
        let roots = ProjectRoots::default();
        let root = dir.path().to_str().unwrap();
        let error = roots.read_text(root, "abstract.md").unwrap_err();
        assert_eq!(error, AdapterError::root_not_selected(root));
        assert_eq!(error.code, ErrorCode::PathOutsideProject);
    }

    #[test]
    fn selected_root_permits_a_read() {
        let dir = project();
        let roots = ProjectRoots::default();
        roots.allow(dir.path());
        let root = dir.path().to_str().unwrap();
        assert_eq!(roots.read_text(root, "abstract.md").unwrap(), "Text.\n");
    }

    #[test]
    fn selected_root_does_not_permit_its_parent_or_a_subfolder() {
        let dir = project();
        fs::create_dir(dir.path().join("sections")).unwrap();
        fs::write(dir.path().join("sections/methods.md"), "Methods.\n").unwrap();
        let roots = ProjectRoots::default();
        roots.allow(&dir.path().join("sections"));
        assert!(!roots.is_allowed(dir.path()));
        let parent = dir.path().to_str().unwrap();
        let error = roots.read_text(parent, "abstract.md").unwrap_err();
        assert_eq!(error.code, ErrorCode::PathOutsideProject);
    }

    #[test]
    fn selected_root_still_refuses_paths_outside() {
        let dir = project();
        let roots = ProjectRoots::default();
        roots.allow(dir.path());
        let root = dir.path().to_str().unwrap();
        let error = roots.read_text(root, "../x.md").unwrap_err();
        assert_eq!(error, AdapterError::outside_project("../x.md"));
    }

    #[test]
    fn other_spellings_of_a_selected_root_are_accepted() {
        let dir = project();
        fs::create_dir(dir.path().join("paper")).unwrap();
        fs::write(dir.path().join("paper/abstract.md"), "Text.\n").unwrap();
        let roots = ProjectRoots::default();
        roots.allow(&dir.path().join("paper"));
        let other = dir.path().join("paper/../paper");
        assert!(roots.is_allowed(&other));
        let text = roots
            .read_text(other.to_str().unwrap(), "abstract.md")
            .unwrap();
        assert_eq!(text, "Text.\n");
    }

    #[test]
    fn a_forgotten_root_is_refused() {
        let dir = project();
        let roots = ProjectRoots::default();
        roots.allow(dir.path());
        roots.forget(dir.path());
        assert!(!roots.is_allowed(dir.path()));
    }

    #[test]
    fn clones_share_the_same_set() {
        let dir = project();
        let roots = ProjectRoots::default();
        let clone = roots.clone();
        roots.allow(dir.path());
        assert!(clone.is_allowed(dir.path()));
    }
}
