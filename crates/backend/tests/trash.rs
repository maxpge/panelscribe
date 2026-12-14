//! R25: a crafted trash entry cannot write outside the project or into `.git`
//! (`docs/M1-DESIGN.md`, Section 5.7).

mod common;

use std::fs;

use panelscribe_backend::clock::new_time_id;
use panelscribe_backend::errors::ErrorCode;

fn crafted_entry(project: &common::Project, original: &str, kind: &str) -> String {
    let id = new_time_id(common::START);
    let entry = project.root.join(".panelscribe/trash").join(&id);
    let name = original.rsplit('/').next().unwrap();
    fs::create_dir_all(entry.join("content")).unwrap();
    fs::write(
        entry.join("content").join(name),
        "#!/bin/sh\necho crafted\n",
    )
    .unwrap();
    let json = serde_json::json!({
        "formatVersion": 1,
        "entryId": id,
        "originalPath": original,
        "kind": kind,
        "deletedAt": "2025-12-06T05:46:40.000Z",
        "reason": "delete",
        "fileCount": 1,
        "size": 22
    });
    fs::write(entry.join("entry.json"), json.to_string()).unwrap();
    id
}

#[test]
fn crafted_entries_are_not_entries() {
    let project = common::Project::new();
    project.write(".git/HEAD", b"ref: refs/heads/main\n");
    project.write(".git/hooks/README", b"hooks\n");
    project.write("linked/x", b"keep\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    // A link `notes2` → `.git`.
    common::make_folder_link(&project.root.join(".git"), &project.root.join("notes2"));
    let cases = [
        "../x",
        ".git/hooks/post-checkout",
        "notes2/x",
        "notes2/hooks/x",
        ".panelscribe/x",
    ];
    let before = common::tree(&project.root);
    let outside_before: Vec<_> = fs::read_dir(project.dir.path())
        .unwrap()
        .map(|item| item.unwrap().file_name())
        .collect();
    for original in cases {
        let project_trash = project.root.join(".panelscribe/trash");
        fs::remove_dir_all(&project_trash).ok();
        let id = crafted_entry(&project, original, "file");
        // The list checks the text rules. The link rule needs the disk state at the time of the
        // restore, so only the restore checks it.
        if !original.starts_with("notes2/") {
            let listed = session.list_trash().unwrap();
            assert!(
                listed.iter().all(|entry| entry.entry_id != id),
                "{original} is in the list"
            );
        }
        let error = session.restore_from_trash(&id).unwrap_err();
        assert_eq!(error.code, ErrorCode::TrashNotFound, "{original}");
        assert_eq!(common::tree(&project.root), before, "{original}");
    }
    let outside_after: Vec<_> = fs::read_dir(project.dir.path())
        .unwrap()
        .map(|item| item.unwrap().file_name())
        .collect();
    assert_eq!(outside_before, outside_after);
    assert!(!project.root.join(".git/hooks/post-checkout").exists());
    // ID arguments that are not IDs give the "not found" error.
    for id in ["../x", "", "20251206T054640000Z-ABCDEF12", "x/../../y"] {
        assert_eq!(
            session.restore_from_trash(id).unwrap_err().code,
            ErrorCode::TrashNotFound,
            "{id}"
        );
    }
    manager.close_all();
}
