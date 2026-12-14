//! R15 to R17: linked files outside the project folder (`docs/M1-DESIGN.md`, Section 5.4).

mod common;

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use panelscribe_backend::clock::SystemClock;
use panelscribe_backend::session::SessionOptions;
use panelscribe_backend::types::{LinkField, LinkedReason, SnapshotKind};

fn figure(project: &common::Project, id: &str, yaml: &str) {
    project.write(&format!("figures/{id}/figure.yaml"), yaml.as_bytes());
}

#[test]
fn a_linked_figure_restores_next_to_the_project() {
    let project = common::Project::new();
    let analysis = project.dir.path().join("analysis");
    fs::create_dir_all(&analysis).unwrap();
    fs::write(analysis.join("fig2.png"), b"old image").unwrap();
    figure(
        &project,
        "fig2",
        "id: fig2\nfile: ../../../analysis/fig2.png\n",
    );
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let milestone = session
        .take_snapshot(SnapshotKind::Milestone, Some("Submitted"))
        .unwrap();
    assert!(milestone.linked_files_not_stored.is_empty());
    assert_eq!(milestone.snapshot.linked_file_count, 1);
    fs::write(analysis.join("fig2.png"), b"new image").unwrap();
    let result = session
        .restore_snapshot(&milestone.snapshot.snapshot_id)
        .unwrap();
    assert_eq!(result.linked_files.len(), 1);
    let linked = &result.linked_files[0];
    assert_eq!(linked.declared_in, "figures/fig2/figure.yaml");
    assert_eq!(linked.field, LinkField::File);
    assert_eq!(linked.link, "../../../analysis/fig2.png");
    let restored_path = linked.restored_path.as_deref().unwrap();
    assert!(
        restored_path.starts_with(".panelscribe/restored/"),
        "{restored_path}"
    );
    assert_eq!(
        fs::read(PathBuf::from(&linked.absolute_path)).unwrap(),
        b"old image"
    );
    assert_eq!(
        fs::read(project.root.join(restored_path)).unwrap(),
        b"old image"
    );
    assert_eq!(fs::read(analysis.join("fig2.png")).unwrap(), b"new image");
    manager.close_all();
}

#[test]
fn hidden_secret_and_wrong_links_are_not_permitted() {
    let project = common::Project::new();
    let outside = project.dir.path().join("outside");
    fs::create_dir_all(outside.join(".hidden")).unwrap();
    fs::write(outside.join(".hidden/plot.png"), b"x").unwrap();
    fs::write(outside.join("secrets.pem"), b"x").unwrap();
    fs::write(outside.join("plot.exe"), b"x").unwrap();
    fs::write(outside.join("table.csv"), b"a,b\n").unwrap();
    figure(
        &project,
        "hidden",
        "file: ../../../outside/.hidden/plot.png\n",
    );
    figure(
        &project,
        "secret",
        "file: ../../../outside/table.csv\nsource_data:\n  - ../../../outside/secrets.pem\n",
    );
    figure(&project, "wrong", "file: ../../../outside/plot.exe\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let mut refused: Vec<(String, LinkField, LinkedReason)> = snapshot
        .linked_files_not_stored
        .iter()
        .map(|item| (item.declared_in.clone(), item.field, item.reason))
        .collect();
    refused.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| format!("{:?}", a.1).cmp(&format!("{:?}", b.1)))
    });
    assert_eq!(
        refused,
        vec![
            (
                "figures/hidden/figure.yaml".to_owned(),
                LinkField::File,
                LinkedReason::NotPermitted
            ),
            (
                "figures/secret/figure.yaml".to_owned(),
                LinkField::File,
                LinkedReason::NotPermitted
            ),
            (
                "figures/secret/figure.yaml".to_owned(),
                LinkField::SourceData,
                LinkedReason::NotPermitted
            ),
            (
                "figures/wrong/figure.yaml".to_owned(),
                LinkField::File,
                LinkedReason::NotPermitted
            ),
        ]
    );
    assert_eq!(snapshot.snapshot.linked_file_count, 0);
    manager.close_all();
}

#[test]
fn missing_folder_and_large_links_are_reported() {
    let project = common::Project::new();
    let outside = project.dir.path().join("outside");
    fs::create_dir_all(outside.join("folder.png")).unwrap();
    fs::write(outside.join("large.png"), vec![1u8; 5000]).unwrap();
    fs::write(outside.join("small.png"), vec![1u8; 10]).unwrap();
    figure(&project, "missing", "file: ../../../outside/missing.png\n");
    figure(&project, "folder", "file: ../../../outside/folder.png\n");
    figure(&project, "large", "file: ../../../outside/large.png\n");
    figure(&project, "small", "file: ../../../outside/small.png\n");
    figure(&project, "inside", "file: ../../notes/a.md\n");
    figure(&project, "absolute", "file: /etc/hostname\n");
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            hash_only_above: 4096,
            ..common::options()
        },
    );
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let mut refused: Vec<(String, LinkedReason)> = snapshot
        .linked_files_not_stored
        .iter()
        .map(|item| (item.declared_in.clone(), item.reason))
        .collect();
    refused.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        refused,
        vec![
            (
                "figures/folder/figure.yaml".to_owned(),
                LinkedReason::NotAFile
            ),
            (
                "figures/large/figure.yaml".to_owned(),
                LinkedReason::TooLarge
            ),
            (
                "figures/missing/figure.yaml".to_owned(),
                LinkedReason::Missing
            ),
        ]
    );
    assert_eq!(snapshot.snapshot.linked_file_count, 1);
    manager.close_all();
}

/// A project in a cloud folder with the default store location `app_data`. A restore writes the old
/// linked files to the local application data folder, not into the project folder. The sync program
/// would send a private file from outside the shared folder to each person who shares it.
#[test]
fn a_restore_in_a_cloud_folder_keeps_old_linked_files_out_of_the_project() {
    let project = common::Project::new();
    // The parent folder of the project is a Dropbox folder.
    fs::write(project.dir.path().join(".dropbox"), "").unwrap();
    let private = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
    fs::write(
        private.path().join("patients.csv"),
        b"id,diagnosis\n1,old\n",
    )
    .unwrap();
    let link = pathdiff(&project.root.join("figures/growth"), private.path()).join("patients.csv");
    figure(
        &project,
        "growth",
        &format!(
            "id: growth\nsource_data: [{}]\n",
            link.display().to_string().replace('\\', "/")
        ),
    );
    let manager = common::manager(&project.app);
    let info = manager.open(&project.root).unwrap();
    assert!(info.cloud.is_some());
    let session = manager.session(&info.session_id).unwrap();
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert_eq!(snapshot.snapshot.linked_file_count, 1);
    fs::write(
        private.path().join("patients.csv"),
        b"id,diagnosis\n1,new\n",
    )
    .unwrap();
    project.write("notes/a.md", b"changed\n");
    let result = session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    assert_eq!(result.linked_files.len(), 1);
    let linked = &result.linked_files[0];
    assert_eq!(linked.restored_path, None);
    let restored = PathBuf::from(&linked.absolute_path);
    let app = fs::canonicalize(&project.app).unwrap();
    assert!(
        fs::canonicalize(&restored).unwrap().starts_with(&app),
        "{}",
        linked.absolute_path
    );
    assert_eq!(fs::read(&restored).unwrap(), b"id,diagnosis\n1,old\n");
    assert!(!project.root.join(".panelscribe/restored").exists());
    // The project folder contains no copy of the private file.
    for (path, bytes) in common::tree(&project.root) {
        assert!(
            !String::from_utf8_lossy(&bytes).contains("diagnosis"),
            "{path}"
        );
    }
    assert_eq!(
        fs::read(private.path().join("patients.csv")).unwrap(),
        b"id,diagnosis\n1,new\n"
    );
    manager.close_all();
}

/// Rule 6: the store is in the project folder of a cloud project. The snapshot does not store a link
/// to a file outside the project folder, also if the file is in the same sync account. The user can
/// share only a part of the account.
#[test]
fn a_shared_store_refuses_a_link_to_the_same_sync_account() {
    let project = common::Project::new();
    fs::write(project.dir.path().join(".dropbox"), "").unwrap();
    // A private folder in the same Dropbox account, next to the project folder.
    let private = project.dir.path().join("private");
    fs::create_dir_all(&private).unwrap();
    fs::write(private.join("tax-return.pdf"), b"%PDF private").unwrap();
    figure(
        &project,
        "growth",
        "id: growth\nfile: ../../../private/tax-return.pdf\n",
    );
    let manager = common::manager(&project.app);
    let info = manager.open(&project.root).unwrap();
    assert!(info.cloud.is_some());
    let session = manager.session(&info.session_id).unwrap();
    session
        .set_history_location(panelscribe_backend::types::HistoryLocation::Project)
        .unwrap();
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert_eq!(snapshot.snapshot.linked_file_count, 0);
    assert_eq!(snapshot.linked_files_not_stored.len(), 1);
    assert_eq!(
        snapshot.linked_files_not_stored[0].reason,
        LinkedReason::OutsideSyncRoot
    );
    manager.close_all();
}

/// The relative path from the folder `from` to `to`, for two existing absolute paths.
fn pathdiff(from: &std::path::Path, to: &std::path::Path) -> PathBuf {
    fs::create_dir_all(from).unwrap();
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
