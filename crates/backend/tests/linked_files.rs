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
    assert!(
        linked.restored_path.starts_with(".panelscribe/restored/"),
        "{}",
        linked.restored_path
    );
    assert_eq!(
        fs::read(PathBuf::from(&linked.absolute_path)).unwrap(),
        b"old image"
    );
    assert_eq!(
        fs::read(project.root.join(&linked.restored_path)).unwrap(),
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
