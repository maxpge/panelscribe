//! The JSON contract: each JSON example in `docs/IPC.md` reads into the Rust type and writes back to
//! the same JSON value.

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use panelscribe_backend::AppInfo;
use panelscribe_backend::editor_state::EditorState;
use panelscribe_backend::errors::AdapterError;
use panelscribe_backend::types::{
    ConflictCopy, HistorySize, ProjectEvent, RecentProject, RecoveryState, RestoreResult,
    SessionInfo, SnapshotResult, TrashEntry, WriteCondition,
};

/// The text of each ```json block of IPC.md, in document order.
fn json_blocks() -> Vec<String> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/IPC.md");
    let text = std::fs::read_to_string(path).unwrap();
    let mut blocks = Vec::new();
    let mut current: Option<String> = None;
    for line in text.lines() {
        match &mut current {
            None if line.trim() == "```json" => current = Some(String::new()),
            Some(block) if line.trim() == "```" => {
                blocks.push(std::mem::take(block));
                current = None;
            }
            Some(block) => {
                block.push_str(line);
                block.push('\n');
            }
            None => {}
        }
    }
    blocks
}

/// Read the JSON into `T`, write it again and compare the two JSON values.
fn round_trip<T: Serialize + DeserializeOwned>(name: &str, text: &str) {
    let value: Value = serde_json::from_str(text).unwrap_or_else(|error| panic!("{name}: {error}"));
    let typed: T =
        serde_json::from_value(value.clone()).unwrap_or_else(|error| panic!("{name}: {error}"));
    let again = serde_json::to_value(&typed).unwrap();
    assert_eq!(again, value, "{name}");
}

#[test]
fn each_example_round_trips() {
    let blocks = json_blocks();
    let names = [
        "AppInfo",
        "SessionInfo",
        "RecentProject",
        "WriteCondition",
        "TrashEntry",
        "SnapshotResult",
        "RestoreResult",
        "HistorySize",
        "RecoveryState",
        "ProjectEvent",
        "ConflictCopy",
        "AdapterError",
        "EditorState",
    ];
    assert_eq!(
        blocks.len(),
        names.len(),
        "IPC.md has a different number of JSON examples. Update this test."
    );
    for (name, block) in names.iter().zip(&blocks) {
        match *name {
            "AppInfo" => round_trip::<AppInfo>(name, block),
            "SessionInfo" => round_trip::<SessionInfo>(name, block),
            "RecentProject" => round_trip::<RecentProject>(name, block),
            "WriteCondition" => {
                let lines: Vec<&str> = block
                    .lines()
                    .filter(|line| !line.trim().is_empty())
                    .collect();
                assert_eq!(lines.len(), 3, "WriteCondition has three forms");
                for line in lines {
                    round_trip::<WriteCondition>(name, line);
                }
            }
            "TrashEntry" => round_trip::<TrashEntry>(name, block),
            "SnapshotResult" => round_trip::<SnapshotResult>(name, block),
            "RestoreResult" => round_trip::<RestoreResult>(name, block),
            "HistorySize" => round_trip::<HistorySize>(name, block),
            "RecoveryState" => round_trip::<RecoveryState>(name, block),
            "ProjectEvent" => round_trip::<ProjectEvent>(name, block),
            "ConflictCopy" => round_trip::<ConflictCopy>(name, block),
            "AdapterError" => round_trip::<AdapterError>(name, block),
            "EditorState" => {
                round_trip::<EditorState>(name, block);
                let value: Value = serde_json::from_str(block).unwrap();
                assert!(EditorState::from_value(value).is_some(), "{name}");
            }
            _ => unreachable!(),
        }
    }
}

#[test]
fn unknown_kinds_are_refused() {
    assert!(serde_json::from_str::<WriteCondition>(r#"{ "kind": "maybe" }"#).is_err());
    assert!(serde_json::from_str::<WriteCondition>(r#"{ "kind": "hash" }"#).is_err());
}
