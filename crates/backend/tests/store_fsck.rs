//! R14: `git fsck --strict` finds no problem in a history store.
//!
//! The test needs the `git` program. Without it, the test prints a note and passes. The CI sets
//! `PANELSCRIBE_REQUIRE_GIT=1`; then a missing `git` is a failure.

mod common;

use std::fs;
use std::path::Path;
use std::process::Command;

use panelscribe_backend::types::{HistoryLocation, SnapshotKind, WriteCondition};

/// Run `git` with no configuration of the user and no `GIT_*` variable of the test process.
fn git(home: &Path, arguments: &[&str]) -> Option<std::process::Output> {
    let mut command = Command::new("git");
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("GIT_") {
            command.env_remove(name);
        }
    }
    command
        .env("HOME", home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", home.join("gitconfig"))
        .args(arguments)
        .output()
        .ok()
}

#[test]
fn git_fsck_accepts_the_store() {
    let project = common::Project::new();
    let home = project.dir.path().join("home");
    fs::create_dir_all(&home).unwrap();
    if git(&home, &["--version"]).is_none() {
        let required = std::env::var("PANELSCRIBE_REQUIRE_GIT").is_ok_and(|value| value == "1");
        assert!(
            !required,
            "PANELSCRIBE_REQUIRE_GIT is 1, but git is missing"
        );
        println!("git is missing: the test does not run");
        return;
    }
    project.write("data/binary.bin", &[0u8, 1, 2, 255, 254]);
    project.write("data/empty.txt", b"");
    project.write("deep/a/b/c/d.md", b"deep\n");
    project.write("résumé/日本語.md", "unicode\n".as_bytes());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let path = project.root.join("data/run.sh");
        fs::write(&path, "#!/bin/sh\n").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let analysis = project.dir.path().join("analysis");
    fs::create_dir_all(&analysis).unwrap();
    fs::write(analysis.join("plot.png"), b"png").unwrap();
    project.write(
        "figures/plot/figure.yaml",
        b"id: plot\nfile: ../../../analysis/plot.png\n",
    );
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let first = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    session
        .take_snapshot(SnapshotKind::Milestone, Some("Draft: one / two"))
        .unwrap();
    session
        .write_file("notes/a.md", "changed\n", WriteCondition::Any)
        .unwrap();
    session
        .restore_snapshot(&first.snapshot.snapshot_id)
        .unwrap();
    session.run_retention_now().unwrap();

    let check = |store: &Path| {
        let store = store.to_string_lossy().into_owned();
        let output = git(
            &home,
            &[
                "--git-dir",
                &store,
                "fsck",
                "--strict",
                "--no-dangling",
                "--no-progress",
            ],
        )
        .unwrap();
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(output.status.success(), "git fsck: {text}");
        // The store has no branch, so `git` notes that `HEAD` points to an unborn branch. A notice
        // is not a problem. Each other line is a problem.
        let problems: Vec<&str> = text
            .lines()
            .filter(|line| {
                !line.trim().is_empty()
                    && !line.starts_with("notice: HEAD points to an unborn branch")
            })
            .collect();
        assert!(problems.is_empty(), "git fsck: {text}");
        let refs = git(
            &home,
            &["--git-dir", &store, "for-each-ref", "--format=%(refname)"],
        )
        .unwrap();
        let refs = String::from_utf8_lossy(&refs.stdout).into_owned();
        assert_eq!(refs.lines().count(), 3, "{refs}");
        assert!(
            refs.lines()
                .all(|line| line.starts_with("refs/panelscribe/"))
        );
    };
    check(&project.root.join(".panelscribe/history"));
    // The copy in the application data folder also passes.
    let info = session
        .set_history_location(HistoryLocation::AppData)
        .unwrap();
    check(Path::new(&info.path));
    manager.close_all();
}
