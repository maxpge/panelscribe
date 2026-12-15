//! R4: stop the helper program during `snapshot-loop`. The store opens, and each reference points to
//! a complete commit.
//!
//! The helper uses a short quiet period (Section 5.1, step 7). Thus a stop can come in each step of a
//! snapshot, not only in the wait.

mod common;

use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::Duration;

use panelscribe_backend::history::HistoryStore;
use panelscribe_backend::test_support::SplitMix64;
use panelscribe_backend::types::SnapshotKind;

const SEED: u64 = 0x5eed_0004_2026_1214;
const ROUNDS: usize = 12;

#[test]
fn a_stopped_snapshot_loop_leaves_a_valid_store() {
    println!("stop-during-snapshot seed: {SEED:#x}");
    let mut random = SplitMix64::new(SEED);
    let mut rounds_with_a_snapshot = 0;
    for round in 0..ROUNDS {
        let project = common::Project::new();
        for index in 0..40 {
            project.write(
                &format!("data/file-{index}.txt"),
                format!("file {index} {}\n", "x".repeat(index * 100)).as_bytes(),
            );
        }
        let mut child = Command::new(common::helper())
            .arg("snapshot-loop")
            .arg(&project.app)
            .arg(&project.root)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        assert_eq!(lines.next().unwrap().unwrap(), "ready");
        let wait = random.range(10, 1000);
        std::thread::sleep(Duration::from_millis(wait));
        child.kill().unwrap();
        child.wait().unwrap();

        let store_dir = project.root.join(".panelscribe/history");
        let store = HistoryStore::open_or_create(&store_dir).unwrap();
        let list = store.list().unwrap();
        println!("round {round}: wait {wait} ms, {} snapshots", list.len());
        if !list.is_empty() {
            rounds_with_a_snapshot += 1;
        }
        for record in &list {
            store
                .load(&record.info.snapshot_id)
                .unwrap_or_else(|error| panic!("round {round}: {error}"));
        }
        // The session opens, and a new snapshot works.
        let manager = common::manager(&project.app);
        let session = common::open(&manager, &project.root);
        assert!(
            session
                .info()
                .history
                .unwrap()
                .damaged_store_moved_to
                .is_none()
        );
        session
            .take_snapshot(SnapshotKind::Milestone, Some("After"))
            .unwrap();
        assert_eq!(session.list_snapshots().unwrap().len(), list.len() + 1);
        manager.close_all();
    }
    // Some stops must come after a complete snapshot. Else the test examines only the first snapshot.
    assert!(
        rounds_with_a_snapshot > 0,
        "no round has a complete snapshot"
    );
}
