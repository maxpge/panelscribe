//! R5: stop the helper program during `restore`. The next open gives `interruptedChange` with the
//! `before-restore` snapshot, and a restore of that snapshot gives the files from before the restore.

mod common;

use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::Duration;

use panelscribe_backend::test_support::SplitMix64;
use panelscribe_backend::types::{InterruptedKind, SnapshotKind};

const SEED: u64 = 0x5eed_0005_2026_1214;
const ROUNDS: usize = 8;
const FILES: usize = 300;

#[test]
fn a_stopped_restore_can_go_back() {
    println!("stop-during-restore seed: {SEED:#x}");
    let mut random = SplitMix64::new(SEED);
    let mut interrupted = 0;
    for round in 0..ROUNDS {
        let project = common::Project::new();
        for index in 0..FILES {
            project.write(
                &format!("data/part-{}/file-{index}.txt", index % 7),
                format!("old {index}\n{}", "o".repeat(8 * 1024)).as_bytes(),
            );
        }
        let manager = common::manager(&project.app);
        let session = common::open(&manager, &project.root);
        let old = session
            .take_snapshot(SnapshotKind::Milestone, Some("Old"))
            .unwrap();
        for index in 0..FILES {
            project.write(
                &format!("data/part-{}/file-{index}.txt", index % 7),
                format!("new {index}\n{}", "n".repeat(8 * 1024)).as_bytes(),
            );
            if index % 3 == 0 {
                project.write(&format!("extra/file-{index}.txt"), b"extra\n");
            }
        }
        manager.close_all();
        let before = common::tree(&project.root);
        let before_folders = common::folders(&project.root);

        let mut child = Command::new(common::helper())
            .arg("restore")
            .arg(&project.app)
            .arg(&project.root)
            .arg(&old.snapshot.snapshot_id)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        loop {
            let line = lines.next().unwrap().unwrap();
            if line == "restore-started" {
                break;
            }
        }
        let wait = random.range(0, 40);
        std::thread::sleep(Duration::from_millis(wait));
        child.kill().unwrap();
        child.wait().unwrap();
        let finished = lines.any(|line| line.is_ok_and(|line| line == "done"));

        let manager = common::manager(&project.app);
        let session = common::open(&manager, &project.root);
        let info = session.info();
        println!("round {round}: wait {wait} ms, finished {finished}");
        if finished {
            assert!(info.interrupted_change.is_none());
            manager.close_all();
            continue;
        }
        interrupted += 1;
        let change = info.interrupted_change.expect("an interrupted change");
        assert_eq!(change.kind, InterruptedKind::Restore);
        let snapshot_id = change.snapshot_id.unwrap();
        let list = session.list_snapshots().unwrap();
        let snapshot = list
            .iter()
            .find(|item| item.snapshot_id == snapshot_id)
            .unwrap();
        assert_eq!(snapshot.kind, SnapshotKind::BeforeRestore);
        session.restore_snapshot(&snapshot_id).unwrap();
        session.dismiss_interrupted_change().unwrap();
        assert_eq!(common::tree(&project.root), before, "round {round}");
        assert_eq!(
            common::folders(&project.root),
            before_folders,
            "round {round}"
        );
        manager.close_all();
        let manager = common::manager(&project.app);
        assert!(
            common::open(&manager, &project.root)
                .info()
                .interrupted_change
                .is_none()
        );
        manager.close_all();
    }
    println!("interrupted rounds: {interrupted} of {ROUNDS}");
    assert!(
        interrupted * 2 >= ROUNDS,
        "too few rounds stopped during the restore"
    );
}
