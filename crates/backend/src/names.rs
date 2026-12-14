//! The Windows name rules (`docs/M1-DESIGN.md`, Section 10).
//!
//! The TypeScript core uses the same rules. The shared file `tests/data/windows-name-cases.json`
//! has the test cases for Rust and TypeScript.

use crate::errors::{AdapterError, ErrorCode, message_keys};

/// The maximum length of one name, in UTF-16 code units.
pub const MAX_NAME_UTF16: usize = 255;

/// The maximum length of a relative path, in UTF-16 code units.
/// This leaves space for the project folder path in the 260-character limit of many Windows programs.
pub const MAX_RELATIVE_PATH_UTF16: usize = 200;

/// The device names of Windows, in lowercase. The check compares the part of a name before the first
/// dot.
const DEVICE_NAMES: [&str; 32] = [
    "con", "prn", "aux", "nul", "com0", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
    "com8", "com9", "lpt0", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    "com¹", "com²", "com³", "lpt¹", "lpt²", "lpt³", "conin$", "conout$",
];

/// The characters that Windows does not accept in a name, with the control characters U+0000 to U+001F.
const INVALID_CHARACTERS: [char; 9] = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// The problem of a name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NameProblem {
    /// A device name, for example `con` or `nul.txt`.
    WindowsReserved,
    /// A character that Windows does not accept.
    InvalidCharacter(char),
    /// The name ends with a dot or a space.
    TrailingDotOrSpace,
    /// The name has more than 255 UTF-16 code units.
    NameTooLong,
}

impl NameProblem {
    /// The problem code of the shared test cases, for example `windows_reserved`.
    pub fn code(&self) -> &'static str {
        match self {
            NameProblem::WindowsReserved => "windows_reserved",
            NameProblem::InvalidCharacter(_) => "invalid_character",
            NameProblem::TrailingDotOrSpace => "trailing_dot_or_space",
            NameProblem::NameTooLong => "name_too_long",
        }
    }
}

/// Check one name (one part of a path). Return the first problem, or `None`.
pub fn check_windows_name(name: &str) -> Option<NameProblem> {
    let device_part = name.split('.').next().unwrap_or(name).to_lowercase();
    if DEVICE_NAMES.contains(&device_part.as_str()) {
        return Some(NameProblem::WindowsReserved);
    }
    if let Some(character) = invalid_character(name) {
        return Some(NameProblem::InvalidCharacter(character));
    }
    if name.ends_with(['.', ' ']) {
        return Some(NameProblem::TrailingDotOrSpace);
    }
    if utf16_length(name) > MAX_NAME_UTF16 {
        return Some(NameProblem::NameTooLong);
    }
    None
}

/// The first character of `name` that Windows does not accept in a name (rule 2), or `None`.
///
/// No file on Windows has such a name. On Windows, a colon also starts the name of an NTFS stream,
/// and a letter and a colon at the start make a drive-relative path, for example `a:b.md`.
pub fn invalid_character(name: &str) -> Option<char> {
    name.chars()
        .find(|&c| INVALID_CHARACTERS.contains(&c) || u32::from(c) < 0x20)
}

/// Check each part of a relative path, then the length of the full path.
///
/// `/` and `\` separate the parts. The function ignores empty parts and `.` parts.
/// Gives the error of `docs/IPC.md`, Section 9.2, with `path` set to `relative`.
pub fn check_windows_path(relative: &str) -> Result<(), AdapterError> {
    for part in relative.split(['/', '\\']) {
        if part.is_empty() || part == "." || part == ".." {
            continue;
        }
        if let Some(problem) = check_windows_name(part) {
            return Err(name_error(relative, part, &problem));
        }
    }
    if utf16_length(relative) > MAX_RELATIVE_PATH_UTF16 {
        return Err(AdapterError::with_message_key(
            ErrorCode::PathInvalidName,
            message_keys::PATH_TOO_LONG,
        )
        .with_param("path", relative)
        .with_param("limit", MAX_RELATIVE_PATH_UTF16 as i64));
    }
    Ok(())
}

/// The `path.invalid_name` error for one name of a path.
pub fn name_error(relative: &str, name: &str, problem: &NameProblem) -> AdapterError {
    let error = |key: &str| {
        AdapterError::with_message_key(ErrorCode::PathInvalidName, key)
            .with_param("path", relative)
            .with_param("name", name)
    };
    match problem {
        NameProblem::WindowsReserved => error(message_keys::NAME_WINDOWS_RESERVED),
        NameProblem::InvalidCharacter(character) => error(message_keys::NAME_INVALID_CHARACTER)
            .with_param("character", display_character(*character)),
        NameProblem::TrailingDotOrSpace => error(message_keys::NAME_TRAILING_DOT_OR_SPACE),
        NameProblem::NameTooLong => {
            error(message_keys::NAME_TOO_LONG).with_param("limit", MAX_NAME_UTF16 as i64)
        }
    }
}

/// Replace each character that breaks a rule with `_`, and a dot or a space at the end with `_`.
/// A device name gets `_` at the start. An empty name, `.` and `..` give `file`.
pub fn sanitize_name(name: &str) -> String {
    if name.is_empty() || name == "." || name == ".." {
        return "file".to_owned();
    }
    let mut text: String = name
        .chars()
        .map(|c| {
            if INVALID_CHARACTERS.contains(&c) || u32::from(c) < 0x20 {
                '_'
            } else {
                c
            }
        })
        .collect();
    if text.ends_with(['.', ' ']) {
        text.pop();
        text.push('_');
    }
    if check_windows_name(&text) == Some(NameProblem::WindowsReserved) {
        text.insert(0, '_');
    }
    // Keep the name below the length limit. Count UTF-16 code units and stop at a character border.
    let mut length = 0;
    let mut end = text.len();
    for (index, c) in text.char_indices() {
        length += c.len_utf16();
        if length > MAX_NAME_UTF16 {
            end = index;
            break;
        }
    }
    text.truncate(end);
    text
}

/// The text that a message shows for a character. A control character shows as `U+0001`.
pub fn display_character(character: char) -> String {
    if u32::from(character) < 0x20 {
        format!("U+{:04X}", u32::from(character))
    } else {
        character.to_string()
    }
}

/// The number of UTF-16 code units of a text.
pub fn utf16_length(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Cases {
        names: Vec<NameCase>,
        paths: Vec<PathCase>,
    }

    #[derive(Deserialize)]
    struct NameCase {
        name: Option<String>,
        repeat: Option<String>,
        count: Option<usize>,
        problem: Option<String>,
        character: Option<String>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PathCase {
        repeat_part: String,
        parts: usize,
        problem: Option<String>,
    }

    fn cases() -> Cases {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/data/windows-name-cases.json"
        );
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn shared_name_cases_give_the_expected_problem() {
        let cases = cases();
        assert!(cases.names.len() > 20);
        for case in cases.names {
            let name = match (&case.name, &case.repeat, case.count) {
                (Some(name), _, _) => name.clone(),
                (None, Some(repeat), Some(count)) => repeat.repeat(count),
                _ => panic!("a case needs a name or a repeat"),
            };
            let problem = check_windows_name(&name);
            assert_eq!(
                problem.as_ref().map(NameProblem::code),
                case.problem.as_deref(),
                "name {name:?}"
            );
            if let Some(character) = case.character {
                assert_eq!(
                    problem,
                    Some(NameProblem::InvalidCharacter(
                        character.chars().next().unwrap()
                    ))
                );
            }
        }
    }

    #[test]
    fn shared_path_cases_give_the_expected_problem() {
        for case in cases().paths {
            let path = vec![case.repeat_part.as_str(); case.parts].join("/");
            let result = check_windows_path(&path);
            match case.problem.as_deref() {
                None => assert!(result.is_ok(), "{path}"),
                Some("path_too_long") => {
                    let error = result.unwrap_err();
                    assert_eq!(error.message_key, "error.path_too_long");
                    assert_eq!(error.params["limit"], 200.into());
                }
                Some(other) => panic!("unknown problem {other}"),
            }
        }
    }

    #[test]
    fn path_check_names_the_part_with_the_problem() {
        let error = check_windows_path("figures/con/figure.yaml").unwrap_err();
        assert_eq!(error.code, ErrorCode::PathInvalidName);
        assert_eq!(error.message_key, "error.name_windows_reserved");
        assert_eq!(error.params["name"], "con".into());
        assert_eq!(error.params["path"], "figures/con/figure.yaml".into());
        let error = check_windows_path("a\\b:c.md").unwrap_err();
        assert_eq!(error.params["character"], ":".into());
        let error = check_windows_path("a\u{1}.md").unwrap_err();
        assert_eq!(error.params["character"], "U+0001".into());
        assert!(check_windows_path("./results//growth.md").is_ok());
    }

    #[test]
    fn sanitize_gives_names_that_pass_the_rules() {
        for (name, expected) in [
            ("fig2.png", "fig2.png"),
            ("", "file"),
            (".", "file"),
            ("..", "file"),
            ("a:b?.png", "a_b_.png"),
            ("notes.", "notes_"),
            ("notes. ", "notes._"),
            ("con.png", "_con.png"),
        ] {
            let sanitized = sanitize_name(name);
            assert_eq!(sanitized, expected, "{name}");
            assert_eq!(check_windows_name(&sanitized), None, "{name}");
        }
        let long = sanitize_name(&"😀".repeat(200));
        assert!(utf16_length(&long) <= MAX_NAME_UTF16);
        assert_eq!(check_windows_name(&long), None);
    }
}
