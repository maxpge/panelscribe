//! R1: stop the helper program during `write-loop` (`docs/M1-DESIGN.md`, Section 7.3).
//!
//! `Child::kill` sends SIGKILL on Unix and calls `TerminateProcess` on Windows. Thus this test runs on
//! the three CI systems.

mod common;

use std::fs;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::time::Duration;

use panelscribe_backend::test_support::{SplitMix64, write_loop_content, write_loop_version};
use panelscribe_backend::types::ProjectAccess;

const SEED: u64 = 0x5eed_0001_2026_1214;
const ROUNDS: usize = 50;
const FILE: &str = "notes/data.md";

#[test]
fn a_stopped_write_loop_leaves_one_complete_version() {
    println!("stop-during-write seed: {SEED:#x}");
    let mut random = SplitMix64::new(SEED);
    let mut pending_rounds = 0;
    for round in 0..ROUNDS {
        let project = common::Project::new();
        project.write(FILE, write_loop_content(0).as_bytes());
        // Step 1.
        let mut child = Command::new(common::helper())
            .args(["write-loop"])
            .arg(&project.app)
            .arg(&project.root)
            .args([FILE, "1000000"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        assert_eq!(lines.next().unwrap().unwrap(), "ready");
        // Step 2.
        let wait = random.range(5, 80);
        std::thread::sleep(Duration::from_millis(wait));
        child.kill().unwrap();
        child.wait().unwrap();
        // Step 3.
        let text = fs::read_to_string(project.root.join(FILE)).unwrap();
        let k_file = write_loop_version(&text)
            .unwrap_or_else(|| panic!("round {round}: the file is not one complete version"));
        // Step 4.
        let manager = common::manager(&project.app);
        let session = common::open(&manager, &project.root);
        assert_eq!(
            session.info().access,
            ProjectAccess::ReadWrite,
            "round {round}"
        );
        assert!(common::no_temporary_files(&project.root), "round {round}");
        // Step 5.
        let state = session.recovery_state().unwrap();
        let newest = state
            .edits
            .iter()
            .filter(|edit| edit.path == FILE)
            .max_by(|a, b| {
                a.recorded_at
                    .cmp(&b.recorded_at)
                    .then_with(|| a.edit_id.cmp(&b.edit_id))
            })
            .cloned();
        let k_log = match &newest {
            Some(edit) => edit
                .preview
                .lines()
                .next()
                .and_then(|line| line.strip_prefix("version "))
                .and_then(|k| k.parse::<u64>().ok())
                .unwrap(),
            None => k_file,
        };
        println!("round {round}: wait {wait} ms, k_file {k_file}, k_log {k_log}");
        assert!(k_file <= k_log && k_log <= k_file + 1, "round {round}");
        // Step 6.
        if let Some(edit) = newest {
            pending_rounds += 1;
            assert_eq!(k_log, k_file + 1, "round {round}");
            session.keep_recovered_edits(&[edit.edit_id]).unwrap();
            let kept = fs::read_to_string(project.root.join(FILE)).unwrap();
            assert_eq!(write_loop_version(&kept), Some(k_file + 1), "round {round}");
        }
        manager.close_all();
    }
    println!("rounds with a pending edit: {pending_rounds} of {ROUNDS}");
}
