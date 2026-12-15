//! Sessions: the open sequence, R22, R27, `assign_new_project_id`, ID arguments, the cloud offer and
//! the retention with a manual clock (`docs/M1-DESIGN.md`, Sections 5.6, 5.7, 6, 11 and 14).

mod common;

use std::collections::BTreeSet;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use panelscribe_backend::app_info::Platform;
use panelscribe_backend::appdata::AppData;
use panelscribe_backend::clock::{SystemClock, Timestamp};
use panelscribe_backend::cloud::CloudContext;
use panelscribe_backend::errors::ErrorCode;
use panelscribe_backend::history::HistoryStore;
use panelscribe_backend::project_head::{PROJECT_FILE, new_project_id};
use panelscribe_backend::session::{SessionManager, SessionOptions};
use panelscribe_backend::types::{
    BulkChangeKind, CloudProvider, HistoryLocation, LinkedReason, ProjectAccess, ReadOnlyReason,
    SnapshotKind, WriteCondition,
};

fn move_folders(folder: &Path) -> Vec<String> {
    fs::read_dir(folder)
        .map(|items| {
            items
                .flatten()
                .map(|item| item.file_name().to_string_lossy().into_owned())
                .filter(|name| name.contains("panelscribe-move-"))
                .collect()
        })
        .unwrap_or_default()
}

// The open sequence.

#[test]
fn the_open_gives_the_read_only_reasons() {
    let cases = [
        (
            "format_version: 2\nproject_id: {id}\n",
            ReadOnlyReason::FormatTooNew,
        ),
        (
            "format_version: x\nproject_id: {id}\n",
            ReadOnlyReason::ProjectFileInvalid,
        ),
        (
            "format_version: 1\nproject_id: NOT-AN-ID\n",
            ReadOnlyReason::ProjectFileInvalid,
        ),
        ("[unclosed\n", ReadOnlyReason::ProjectFileInvalid),
    ];
    for (text, reason) in cases {
        let project = common::Project::new();
        let text = text.replace("{id}", &new_project_id());
        fs::write(project.root.join(PROJECT_FILE), &text).unwrap();
        let manager = common::manager(&project.app);
        let info = manager.open(&project.root).unwrap();
        assert_eq!(info.access, ProjectAccess::ReadOnly, "{text}");
        assert_eq!(info.read_only_reason, Some(reason), "{text}");
        let session = manager.session(&info.session_id).unwrap();
        assert_eq!(
            session
                .write_file("notes/a.md", "x", WriteCondition::Any)
                .unwrap_err()
                .code,
            ErrorCode::ProjectReadOnly
        );
        // The session can read.
        assert_eq!(session.read_text("notes/a.md").unwrap().text, "first\n");
        manager.close_all();
    }
}

#[test]
fn a_second_process_holds_the_lock() {
    let project = common::Project::new();
    let mut child = Command::new(common::helper())
        .arg("snapshot-loop")
        .arg(&project.app)
        .arg(&project.root)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    assert_eq!(lines.next().unwrap().unwrap(), "ready");
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            lock_wait: Duration::from_millis(300),
            ..common::options()
        },
    );
    let info = manager.open(&project.root).unwrap();
    assert_eq!(
        info.read_only_reason,
        Some(ReadOnlyReason::LockedByOtherProcess)
    );
    assert!(info.history.is_none());
    manager.close_all();
    child.kill().unwrap();
    child.wait().unwrap();
    // The system releases the lock of a stopped process.
    let manager = common::manager(&project.app);
    let info = manager.open(&project.root).unwrap();
    assert_eq!(info.access, ProjectAccess::ReadWrite);
    assert!(info.history.is_some());
    manager.close_all();
}

#[test]
fn the_recent_projects_keep_each_root() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let info = manager.open(&project.root).unwrap();
    manager.close_all();
    let recent = manager.recent_projects();
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].root, info.root);
    assert_eq!(recent[0].title.as_deref(), Some("Test"));
    manager.forget_recent_project(&info.root).unwrap();
    assert!(manager.recent_projects().is_empty());
    assert!(project.root.join(PROJECT_FILE).exists());
}

// R22.

#[test]
fn a_crafted_store_moves_away() {
    let outside = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
    fs::write(outside.path().join("keep"), "keep").unwrap();
    type Craft = Box<dyn Fn(&Path, &Path)>;
    let cases: Vec<(&str, Craft)> = vec![
        (
            "commondir",
            Box::new(|store, _| fs::write(store.join("commondir"), "../../.git\n").unwrap()),
        ),
        (
            "gitdir",
            Box::new(|store, _| fs::write(store.join("gitdir"), "../../.git\n").unwrap()),
        ),
        (
            "alternates",
            Box::new(|store, _| {
                fs::create_dir_all(store.join("objects/info")).unwrap();
                fs::write(store.join("objects/info/alternates"), "/elsewhere\n").unwrap();
            }),
        ),
        (
            "linked objects",
            Box::new(|store, outside| {
                fs::remove_dir_all(store.join("objects")).unwrap();
                common::make_folder_link(outside, &store.join("objects"));
            }),
        ),
        (
            "linked fan-out folder",
            Box::new(|store, outside| {
                common::make_folder_link(outside, &store.join("objects/ab"));
            }),
        ),
    ];
    for (name, craft) in cases {
        let project = common::Project::new();
        let store = project.root.join(".panelscribe/history");
        HistoryStore::open_or_create(&store).unwrap();
        craft(&store, outside.path());
        if name.starts_with("linked") {
            // The prune refuses such a store.
            let opened = HistoryStore::open_or_create(&store);
            assert!(opened.is_err(), "{name}");
        }
        let manager = common::manager(&project.app);
        let session = common::open(&manager, &project.root);
        let history = session.info().history.unwrap();
        let moved = history.damaged_store_moved_to.expect(name);
        assert!(
            Path::new(&moved)
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("history-damaged-")
        );
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
        assert_eq!(session.list_snapshots().unwrap().len(), 1, "{name}");
        manager.close_all();
        assert_eq!(
            fs::read(outside.path().join("keep")).unwrap(),
            b"keep",
            "{name}"
        );
        let outside_names: Vec<_> = fs::read_dir(outside.path()).unwrap().flatten().collect();
        assert_eq!(outside_names.len(), 1, "{name}");
    }
}

/// `mklink` reads `/` as the start of an option. The link helper gives it paths with `\` only.
#[test]
fn the_link_helper_gives_paths_with_backslashes() {
    assert_eq!(
        common::backslash_path(Path::new(
            "C:\\Temp\\ps-1\\project\\.panelscribe/history\\objects/ff"
        )),
        "C:\\Temp\\ps-1\\project\\.panelscribe\\history\\objects\\ff"
    );
    assert_eq!(
        common::backslash_path(Path::new("C:\\My Files/a b")),
        "C:\\My Files\\a b"
    );
}

#[test]
fn the_prune_refuses_a_store_with_a_link() {
    let outside = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
    fs::write(
        outside
            .path()
            .join("0123456789012345678901234567890123456789"),
        "x",
    )
    .unwrap();
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let store_dir = project.root.join(".panelscribe/history");
    let store = HistoryStore::open_or_create(&store_dir).unwrap();
    // The snapshot writes objects with hashes that change with the time. Use a fan-out folder
    // that does not exist yet, so that the link does not collide with a real object folder.
    let free_fan_out = (0..=255u8)
        .rev()
        .map(|byte| store_dir.join(format!("objects/{byte:02x}")))
        .find(|folder| !folder.exists())
        .expect("a store with one snapshot has free fan-out folders");
    common::make_folder_link(outside.path(), &free_fan_out);
    let now = Timestamp::from_system_time(std::time::SystemTime::now())
        .plus(Duration::from_secs(86_400 * 30));
    assert!(store.prune(now, Duration::ZERO).is_err());
    assert!(
        outside
            .path()
            .join("0123456789012345678901234567890123456789")
            .exists()
    );
    manager.close_all();
}

// R27.

const STEPS: [&str; 12] = [
    "check",
    "copy",
    "copy-file",
    "rename",
    "merge-objects",
    "merge-object",
    "merge-pack",
    "merge-refs",
    "merge-ref",
    "settings",
    "remove",
    "open",
];

/// A hook that fails at the first call of `step`. It records the steps.
fn failing_hook(
    step: &'static str,
    seen: Arc<Mutex<BTreeSet<String>>>,
) -> panelscribe_backend::session::TestStepHook {
    Arc::new(move |name: &str| {
        seen.lock().unwrap().insert(name.to_owned());
        if name == step {
            Err(std::io::Error::other("interrupted by the test"))
        } else {
            Ok(())
        }
    })
}

/// Stop `set_history_location` at `step`. Then the session stops as in a crash, and the next open must
/// have all snapshots and no move folder.
fn interrupt(step: &'static str, merge: bool, seen: &Arc<Mutex<BTreeSet<String>>>) {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let project_id = session.info().project_id.unwrap();
    let app_project = manager.app_data().project_dir(&project_id);
    session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    session
        .take_snapshot(SnapshotKind::Milestone, Some("One"))
        .unwrap();
    if merge {
        // A failed earlier change left a complete copy in the target. Then the next change merges.
        session.set_step_hook(Some(failing_hook("settings", seen.clone())));
        assert!(
            session
                .set_history_location(HistoryLocation::AppData)
                .is_err()
        );
        session
            .write_file("notes/a.md", "after the copy\n", WriteCondition::Any)
            .unwrap();
        session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    }
    let expected: BTreeSet<String> = session
        .list_snapshots()
        .unwrap()
        .into_iter()
        .map(|item| item.snapshot_id)
        .collect();
    session.set_step_hook(Some(failing_hook(step, seen.clone())));
    let result = session.set_history_location(HistoryLocation::AppData);
    let id = session.info().session_id;
    drop(session);
    manager.abandon(&id);

    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let listed: BTreeSet<String> = session
        .list_snapshots()
        .unwrap()
        .into_iter()
        .map(|item| item.snapshot_id)
        .collect();
    assert_eq!(
        listed, expected,
        "step {step}, merge {merge}, result {result:?}"
    );
    assert!(
        move_folders(&project.root.join(".panelscribe")).is_empty(),
        "step {step}"
    );
    assert!(move_folders(&app_project).is_empty(), "step {step}");
    // A new change works and keeps all snapshots.
    let info = session
        .set_history_location(HistoryLocation::AppData)
        .unwrap();
    assert_eq!(info.location, HistoryLocation::AppData);
    let listed: BTreeSet<String> = session
        .list_snapshots()
        .unwrap()
        .into_iter()
        .map(|item| item.snapshot_id)
        .collect();
    assert_eq!(listed, expected, "step {step}, merge {merge}");
    assert!(
        !project.root.join(".panelscribe/history").exists(),
        "step {step}"
    );
    manager.close_all();
}

#[test]
fn an_interrupted_location_change_keeps_all_snapshots() {
    let seen = Arc::new(Mutex::new(BTreeSet::new()));
    for merge in [false, true] {
        for step in STEPS {
            interrupt(step, merge, &seen);
        }
    }
    let seen = seen.lock().unwrap();
    let missing: Vec<&str> = STEPS
        .iter()
        .copied()
        .filter(|step| !seen.contains(*step))
        .collect();
    println!("steps with no call: {missing:?}");
    // A store with only loose objects has no pack. All other steps must run.
    assert_eq!(missing, vec!["merge-pack"]);
}

// assign_new_project_id.

fn copy_project(project: &common::Project, name: &str) -> PathBuf {
    let copy = project.dir.path().join(name);
    fs::create_dir_all(copy.join("notes")).unwrap();
    fs::copy(project.root.join(PROJECT_FILE), copy.join(PROJECT_FILE)).unwrap();
    fs::copy(project.root.join("notes/a.md"), copy.join("notes/a.md")).unwrap();
    copy
}

#[test]
fn a_new_id_needs_a_copy() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let info = manager.open(&project.root).unwrap();
    let error = manager.assign_new_project_id(&info.session_id).unwrap_err();
    assert_eq!(error.code, ErrorCode::ProjectIdNotEditable);
    assert_eq!(error.message_key, "error.project_id_not_shared");
    manager.close_all();
}

#[test]
fn a_new_id_is_refused_in_a_read_only_session() {
    let project = common::Project::new();
    let copy = copy_project(&project, "copy");
    let first = common::manager(&project.app);
    first.open(&project.root).unwrap();
    first.close_all();
    // A second manager holds the lock of the project ID with the copy open.
    let holder = common::manager(&project.app);
    holder.open(&copy).unwrap();
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            lock_wait: Duration::from_millis(200),
            ..common::options()
        },
    );
    let info = manager.open(&project.root).unwrap();
    assert_eq!(
        info.read_only_reason,
        Some(ReadOnlyReason::LockedByOtherProcess)
    );
    let text = fs::read_to_string(project.root.join(PROJECT_FILE)).unwrap();
    if info.project_id_shared_with.is_some() {
        assert_eq!(
            manager
                .assign_new_project_id(&info.session_id)
                .unwrap_err()
                .code,
            ErrorCode::ProjectReadOnly
        );
    } else {
        assert_eq!(
            manager
                .assign_new_project_id(&info.session_id)
                .unwrap_err()
                .code,
            ErrorCode::ProjectIdNotEditable
        );
    }
    assert_eq!(
        fs::read_to_string(project.root.join(PROJECT_FILE)).unwrap(),
        text
    );
    manager.close_all();
    holder.close_all();
}

#[test]
fn a_new_id_keeps_the_pending_edits_and_the_other_bytes() {
    let project = common::Project::new();
    let id = new_project_id();
    let text =
        format!("\u{feff}format_version: 1\r\nproject_id: \"{id}\"  # the ID\r\ntitle: Test\r\n");
    fs::write(project.root.join(PROJECT_FILE), &text).unwrap();
    let copy = copy_project(&project, "copy");
    let manager = common::manager(&project.app);
    manager.open(&project.root).unwrap();
    manager.close_all();
    let info = manager.open(&copy).unwrap();
    assert!(info.project_id_shared_with.is_some());
    let session = manager.session(&info.session_id).unwrap();
    session
        .record_edit("notes/a.md", "pending one\n", None)
        .unwrap();
    session
        .record_edit("notes/b.md", "pending two\n", None)
        .unwrap();
    drop(session);
    let new_info = manager.assign_new_project_id(&info.session_id).unwrap();
    let new_id = new_info.project_id.clone().unwrap();
    assert_ne!(new_id, id);
    assert_eq!(new_info.recovered_edit_count, 2);
    let new_text = fs::read_to_string(copy.join(PROJECT_FILE)).unwrap();
    assert_eq!(new_text, text.replace(&id, &new_id));
    let state = manager
        .session(&new_info.session_id)
        .unwrap()
        .recovery_state()
        .unwrap();
    let previews: Vec<&str> = state
        .edits
        .iter()
        .map(|edit| edit.preview.as_str())
        .collect();
    assert_eq!(previews, vec!["pending one\n", "pending two\n"]);
    manager.close_all();
    // The old ID has no pending edit of the copy now.
    let info = manager.open(&copy).unwrap();
    assert_eq!(info.project_id.as_deref(), Some(new_id.as_str()));
    let old_log = manager.app_data().project_dir(&id);
    let session = manager
        .session(&manager.open(&project.root).unwrap().session_id)
        .unwrap();
    assert_eq!(session.info().recovered_edit_count, 0);
    assert!(old_log.join("recovery.log").exists());
    manager.close_all();
}

// ID arguments.

#[test]
fn id_arguments_that_are_not_ids_give_not_found() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let bad = [
        "../x",
        "",
        "20251206T054640000Z-ABCDEF12",
        "..",
        "x/../../y",
    ];
    for id in bad {
        assert_eq!(
            session.restore_snapshot(id).unwrap_err().code,
            ErrorCode::HistoryNotFound,
            "{id}"
        );
        assert_eq!(
            session.restore_from_trash(id).unwrap_err().code,
            ErrorCode::TrashNotFound,
            "{id}"
        );
        assert_eq!(
            session
                .keep_recovered_edits(&[id.to_owned()])
                .unwrap_err()
                .code,
            ErrorCode::RecoveryNotFound,
            "{id}"
        );
        assert_eq!(
            session
                .discard_recovered_edits(&[id.to_owned()])
                .unwrap_err()
                .code,
            ErrorCode::RecoveryNotFound,
            "{id}"
        );
        assert_eq!(
            manager.close(id).unwrap_err().code,
            ErrorCode::SessionNotFound
        );
        assert_eq!(
            manager.session(id).unwrap_err().code,
            ErrorCode::SessionNotFound
        );
    }
    manager.close_all();
}

// The cloud offer.

#[test]
fn a_project_in_a_cloud_folder_keeps_its_history_in_app_data() {
    let project = common::Project::new();
    fs::write(project.dir.path().join(".dropbox"), "").unwrap();
    project.write(".panelscribe-tmp-young", b"x");
    // The sync program copied `entry.json` of a trash entry from a different computer, but not yet
    // its content.
    project.write(
        ".panelscribe/trash/20261214-093000-124-00000000/entry.json",
        b"{}",
    );
    fs::create_dir_all(
        project
            .root
            .join(".panelscribe/trash/20261214-093000-124-00000000/content"),
    )
    .unwrap();
    let outside = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
    fs::write(outside.path().join("plot.png"), "png").unwrap();
    fs::create_dir_all(project.root.join("figures/plot")).unwrap();
    let link = format!(
        "file: {}\n",
        pathdiff(&project.root.join("figures/plot"), outside.path())
            .join("plot.png")
            .display()
    )
    .replace('\\', "/");
    project.write("figures/plot/figure.yaml", link.as_bytes());
    let manager = common::manager(&project.app);
    let info = manager.open(&project.root).unwrap();
    let cloud = info.cloud.clone().unwrap();
    assert_eq!(cloud.provider, CloudProvider::Dropbox);
    let history = info.history.clone().unwrap();
    assert_eq!(history.location, HistoryLocation::AppData);
    assert!(!history.location_decided);
    let app_store = manager
        .app_data()
        .project_dir(info.project_id.as_deref().unwrap())
        .join("history");
    assert_eq!(PathBuf::from(&history.path), app_store);
    // A young temporary file in a cloud folder can belong to a different computer. It stays. A young
    // incomplete trash entry also stays.
    assert!(project.root.join(".panelscribe-tmp-young").exists());
    assert!(
        project
            .root
            .join(".panelscribe/trash/20261214-093000-124-00000000/entry.json")
            .exists()
    );
    let session = manager.session(&info.session_id).unwrap();
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert_eq!(snapshot.snapshot.linked_file_count, 1);
    // With the store in the project folder, the snapshot does not store a linked file outside the
    // project folder.
    session
        .set_history_location(HistoryLocation::Project)
        .unwrap();
    session
        .write_file("notes/a.md", "changed\n", WriteCondition::Any)
        .unwrap();
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert_eq!(snapshot.linked_files_not_stored.len(), 1);
    assert_eq!(
        snapshot.linked_files_not_stored[0].reason,
        LinkedReason::OutsideSyncRoot
    );
    manager.close_all();
}

/// The relative path from the folder `from` to `to`, for two existing absolute paths.
fn pathdiff(from: &Path, to: &Path) -> PathBuf {
    let from = fs::canonicalize(from).unwrap();
    let to = fs::canonicalize(to).unwrap();
    let from_parts: Vec<_> = from.components().collect();
    let to_parts: Vec<_> = to.components().collect();
    let common = from_parts
        .iter()
        .zip(&to_parts)
        .take_while(|(a, b)| a == b)
        .count();
    let mut result = PathBuf::new();
    for _ in common..from_parts.len() {
        result.push("..");
    }
    for part in &to_parts[common..] {
        result.push(part);
    }
    result
}

// The retention with a manual clock.

#[test]
fn the_tick_applies_the_retention_with_a_manual_clock() {
    let project = common::Project::new();
    let (manager, clock) = common::manual_manager(&project.app);
    let session = common::open(&manager, &project.root);
    session
        .take_snapshot(SnapshotKind::Milestone, Some("Keep"))
        .unwrap();
    let bulk = session
        .begin_bulk_change(BulkChangeKind::BulkRewrite)
        .unwrap();
    session.end_bulk_change().unwrap();
    // Three days with one change each hour. The tick runs each 10 min.
    for hour in 0..72 {
        session
            .write_file("notes/a.md", &format!("hour {hour}\n"), WriteCondition::Any)
            .unwrap();
        for _ in 0..6 {
            clock.advance(Duration::from_secs(600));
            manager.tick_all();
        }
    }
    let list = session.list_snapshots().unwrap();
    let autos = list
        .iter()
        .filter(|item| item.kind == SnapshotKind::Auto)
        .count();
    // Within 7 days, the hourly rule keeps one auto snapshot for each hour.
    assert!((70..=74).contains(&autos), "{autos}");
    // Eight days later, the daily rule keeps one for each day.
    clock.advance(Duration::from_secs(8 * 86_400));
    manager.tick_all();
    let list = session.list_snapshots().unwrap();
    let autos = list
        .iter()
        .filter(|item| item.kind == SnapshotKind::Auto)
        .count();
    assert!((3..=5).contains(&autos), "{autos}: {list:?}");
    assert!(list.iter().any(|item| item.kind == SnapshotKind::Milestone));
    // The `before-*` snapshot is older than 7 days and not pinned now, so it goes.
    assert!(
        list.iter()
            .all(|item| item.snapshot_id != bulk.snapshot.snapshot_id)
    );
    // The newest snapshot always stays.
    let size = session.history_size().unwrap();
    assert_eq!(size.snapshot_count as usize, list.len());
    manager.close_all();
}

#[test]
fn a_pinned_snapshot_stays() {
    let project = common::Project::new();
    let (manager, clock) = common::manual_manager(&project.app);
    let session = common::open(&manager, &project.root);
    let bulk = session.begin_bulk_change(BulkChangeKind::Import).unwrap();
    let id = session.info().session_id;
    drop(session);
    manager.abandon(&id);
    let session = common::open(&manager, &project.root);
    assert!(session.info().interrupted_change.is_some());
    clock.advance(Duration::from_secs(30 * 86_400));
    session
        .write_file("notes/a.md", "later\n", WriteCondition::Any)
        .unwrap();
    session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    session.run_retention_now().unwrap();
    let list = session.list_snapshots().unwrap();
    assert!(
        list.iter()
            .any(|item| item.snapshot_id == bulk.snapshot.snapshot_id)
    );
    manager.close_all();
}

#[test]
fn the_app_data_manager_works_with_a_cloud_context_of_each_system() {
    // The cloud context comes from the session manager, not from the build target.
    for os in [Platform::Linux, Platform::Macos, Platform::Windows] {
        let project = common::Project::new();
        let manager = SessionManager::with_options(
            AppData::new(project.app.clone()),
            Arc::new(SystemClock),
            CloudContext::empty(os),
            common::options(),
        );
        let info = manager.open(&project.root).unwrap();
        assert!(info.cloud.is_none());
        manager.close_all();
    }
}
