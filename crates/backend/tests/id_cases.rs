//! Shared ID test cases. The TypeScript core reads the same file:
//! `crates/backend/tests/data/id-cases.json`.

use std::path::Path;

use panelscribe_backend::ids::is_valid_id;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct IdCases {
    valid: Vec<String>,
    invalid: Vec<String>,
}

fn load_cases() -> IdCases {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data/id-cases.json");
    let text = std::fs::read_to_string(&path).expect("the file id-cases.json must exist");
    serde_json::from_str(&text).expect("the file id-cases.json must be valid")
}

#[test]
fn shared_valid_cases_are_valid() {
    let cases = load_cases();
    assert!(!cases.valid.is_empty());
    for id in &cases.valid {
        assert!(is_valid_id(id), "{id:?} must be valid");
    }
}

#[test]
fn shared_invalid_cases_are_not_valid() {
    let cases = load_cases();
    assert!(!cases.invalid.is_empty());
    for id in &cases.invalid {
        assert!(!is_valid_id(id), "{id:?} must not be valid");
    }
}

#[test]
fn shared_cases_include_each_windows_reserved_name() {
    let cases = load_cases();
    for name in panelscribe_backend::ids::WINDOWS_RESERVED_NAMES {
        assert!(
            cases.invalid.iter().any(|id| id == name),
            "{name} is missing"
        );
    }
}
