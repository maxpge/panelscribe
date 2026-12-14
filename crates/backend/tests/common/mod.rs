//! Shared parts of the integration tests.
#![allow(dead_code)]

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use panelscribe_backend::app_info::Platform;
use panelscribe_backend::appdata::AppData;
use panelscribe_backend::clock::{Clock, ManualClock, SystemClock, Timestamp};
use panelscribe_backend::cloud::CloudContext;
use panelscribe_backend::project_head::{PROJECT_FILE, new_project_id};
use panelscribe_backend::session::{Session, SessionManager, SessionOptions};

/// A fixed start time for tests with a manual clock: 2025-12-06.
pub const START: Timestamp = Timestamp::from_millis(1_765_000_000_000);

/// A temporary folder with a project and an application data folder.
pub struct Project {
    pub dir: tempfile::TempDir,
    pub root: PathBuf,
    pub app: PathBuf,
}

impl Project {
    /// A new project with `panelscribe.yaml` and `notes/a.md`.
    pub fn new() -> Project {
        let dir = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
        let root = dir.path().join("project");
        let app = dir.path().join("app");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::create_dir_all(&app).unwrap();
        fs::write(root.join(PROJECT_FILE), project_text(&new_project_id())).unwrap();
        fs::write(root.join("notes/a.md"), "first\n").unwrap();
        Project { dir, root, app }
    }

    /// The canonical root.
    pub fn canonical(&self) -> PathBuf {
        fs::canonicalize(&self.root).unwrap()
    }

    /// Write a file with its parent folders.
    pub fn write(&self, relative: &str, bytes: &[u8]) {
        let path = self.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
}

/// The text of `panelscribe.yaml`.
pub fn project_text(id: &str) -> String {
    format!("format_version: 1\nproject_id: {id}\ntitle: Test\n")
}

/// Options for tests: short waits, a short quiet period and no watcher. A test of the check after the
/// quiet period (Section 5.1, step 7) must set `quiet_period` to `QUIET_PERIOD`.
pub fn options() -> SessionOptions {
    SessionOptions {
        gate_wait: Duration::from_secs(5),
        lock_wait: Duration::from_secs(5),
        watch: false,
        quiet_period: Duration::from_millis(20),
        ..SessionOptions::default()
    }
}

/// A manager with the given clock and options. No cloud folder.
pub fn manager_with(app: &Path, clock: Arc<dyn Clock>, options: SessionOptions) -> SessionManager {
    SessionManager::with_options(
        AppData::new(app.to_path_buf()),
        clock,
        CloudContext::empty(Platform::current()),
        options,
    )
}

/// A manager with the system clock and no watcher.
pub fn manager(app: &Path) -> SessionManager {
    manager_with(app, Arc::new(SystemClock), options())
}

/// A manager with a manual clock and no watcher.
pub fn manual_manager(app: &Path) -> (SessionManager, Arc<ManualClock>) {
    let clock = Arc::new(ManualClock::new(START));
    (manager_with(app, clock.clone(), options()), clock)
}

/// Open the project and return the session.
pub fn open(manager: &SessionManager, root: &Path) -> Arc<Session> {
    let info = manager.open(root).unwrap();
    manager.session(&info.session_id).unwrap()
}

/// All files below `root` (no folders), with their bytes. Excluded: `.panelscribe/`. The walk does not
/// follow links.
pub fn tree(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut result = BTreeMap::new();
    let mut folders = vec![root.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for item in fs::read_dir(&folder).unwrap() {
            let item = item.unwrap();
            let path = item.path();
            let relative = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if relative == ".panelscribe" {
                continue;
            }
            let kind = item.file_type().unwrap();
            if kind.is_dir() {
                folders.push(path);
            } else if kind.is_file() {
                result.insert(relative, fs::read(&path).unwrap());
            } else {
                result.insert(relative, b"<link>".to_vec());
            }
        }
    }
    result
}

/// The folders below `root`, without `.panelscribe/`.
pub fn folders(root: &Path) -> Vec<String> {
    let mut result = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for item in fs::read_dir(&folder).unwrap() {
            let item = item.unwrap();
            if item.file_type().unwrap().is_dir() {
                let relative = item
                    .path()
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                if relative != ".panelscribe" {
                    result.push(relative);
                    pending.push(item.path());
                }
            }
        }
    }
    result.sort();
    result
}

/// The path of the helper program.
pub fn helper() -> &'static str {
    env!("CARGO_BIN_EXE_panelscribe-test-helper")
}

/// True if no `.panelscribe-tmp-*` file is in the project (at all levels).
pub fn no_temporary_files(root: &Path) -> bool {
    let mut pending = vec![root.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for item in fs::read_dir(&folder).unwrap() {
            let item = item.unwrap();
            if item
                .file_name()
                .to_string_lossy()
                .starts_with(".panelscribe-tmp-")
            {
                return false;
            }
            if item.file_type().unwrap().is_dir() {
                pending.push(item.path());
            }
        }
    }
    true
}

/// Make a link `link` → `target` to a folder. Unix: a symbolic link. Windows: a junction, which needs
/// no special right (`mklink /J`).
///
/// `mklink` reads each `/` as the start of an option, also in the middle of a path. A path such as
/// `store_dir.join("objects/ff")` contains `/`. Thus the function gives `mklink` the paths with `\`
/// only. `Command` puts quotation marks around a path with a space, and `mklink` accepts them.
pub fn make_folder_link(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        let output = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(backslash_path(link))
            .arg(backslash_path(target))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "mklink /J {} {}: {}{}",
            link.display(),
            target.display(),
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let kind = fs::symlink_metadata(link).unwrap().file_type();
        assert!(kind.is_symlink(), "{} is not a junction", link.display());
    }
}

/// The text of a path with `\` as the only separator, for a program that reads `/` as an option.
pub fn backslash_path(path: &Path) -> String {
    path.to_str()
        .expect("a test path is valid Unicode")
        .replace('/', "\\")
}

/// One extra entry for [`craft_snapshot`].
pub struct CraftEntry {
    pub name: Vec<u8>,
    pub mode: gix::objs::tree::EntryKind,
    pub content: Vec<u8>,
}

impl CraftEntry {
    pub fn blob(name: &[u8], content: &[u8]) -> CraftEntry {
        CraftEntry {
            name: name.to_vec(),
            mode: gix::objs::tree::EntryKind::Blob,
            content: content.to_vec(),
        }
    }
}

/// Write a new snapshot into the store: the tree of `base_id` with the extra root entries. A `Commit`
/// entry points to the commit of `base_id`. A `Tree` entry points to the tree of `base_id`. Returns the
/// new snapshot ID. The test makes the store "by hand" with `gix`, as an attacker could.
pub fn craft_snapshot(store_dir: &Path, base_id: &str, extra: &[CraftEntry]) -> String {
    use gix::objs::tree::{Entry, EntryKind};
    use panelscribe_backend::history::HistoryStore;
    let store = HistoryStore::open_or_create(store_dir).unwrap();
    let repo = store.repo().unwrap();
    let record = store
        .list()
        .unwrap()
        .into_iter()
        .find(|record| record.info.snapshot_id == base_id)
        .unwrap();
    let tree_data = repo.find_object(record.tree).unwrap().detach().data;
    let mut tree: gix::objs::Tree =
        gix::objs::TreeRef::from_bytes(&tree_data, gix::hash::Kind::Sha1)
            .unwrap()
            .into();
    for entry in extra {
        let oid = match entry.mode {
            EntryKind::Commit => record.commit,
            EntryKind::Tree => record.tree,
            _ => repo.write_blob(&entry.content).unwrap().detach(),
        };
        tree.entries
            .retain(|existing| existing.filename != entry.name.as_slice());
        tree.entries.push(Entry {
            mode: entry.mode.into(),
            filename: entry.name.clone().into(),
            oid,
        });
    }
    tree.entries.sort();
    let tree_id = repo.write_object(&tree).unwrap().detach();
    let commit_data = repo.find_object(record.commit).unwrap().detach().data;
    let mut commit: gix::objs::Commit =
        gix::objs::CommitRef::from_bytes(&commit_data, gix::hash::Kind::Sha1)
            .unwrap()
            .into_owned()
            .unwrap();
    commit.tree = tree_id;
    commit.parents.clear();
    let commit_id = repo.write_object(&commit).unwrap().detach();
    let new_id =
        panelscribe_backend::clock::new_time_id(record.created.plus(Duration::from_secs(1)));
    let name = panelscribe_backend::history::manifest::reference_name(&new_id, record.info.kind);
    repo.reference(
        name.as_str(),
        commit_id,
        gix::refs::transaction::PreviousValue::MustNotExist,
        "test",
    )
    .unwrap();
    new_id
}
