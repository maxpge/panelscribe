//! Checks for IDs (slugs) of figures, panels, tables, sections and other items.
//!
//! The rule is a fixed contract. The TypeScript core uses the same rule:
//! - The ID agrees with `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`.
//! - The length is 1 to 64 characters.
//! - The ID is not a name that Windows reserves for devices.
//!
//! An ID never contains a dot. A dot separates a figure ID and a panel ID,
//! for example `@fig:growth.volume`.
//!
//! The file `tests/data/id-cases.json` has test cases for Rust and TypeScript.

/// The maximum length of an ID, in characters.
pub const MAX_ID_LENGTH: usize = 64;

/// The names that Windows reserves for devices. Windows cannot make a file or folder with these names.
pub const WINDOWS_RESERVED_NAMES: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// The prefixes of references in the text, for example `@fig:growth`.
pub const REFERENCE_PREFIXES: [&str; 7] = ["fig:", "tab:", "eq:", "sec:", "box:", "note:", "vid:"];

/// Return true if `name` is a Windows reserved name. The comparison ignores ASCII case.
pub fn is_windows_reserved_name(name: &str) -> bool {
    WINDOWS_RESERVED_NAMES
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(name))
}

/// Return true if `id` obeys the ID rule.
pub fn is_valid_id(id: &str) -> bool {
    if id.is_empty() || id.len() > MAX_ID_LENGTH {
        return false;
    }
    let bytes = id.as_bytes();
    if !bytes[0].is_ascii_lowercase() {
        return false;
    }
    let mut previous_is_hyphen = false;
    for &byte in bytes {
        match byte {
            b'a'..=b'z' | b'0'..=b'9' => previous_is_hyphen = false,
            b'-' => {
                if previous_is_hyphen {
                    return false;
                }
                previous_is_hyphen = true;
            }
            _ => return false,
        }
    }
    if previous_is_hyphen {
        return false;
    }
    !is_windows_reserved_name(id)
}

/// The reason why an ID is not valid, or `None` for a valid ID. The order of the checks is the order of
/// `explainInvalidId` in `packages/core/src/ids.ts`. The reason is the end of the key `id.problem.<reason>`.
pub fn explain_invalid_id(id: &str) -> Option<&'static str> {
    let length = id.encode_utf16().count();
    if id.is_empty() {
        return Some("empty");
    }
    if length > MAX_ID_LENGTH {
        return Some("too_long");
    }
    if id.contains('.') {
        return Some("contains_dot");
    }
    if id.bytes().any(|byte| byte.is_ascii_uppercase()) {
        return Some("uppercase");
    }
    if id
        .chars()
        .any(|c| !(c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'))
    {
        return Some("invalid_character");
    }
    if !id.as_bytes()[0].is_ascii_lowercase() {
        return Some("must_start_with_letter");
    }
    if id.ends_with('-') || id.contains("--") {
        return Some("hyphen_position");
    }
    if is_windows_reserved_name(id) {
        return Some("reserved_name");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reason_agrees_with_the_rule() {
        let cases = [
            ("", Some("empty")),
            ("a.b", Some("contains_dot")),
            ("Growth", Some("uppercase")),
            ("a_b", Some("invalid_character")),
            ("1a", Some("must_start_with_letter")),
            ("a--b", Some("hyphen_position")),
            ("a-", Some("hyphen_position")),
            ("con", Some("reserved_name")),
            ("growth", None),
        ];
        for (id, reason) in cases {
            assert_eq!(explain_invalid_id(id), reason, "{id}");
            assert_eq!(is_valid_id(id), reason.is_none(), "{id}");
        }
        assert_eq!(explain_invalid_id(&"a".repeat(65)), Some("too_long"));
    }

    #[test]
    fn simple_ids_are_valid() {
        for id in ["a", "growth", "x-up", "growth-model2", "fig1", "a1-b2-c3"] {
            assert!(is_valid_id(id), "{id} must be valid");
        }
    }

    #[test]
    fn ids_with_bad_characters_are_not_valid() {
        for id in [
            "Growth", "a_b", "a.b", "a b", "fig:a", "a/b", "a\\b", "café", "1a", "-a",
        ] {
            assert!(!is_valid_id(id), "{id} must not be valid");
        }
    }

    #[test]
    fn hyphens_must_separate_two_parts() {
        assert!(!is_valid_id("a-"));
        assert!(!is_valid_id("a--b"));
        assert!(!is_valid_id("-"));
        assert!(is_valid_id("a-b"));
    }

    #[test]
    fn length_limit_is_64_characters() {
        assert!(!is_valid_id(""));
        assert!(is_valid_id(&"a".repeat(64)));
        assert!(!is_valid_id(&"a".repeat(65)));
    }

    #[test]
    fn windows_reserved_names_are_not_valid() {
        for name in WINDOWS_RESERVED_NAMES {
            assert!(!is_valid_id(name), "{name} must not be valid");
        }
        assert!(is_windows_reserved_name("CON"));
        assert!(is_windows_reserved_name("Lpt9"));
    }

    #[test]
    fn names_near_the_reserved_names_are_valid() {
        for id in [
            "com0",
            "com10",
            "lpt0",
            "console",
            "auxiliary",
            "null",
            "nul1",
            "prn-a",
        ] {
            assert!(is_valid_id(id), "{id} must be valid");
        }
    }

    #[test]
    fn reference_prefixes_are_not_ids() {
        for prefix in REFERENCE_PREFIXES {
            assert!(prefix.ends_with(':'));
            assert!(!is_valid_id(prefix));
            assert!(is_valid_id(prefix.trim_end_matches(':')));
        }
    }
}
