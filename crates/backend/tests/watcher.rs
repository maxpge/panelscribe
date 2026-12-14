//! R6, R7, R8 and R21: the watcher of a session (`docs/M1-DESIGN.md`, Section 8).
//!
//! The tests use the real watcher of each system: inotify on Linux, FSEvents on macOS and
//! `ReadDirectoryChangesW` on Windows. The CI runs this file on the three systems.

mod common;

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use panelscribe_backend::clock::SystemClock;
use panelscribe_backend::events::CollectingSink;
use panelscribe_backend::session::{Session, SessionManager, SessionOptions};
use panelscribe_backend::types::{
    ChangeKind, FileChange, ProjectEvent, SnapshotKind, WriteCondition,
};

/// The limit of acceptance criterion A2.
const LIMIT: Duration = Duration::from_secs(1);

fn watching_manager(app: &Path) -> SessionManager {
    common::manager_with(
        app,
        Arc::new(SystemClock),
        SessionOptions {
            watch: true,
            ..common::options()
        },
    )
}

struct Watch {
    session: Arc<Session>,
    sink: CollectingSink,
    /// Each change that `changes` gave. A test can look for a change that `wait_for` read.
    log: RefCell<Vec<FileChange>>,
}

impl Watch {
    fn start(manager: &SessionManager, root: &Path) -> Watch {
        let session = common::open(manager, root);
        let sink = CollectingSink::default();
        session.subscribe(Box::new(sink.clone()));
        // Let the watcher start on all systems. FSEvents can send old events for a short time.
        std::thread::sleep(Duration::from_millis(500));
        sink.take();
        Watch {
            session,
            sink,
            log: RefCell::new(Vec::new()),
        }
    }

    /// The new changes. The function also keeps them in the log.
    fn changes(&self) -> Vec<FileChange> {
        let changes: Vec<FileChange> = self
            .sink
            .take()
            .into_iter()
            .flat_map(|event| match event {
                ProjectEvent::FilesChanged { changes, .. } => changes,
                _ => Vec::new(),
            })
            .collect();
        self.log.borrow_mut().extend(changes.iter().cloned());
        changes
    }

    /// Wait until the log contains a change of `path` with `kind`. Return false after `time`.
    fn logged_within(&self, time: Duration, path: &str, kind: ChangeKind) -> bool {
        let end = Instant::now() + time;
        loop {
            self.changes();
            let found = self
                .log
                .borrow()
                .iter()
                .any(|change| change.path == path && change.change == kind);
            if found || Instant::now() >= end {
                return found;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Wait until a change of `path` with `kind` comes. Return the time from `start`.
    fn wait_for(&self, start: Instant, path: &str, kind: ChangeKind) -> Duration {
        let end = start + Duration::from_secs(10);
        let mut seen = Vec::new();
        while Instant::now() < end {
            for change in self.changes() {
                if change.path == path && change.change == kind {
                    return start.elapsed();
                }
                seen.push(change);
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        panic!("no {kind:?} event for {path}; other events: {seen:?}");
    }

    /// The paths of all changes in the next `time`.
    fn quiet_paths(&self, time: Duration) -> BTreeSet<String> {
        std::thread::sleep(time);
        self.changes()
            .into_iter()
            .map(|change| change.path)
            .collect()
    }
}

#[test]
fn changes_of_other_programs_come_in_less_than_one_second() {
    let project = common::Project::new();
    let manager = watching_manager(&project.app);
    let watch = Watch::start(&manager, &project.root);
    let root = project.root.clone();
    let mut times = Vec::new();

    let mut step = |name: &str, path: &str, kind: ChangeKind, work: &(dyn Fn() + Sync)| {
        let start = Instant::now();
        let thread_work = || work();
        std::thread::scope(|scope| {
            scope.spawn(thread_work);
        });
        let time = watch.wait_for(start, path, kind);
        println!("watcher latency {name}: {} ms", time.as_millis());
        times.push((name.to_owned(), time));
    };
    step("create", "notes/b.md", ChangeKind::Created, &|| {
        fs::write(root.join("notes/b.md"), "b\n").unwrap();
    });
    step("write", "notes/a.md", ChangeKind::Modified, &|| {
        fs::write(root.join("notes/a.md"), "changed\n").unwrap();
    });
    step("create folder", "figures", ChangeKind::Created, &|| {
        fs::create_dir(root.join("figures")).unwrap();
    });
    step(
        "create in a new folder",
        "figures/plot.yaml",
        ChangeKind::Created,
        &|| {
            fs::write(root.join("figures/plot.yaml"), "id: plot\n").unwrap();
        },
    );
    step("rename", "notes/c.md", ChangeKind::Created, &|| {
        fs::rename(root.join("notes/b.md"), root.join("notes/c.md")).unwrap();
    });
    step("delete", "notes/c.md", ChangeKind::Removed, &|| {
        fs::remove_file(root.join("notes/c.md")).unwrap();
    });
    let slowest = times.iter().map(|(_, time)| *time).max().unwrap();
    println!("watcher latency slowest: {} ms", slowest.as_millis());
    for (name, time) in &times {
        assert!(*time < LIMIT, "{name}: {} ms", time.as_millis());
    }
    manager.close_all();
}

#[test]
fn own_writes_give_no_event() {
    let project = common::Project::new();
    let manager = watching_manager(&project.app);
    let watch = Watch::start(&manager, &project.root);
    let session = &watch.session;
    session
        .write_file("notes/a.md", "own\n", WriteCondition::Any)
        .unwrap();
    session
        .write_file("notes/new.md", "own new\n", WriteCondition::Absent)
        .unwrap();
    session.create_folder("figures/fig-one").unwrap();
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    session
        .write_file("notes/a.md", "own two\n", WriteCondition::Any)
        .unwrap();
    session
        .write_file("notes/extra.md", "extra\n", WriteCondition::Absent)
        .unwrap();
    session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    let entry = session.delete_to_trash("notes/new.md").unwrap();
    session.delete_to_trash("figures").unwrap();
    session.restore_from_trash(&entry.entry_id).unwrap();
    let paths = watch.quiet_paths(Duration::from_millis(1500));
    assert!(paths.is_empty(), "{paths:?}");
    // A different content in the same file within 5 s comes as an event.
    let start = Instant::now();
    fs::write(project.root.join("notes/a.md"), "other program\n").unwrap();
    let time = watch.wait_for(start, "notes/a.md", ChangeKind::Modified);
    assert!(time < LIMIT);
    manager.close_all();
}

#[test]
fn a_case_only_rename_gives_removed_and_created() {
    let project = common::Project::new();
    let manager = watching_manager(&project.app);
    let watch = Watch::start(&manager, &project.root);
    let ignores_case = cfg!(any(target_os = "macos", windows));
    assert_eq!(watch.session.info().case_sensitive, !ignores_case);
    let start = Instant::now();
    fs::rename(
        project.root.join("notes/a.md"),
        project.root.join("notes/A.md"),
    )
    .unwrap();
    watch.wait_for(start, "notes/A.md", ChangeKind::Created);
    // The removed change can come in the same batch as the created change, or in a later batch. The
    // log of the watch has all changes from the start.
    let removed = watch.logged_within(Duration::from_secs(5), "notes/a.md", ChangeKind::Removed);
    assert!(
        removed,
        "no removed change for notes/a.md: {:?}",
        watch.log.borrow()
    );
    manager.close_all();
}

#[test]
fn changes_in_git_give_no_event() {
    let project = common::Project::new();
    let git = project.root.join(".git");
    fs::create_dir_all(git.join("objects/ab")).unwrap();
    fs::create_dir_all(git.join("refs/heads")).unwrap();
    fs::write(git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
    fs::create_dir_all(project.root.join("sub/.git")).unwrap();
    let manager = watching_manager(&project.app);
    let watch = Watch::start(&manager, &project.root);
    fs::write(git.join("objects/ab/cdef"), "x").unwrap();
    fs::write(git.join("index"), "x").unwrap();
    fs::write(git.join("refs/heads/main"), "0000\n").unwrap();
    fs::write(project.root.join("sub/.git/config"), "x").unwrap();
    fs::write(project.root.join(".panelscribe/x"), "x").unwrap();
    let paths = watch.quiet_paths(Duration::from_millis(1500));
    assert!(paths.is_empty(), "{paths:?}");
    #[cfg(target_os = "linux")]
    linux::check_watches(&project.root);
    manager.close_all();
}

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::BTreeSet;
    use std::fs;
    use std::os::unix::fs::MetadataExt;
    use std::path::Path;

    /// The inode numbers of all inotify watches of this process, from `/proc/self/fdinfo`.
    fn watched_inodes() -> BTreeSet<u64> {
        let mut result = BTreeSet::new();
        for item in fs::read_dir("/proc/self/fdinfo").unwrap().flatten() {
            let Ok(text) = fs::read_to_string(item.path()) else {
                continue;
            };
            for line in text.lines() {
                let Some(rest) = line.strip_prefix("inotify ") else {
                    continue;
                };
                for field in rest.split_whitespace() {
                    if let Some(hex) = field.strip_prefix("ino:") {
                        result.insert(u64::from_str_radix(hex, 16).unwrap());
                    }
                }
            }
        }
        result
    }

    fn folder_inodes(folder: &Path) -> BTreeSet<u64> {
        let mut result = BTreeSet::new();
        let mut pending = vec![folder.to_path_buf()];
        while let Some(path) = pending.pop() {
            result.insert(fs::symlink_metadata(&path).unwrap().ino());
            for item in fs::read_dir(&path).unwrap().flatten() {
                if item.file_type().unwrap().is_dir() {
                    pending.push(item.path());
                }
            }
        }
        result
    }

    /// R21: the inotify watches do not include `.git/` and `.panelscribe/` at the root. A `.git`
    /// folder in a folder at the root (for example a submodule) is in the recursive watch of that
    /// folder (Section 8, watch layout). The handler removes its events, and the test above checks
    /// that no event comes.
    pub fn check_watches(root: &Path) {
        let watched = watched_inodes();
        let root_inode = fs::metadata(root).unwrap().ino();
        let notes_inode = fs::metadata(root.join("notes")).unwrap().ino();
        assert!(watched.contains(&root_inode), "the root has no watch");
        assert!(watched.contains(&notes_inode), "notes has no watch");
        for folder in [".git", ".panelscribe"] {
            let inodes = folder_inodes(&root.join(folder));
            let common: Vec<_> = watched.intersection(&inodes).collect();
            assert!(common.is_empty(), "{folder} has watches: {common:?}");
        }
        println!("inotify watches of the process: {}", watched.len());
    }
}
