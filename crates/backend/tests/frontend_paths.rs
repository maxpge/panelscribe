//! R19 and the Windows name rules: each file command refuses reserved paths
//! (`docs/M1-DESIGN.md`, Sections 7.5 and 10).

mod common;

use std::fs;

use panelscribe_backend::errors::{AdapterError, ErrorCode};
use panelscribe_backend::project_fs::{list_project_dir, read_text_file};
use panelscribe_backend::session::Session;
use panelscribe_backend::types::WriteCondition;

/// Reserved paths. `.git:x` also has a character that Windows refuses in a name. The rules for reserved
/// names come first in each command, also on Windows.
const RESERVED: [&str; 10] = [
    ".git/config",
    ".git:x/config",
    ".GIT/HEAD",
    "sub/.git/x",
    ".git./config",
    ".git /config",
    "GIT~1/config",
    ".panelscribe/history/HEAD",
    ".Panelscribe/x",
    "PANELS~1/x",
];

/// Each file command with `path`. Each result must be an error.
fn all_commands(
    session: &Session,
    root: &std::path::Path,
    path: &str,
) -> Vec<(&'static str, AdapterError)> {
    let mut errors = Vec::new();
    let mut check = |name: &'static str, result: Result<(), AdapterError>| match result {
        Ok(()) => panic!("{name} accepted {path}"),
        Err(error) => errors.push((name, error)),
    };
    check("read_project_text", session.read_text(path).map(|_| ()));
    check(
        "write_project_file",
        session
            .write_file(path, "x\n", WriteCondition::Any)
            .map(|_| ()),
    );
    check("record_edit", session.record_edit(path, "x\n", None));
    check("create_project_folder", session.create_folder(path));
    check("delete_to_trash", session.delete_to_trash(path).map(|_| ()));
    check("read_project_file", read_text_file(root, path).map(|_| ()));
    check("list_project_dir", list_project_dir(root, path).map(|_| ()));
    errors
}

fn make_targets(project: &common::Project) {
    project.write(".git/config", b"[core]\n");
    project.write(".git/HEAD", b"ref: refs/heads/main\n");
    project.write("sub/.git/x", b"x");
    project.write(".vscode/tasks.json", b"{}");
}

#[test]
fn reserved_paths_are_refused() {
    let project = common::Project::new();
    make_targets(&project);
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let root = session.root().to_path_buf();
    let git_before = common::tree(&project.root.join(".git"));
    for path in RESERVED {
        for (command, error) in all_commands(&session, &root, path) {
            assert_eq!(
                error.code,
                ErrorCode::PathReserved,
                "{command} {path}: {error:?}"
            );
            assert_eq!(error.message_key, "error.path_reserved", "{command} {path}");
        }
    }
    for path in [".vscode/tasks.json", ".vscode/a:b.md"] {
        for (command, error) in all_commands(&session, &root, path) {
            assert_eq!(error.code, ErrorCode::PathReserved, "{command} {path}");
            assert_eq!(error.message_key, "error.path_hidden", "{command} {path}");
        }
    }
    assert_eq!(common::tree(&project.root.join(".git")), git_before);
    assert_eq!(
        fs::read(project.root.join(".vscode/tasks.json")).unwrap(),
        b"{}"
    );
    manager.close_all();
}

#[test]
fn a_link_to_git_is_refused() {
    let project = common::Project::new();
    make_targets(&project);
    fs::remove_dir_all(project.root.join("notes")).unwrap();
    common::make_folder_link(&project.root.join(".git"), &project.root.join("notes"));
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let root = session.root().to_path_buf();
    for path in ["notes/config", "notes/hooks/post-checkout", "notes/new"] {
        for (command, error) in all_commands(&session, &root, path) {
            assert_eq!(
                error.code,
                ErrorCode::PathReserved,
                "{command} {path}: {error:?}"
            );
        }
    }
    assert_eq!(
        fs::read(project.root.join(".git/config")).unwrap(),
        b"[core]\n"
    );
    assert!(!project.root.join(".git/new").exists());
    manager.close_all();
}

#[test]
fn paths_outside_the_project_are_refused() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let root = session.root().to_path_buf();
    // On Windows, `C:x.md` and `D:x.md` are drive-relative paths. A join with such a path replaces the
    // project root, so each command must refuse them, also `delete_to_trash`.
    for path in [
        "../x.md",
        "notes/../../x.md",
        "/etc/hostname",
        "C:x.md",
        "D:x.md",
    ] {
        for (command, error) in all_commands(&session, &root, path) {
            assert!(
                matches!(
                    error.code,
                    ErrorCode::PathOutsideProject | ErrorCode::PathReserved
                ),
                "{command} {path}: {error:?}"
            );
        }
    }
    assert!(!project.dir.path().join("x.md").exists());
    manager.close_all();
}

#[test]
fn new_names_follow_the_windows_rules() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let cases = [
        ("notes/con.md", "error.name_windows_reserved"),
        ("notes/NUL", "error.name_windows_reserved"),
        ("notes/a:b.md", "error.name_invalid_character"),
        ("notes/a?.md", "error.name_invalid_character"),
        ("notes/trailing.", "error.name_trailing_dot_or_space"),
        ("notes/trailing ", "error.name_trailing_dot_or_space"),
    ];
    for (path, key) in cases {
        let error = session
            .write_file(path, "x\n", WriteCondition::Absent)
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::PathInvalidName, "{path}");
        assert_eq!(error.message_key, key, "{path}");
    }
    let long = format!("notes/{}.md", "a".repeat(260));
    assert_eq!(
        session
            .write_file(&long, "x\n", WriteCondition::Absent)
            .unwrap_err()
            .message_key,
        "error.name_too_long"
    );
    let deep = format!("notes/{}/x.md", ["abcdefghij"; 20].join("/"));
    assert_eq!(
        session
            .write_file(&deep, "x\n", WriteCondition::Absent)
            .unwrap_err()
            .message_key,
        "error.path_too_long"
    );
    // A folder name must also be a valid ID.
    assert_eq!(
        session.create_folder("figures/aux").unwrap_err().code,
        ErrorCode::IdInvalid
    );
    assert!(!project.root.join("figures").exists());
    manager.close_all();
}
