//! The backend parts of the section editor (`docs/M3-DESIGN.md`, Section 15): the snapshot with a
//! given text and the file `editor-state.json`.

mod common;

use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use panelscribe_backend::clock::SystemClock;
use panelscribe_backend::errors::{AdapterError, ErrorCode};
use panelscribe_backend::history::HistoryStore;
use panelscribe_backend::history::retention::{RetentionItem, plan_retention};
use panelscribe_backend::session::{Session, SessionOptions};
use panelscribe_backend::spelling::Language;
use panelscribe_backend::types::{ReadOnlyReason, SkipReason, SnapshotKind, SnapshotResult};
use serde_json::json;

/// The bytes of `path` in a snapshot, or `None` if the snapshot does not contain the path.
fn snapshot_file(session: &Session, result: &SnapshotResult, path: &str) -> Option<Vec<u8>> {
    let store_path = session.info().history.unwrap().path;
    let store = HistoryStore::open_or_create(Path::new(&store_path)).unwrap();
    let content = store.load(&result.snapshot.snapshot_id).unwrap();
    let file = content.files.get(path)?;
    Some(store.read_blob(file.blob).unwrap())
}

#[test]
fn the_snapshot_has_the_given_text_and_the_file_on_the_disk_does_not_change() {
    let project = common::Project::new();
    project.write("sections/introduction.md", b"Text on the disk.\n");
    project.write("results/r1.md", b"A result.\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);

    let result = session
        .take_snapshot_with_text(
            "sections/introduction.md",
            "Text in the editor.\n",
            SnapshotKind::BeforeSave,
        )
        .unwrap();
    assert!(result.created);
    assert_eq!(result.snapshot.kind, SnapshotKind::BeforeSave);
    assert_eq!(
        snapshot_file(&session, &result, "sections/introduction.md").unwrap(),
        b"Text in the editor.\n"
    );
    // The other files come from the disk.
    assert_eq!(
        snapshot_file(&session, &result, "results/r1.md").unwrap(),
        b"A result.\n"
    );
    assert_eq!(
        snapshot_file(&session, &result, "notes/a.md").unwrap(),
        b"first\n"
    );
    assert_eq!(
        fs::read(project.root.join("sections/introduction.md")).unwrap(),
        b"Text on the disk.\n"
    );
    assert!(common::no_temporary_files(&project.root));
    manager.close_all();
}

#[test]
fn the_snapshot_has_no_dedupe() {
    let project = common::Project::new();
    project.write("results/r1.md", b"A result.\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let first = session
        .take_snapshot_with_text("results/r1.md", "Same.\n", SnapshotKind::BeforeLoad)
        .unwrap();
    let second = session
        .take_snapshot_with_text("results/r1.md", "Same.\n", SnapshotKind::BeforeLoad)
        .unwrap();
    assert!(first.created && second.created);
    assert_ne!(first.snapshot.snapshot_id, second.snapshot.snapshot_id);
    let kinds: Vec<SnapshotKind> = session
        .list_snapshots()
        .unwrap()
        .into_iter()
        .map(|info| info.kind)
        .collect();
    assert_eq!(kinds, [SnapshotKind::BeforeLoad, SnapshotKind::BeforeLoad]);
    manager.close_all();
}

#[test]
fn a_path_that_is_not_on_the_disk_goes_into_the_snapshot() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    // Not even the folder "sections" exists.
    let result = session
        .take_snapshot_with_text(
            "sections/removed.md",
            "Kept text.\n",
            SnapshotKind::BeforeLoad,
        )
        .unwrap();
    assert_eq!(
        snapshot_file(&session, &result, "sections/removed.md").unwrap(),
        b"Kept text.\n"
    );
    assert!(!project.root.join("sections").exists());
    // A later snapshot reads the disk again. The removed file is not in it.
    let later = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert_eq!(snapshot_file(&session, &later, "sections/removed.md"), None);
    manager.close_all();
}

#[cfg(unix)]
#[test]
fn a_path_that_the_walk_skips_has_the_given_text_and_no_skip_entry() {
    let project = common::Project::new();
    project.write("notes/target.md", b"Target.\n");
    fs::create_dir_all(project.root.join("sections")).unwrap();
    std::os::unix::fs::symlink("../notes/target.md", project.root.join("sections/link.md"))
        .unwrap();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);

    // A normal snapshot skips the link.
    let normal = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert!(
        normal
            .skipped_files
            .iter()
            .any(|file| file.path == "sections/link.md" && file.reason == SkipReason::SymbolicLink)
    );

    let result = session
        .take_snapshot_with_text(
            "sections/link.md",
            "Editor text.\n",
            SnapshotKind::BeforeSave,
        )
        .unwrap();
    assert!(
        result
            .skipped_files
            .iter()
            .all(|file| file.path != "sections/link.md")
    );
    assert_eq!(
        snapshot_file(&session, &result, "sections/link.md").unwrap(),
        b"Editor text.\n"
    );
    // The link and its target do not change.
    assert!(
        fs::symlink_metadata(project.root.join("sections/link.md"))
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert_eq!(
        fs::read(project.root.join("notes/target.md")).unwrap(),
        b"Target.\n"
    );
    manager.close_all();
}

#[test]
fn the_path_rules_refuse_other_paths() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let code = |path: &str| {
        session
            .take_snapshot_with_text(path, "x\n", SnapshotKind::BeforeSave)
            .unwrap_err()
    };
    for path in [
        "notes/a.md",
        "sections/a.txt",
        "sections",
        "sections/sub/a.md",
        "a.md",
        "panelscribe.yaml",
        "",
    ] {
        assert_eq!(
            code(path),
            AdapterError::input_invalid("relativePath"),
            "{path}"
        );
    }
    assert_eq!(code("../a.md").code, ErrorCode::PathOutsideProject);
    assert_eq!(
        code("/tmp/sections/a.md").code,
        ErrorCode::PathOutsideProject
    );
    assert_eq!(code(".git/sections/a.md").code, ErrorCode::PathReserved);
    assert_eq!(code("sections/.hidden.md").code, ErrorCode::PathReserved);
    assert_eq!(code("sections/.md").message_key, "error.path_hidden");
    // A different form of the same path is accepted and stored with its normal form.
    let result = session
        .take_snapshot_with_text("sections/./b.md", "b\n", SnapshotKind::BeforeSave)
        .unwrap();
    assert_eq!(
        snapshot_file(&session, &result, "sections/b.md").unwrap(),
        b"b\n"
    );
    manager.close_all();
}

#[test]
fn other_kinds_and_a_large_text_give_input_invalid() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    for kind in SnapshotKind::ALL {
        if matches!(kind, SnapshotKind::BeforeSave | SnapshotKind::BeforeLoad) {
            continue;
        }
        assert_eq!(
            session
                .take_snapshot_with_text("sections/a.md", "x", kind)
                .unwrap_err(),
            AdapterError::input_invalid("kind"),
            "{kind:?}"
        );
    }
    let large = "x".repeat(64 * 1024 * 1024 + 1);
    assert_eq!(
        session
            .take_snapshot_with_text("sections/a.md", &large, SnapshotKind::BeforeSave)
            .unwrap_err(),
        AdapterError::input_invalid("text")
    );
    assert!(session.list_snapshots().unwrap().is_empty());
    manager.close_all();
}

#[test]
fn a_folder_in_place_of_the_file_or_of_its_parent_is_refused() {
    let project = common::Project::new();
    fs::create_dir_all(project.root.join("sections/a.md")).unwrap();
    project.write("results", b"a file, not a folder");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let error = session
        .take_snapshot_with_text("sections/a.md", "x", SnapshotKind::BeforeSave)
        .unwrap_err();
    assert_eq!(error, AdapterError::not_a_file("sections/a.md"));
    let error = session
        .take_snapshot_with_text("results/r.md", "x", SnapshotKind::BeforeSave)
        .unwrap_err();
    assert_eq!(error, AdapterError::not_a_file("results"));
    manager.close_all();
}

#[test]
fn a_closed_session_gives_session_not_found() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    manager.close(&session.info().session_id).unwrap();
    let not_found = AdapterError::session_not_found();
    assert_eq!(
        session
            .take_snapshot_with_text("sections/a.md", "x", SnapshotKind::BeforeSave)
            .unwrap_err(),
        not_found
    );
    assert_eq!(session.read_editor_state().unwrap_err(), not_found);
    assert_eq!(
        session
            .write_editor_state(
                json!({ "formatVersion": 1, "spellingLanguage": null, "files": {} })
            )
            .unwrap_err(),
        not_found
    );
}

#[test]
fn the_retention_keeps_the_new_kinds_for_7_days() {
    use panelscribe_backend::clock::Timestamp;
    const DAY: i64 = 86_400_000;
    let now = Timestamp::from_millis(100 * DAY);
    let item = |id: &str, kind: SnapshotKind, days: i64, hour: i64| RetentionItem {
        snapshot_id: id.to_owned(),
        kind,
        created_at: Timestamp::from_millis(now.as_millis() - days * DAY + hour * 3_600_000),
    };
    // Three snapshots in the same hour, 3 days old. Only one "auto" snapshot of the hour stays, but
    // each "before-*" snapshot stays for 7 days.
    let items = vec![
        item("newest", SnapshotKind::Auto, 0, 0),
        item("save", SnapshotKind::BeforeSave, 3, 0),
        item("load", SnapshotKind::BeforeLoad, 3, 0),
        item("auto", SnapshotKind::Auto, 3, 0),
        item("old-save", SnapshotKind::BeforeSave, 9, 0),
        item("old-load", SnapshotKind::BeforeLoad, 9, 1),
        item("old-auto", SnapshotKind::Auto, 9, 2),
    ];
    let plan = plan_retention(&items, &Default::default(), now);
    for id in ["newest", "save", "load"] {
        assert!(plan.keep.iter().any(|kept| kept == id), "{id}");
    }
    assert!(plan.remove.iter().any(|removed| removed == "auto"));
    // After 7 days the new kinds follow the rule of one snapshot for each day.
    let old_kept = ["old-save", "old-load", "old-auto"]
        .iter()
        .filter(|id| plan.keep.iter().any(|kept| kept == *id))
        .count();
    assert_eq!(old_kept, 1);
}

#[test]
fn the_editor_state_is_in_the_folder_of_the_project() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    assert_eq!(
        serde_json::to_value(session.read_editor_state().unwrap()).unwrap(),
        json!({ "formatVersion": 1, "spellingLanguage": null, "files": {} })
    );
    let state = json!({
        "formatVersion": 1,
        "spellingLanguage": "en-GB",
        "files": {
            "sections/introduction.md": {
                "block": 12, "offset": 40, "blockHash": "9f2c01ab", "at": "2026-12-14T09:30:00.123Z"
            }
        }
    });
    session.write_editor_state(state.clone()).unwrap();
    let read = session.read_editor_state().unwrap();
    assert_eq!(read.spelling_language, Some(Language::EnGb));
    assert_eq!(serde_json::to_value(&read).unwrap(), state);

    let id = session.info().project_id.unwrap();
    let file = project
        .app
        .join("projects")
        .join(&id)
        .join("editor-state.json");
    let on_disk: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(on_disk, state);
    // The project folder does not change.
    assert!(!common::tree(&project.root).contains_key("editor-state.json"));

    // An invalid state is not written.
    let error = session
        .write_editor_state(json!({ "formatVersion": 1, "files": [] }))
        .unwrap_err();
    assert_eq!(error, AdapterError::input_invalid("state"));
    assert_eq!(session.read_editor_state().unwrap(), read);

    // An invalid file reads as the empty state. The next write replaces it.
    fs::write(&file, "{ not json").unwrap();
    assert!(session.read_editor_state().unwrap().files.is_empty());
    session.write_editor_state(state.clone()).unwrap();
    assert_eq!(
        serde_json::to_value(session.read_editor_state().unwrap()).unwrap(),
        state
    );
    manager.close_all();
}

#[test]
fn a_read_only_session_can_keep_its_editor_state() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let first = common::open(&manager, &project.root);
    // A second manager has no lock. Its session is read-only.
    let other = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            lock_wait: Duration::from_millis(300),
            ..common::options()
        },
    );
    let info = other.open(&project.root).unwrap();
    assert_eq!(
        info.read_only_reason,
        Some(ReadOnlyReason::LockedByOtherProcess)
    );
    let second = other.session(&info.session_id).unwrap();
    let state = json!({ "formatVersion": 1, "spellingLanguage": "en-US", "files": {} });
    second.write_editor_state(state).unwrap();
    assert_eq!(
        first.read_editor_state().unwrap().spelling_language,
        Some(Language::EnUs)
    );
    // The snapshot needs write access.
    assert_eq!(
        second
            .take_snapshot_with_text("sections/a.md", "x", SnapshotKind::BeforeSave)
            .unwrap_err()
            .code,
        ErrorCode::ProjectReadOnly
    );
    other.close_all();
    manager.close_all();
}

#[test]
fn a_project_with_no_valid_id_writes_no_editor_state() {
    let project = common::Project::new();
    fs::write(
        project.root.join("panelscribe.yaml"),
        "format_version: 1\nproject_id: NOT-AN-ID\n",
    )
    .unwrap();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let state = json!({ "formatVersion": 1, "spellingLanguage": "en-GB", "files": {} });
    session.write_editor_state(state).unwrap();
    assert_eq!(session.read_editor_state().unwrap().spelling_language, None);
    let written = walk_names(&project.app);
    assert!(
        written
            .iter()
            .all(|name| !name.ends_with("editor-state.json")),
        "{written:?}"
    );
    // The state is still checked.
    assert_eq!(
        session.write_editor_state(json!({})).unwrap_err(),
        AdapterError::input_invalid("state")
    );
    manager.close_all();
}

/// The paths of all files below `folder`.
fn walk_names(folder: &Path) -> Vec<String> {
    let mut names = Vec::new();
    let mut folders = vec![folder.to_path_buf()];
    while let Some(next) = folders.pop() {
        for item in fs::read_dir(&next).unwrap() {
            let path = item.unwrap().path();
            if path.is_dir() {
                folders.push(path);
            } else {
                names.push(path.to_string_lossy().into_owned());
            }
        }
    }
    names
}
