//! The head of `panelscribe.yaml`: format version, project ID and title.
//!
//! The backend reads YAML only for these fields (`docs/M1-DESIGN.md`, Section 3.2).
//! `serde-saphyr` refuses duplicate keys, and its default budget stops an alias bomb.

use std::path::Path;

use serde::Deserialize;

use crate::errors::AdapterError;
use crate::project_fs::{MAX_YAML_BYTES, read_limited, resolve_frontend_path};

/// The format version that this version of the application writes (`FORMAT_VERSION` in TypeScript).
pub const SUPPORTED_FORMAT_VERSION: u32 = 1;

/// The name of the project file.
pub const PROJECT_FILE: &str = "panelscribe.yaml";

/// The valid head of a project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectHead {
    /// The format version.
    pub format_version: u32,
    /// The project ID: a lowercase UUID.
    pub project_id: String,
    /// The title, or an empty text.
    pub title: String,
}

/// The fields of the head as the file gives them, also if some are not valid.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct HeadFields {
    /// False if the file is not valid YAML, is too large, or is not a mapping.
    pub yaml_valid: bool,
    /// The project ID if it is a lowercase UUID.
    pub project_id: Option<String>,
    /// The format version if it is an integer.
    pub format_version: Option<i64>,
    /// The title if it is a text.
    pub title: Option<String>,
}

impl HeadFields {
    /// The valid head, or `None` if a field is not valid.
    pub fn head(&self) -> Option<ProjectHead> {
        if !self.yaml_valid {
            return None;
        }
        let version = u32::try_from(self.format_version?)
            .ok()
            .filter(|v| *v >= 1)?;
        Some(ProjectHead {
            format_version: version,
            project_id: self.project_id.clone()?,
            title: self.title.clone().unwrap_or_default(),
        })
    }
}

/// The result of the format gate.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FormatGate {
    /// The application can write the project.
    Current,
    /// The project has an older format. A migration must run first.
    NeedsMigration {
        /// The version in the file.
        found: u32,
    },
    /// The project has a newer format.
    TooNew {
        /// The version in the file.
        found: u32,
    },
    /// The version is missing, less than 1, or not an integer.
    Invalid,
}

/// The fields with the types of the schema. `format_version` reads any value, so that the head shows
/// `null` for a value that is not an integer. A text field reads with the YAML 1.2 rules: `no` is a text.
#[derive(Deserialize)]
struct RawHead {
    format_version: Option<serde_json::Value>,
    project_id: Option<String>,
    title: Option<String>,
}

/// Read the fields of the head from the text of `panelscribe.yaml`.
pub fn parse_head_fields(text: &str) -> HeadFields {
    let options = serde_saphyr::Options::default();
    let Ok(raw) = serde_saphyr::from_str_with_options::<RawHead>(text, options) else {
        return HeadFields::default();
    };
    HeadFields {
        yaml_valid: true,
        project_id: raw.project_id.filter(|id| is_project_id(id)),
        format_version: raw.format_version.and_then(|value| value.as_i64()),
        title: raw.title,
    }
}

/// Read the fields of the head of a project.
///
/// Err(`project.file_missing`) if the file is missing. A file larger than 1 MiB is not valid.
pub fn read_head_fields(root: &Path) -> Result<HeadFields, AdapterError> {
    let path = resolve_frontend_path(root, PROJECT_FILE)?;
    match std::fs::symlink_metadata(&path) {
        Err(error) if crate::paths::is_missing(&error) => {
            return Err(AdapterError::project_file_missing());
        }
        Err(error) => return Err(AdapterError::from_io(&error, PROJECT_FILE)),
        Ok(_) => {}
    }
    let bytes = read_limited(&path, MAX_YAML_BYTES)
        .map_err(|error| AdapterError::from_io(&error, PROJECT_FILE))?;
    let Some(bytes) = bytes else {
        return Ok(HeadFields::default());
    };
    let Ok(text) = String::from_utf8(bytes) else {
        return Ok(HeadFields::default());
    };
    Ok(parse_head_fields(&text))
}

/// Err(`path.not_found`) if the file is missing. Ok(None) if the YAML or a head field is not valid.
pub fn read_project_head(root: &Path) -> Result<Option<ProjectHead>, AdapterError> {
    match read_head_fields(root) {
        Ok(fields) => Ok(fields.head()),
        Err(error) if error.code == crate::ErrorCode::ProjectFileMissing => {
            Err(AdapterError::not_found(PROJECT_FILE))
        }
        Err(error) => Err(error),
    }
}

/// Compare the version of the file with the supported version.
pub fn format_gate(found: Option<i64>, supported: u32) -> FormatGate {
    let Some(found) = found.and_then(|value| u32::try_from(value).ok()) else {
        return FormatGate::Invalid;
    };
    if found < 1 {
        FormatGate::Invalid
    } else if found < supported {
        FormatGate::NeedsMigration { found }
    } else if found > supported {
        FormatGate::TooNew { found }
    } else {
        FormatGate::Current
    }
}

/// True for a lowercase UUID: `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`.
/// The backend uses the project ID in a path. Thus a value such as `../x` must never pass.
pub fn is_project_id(text: &str) -> bool {
    is_uuid(text, false)
}

fn is_uuid(text: &str, any_case: bool) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, &byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => {
                byte.is_ascii_digit()
                    || (b'a'..=b'f').contains(&byte)
                    || (any_case && (b'A'..=b'F').contains(&byte))
            }
        })
}

/// A new random project ID.
pub fn new_project_id() -> String {
    uuid::Uuid::new_v4().hyphenated().to_string()
}

/// Replace the UUID on the one top-level line `project_id: <uuid>`.
///
/// The line must agree with `^project_id:[ \t]*(["']?)<uuid>\1[ \t]*(#.*)?$`. A byte order mark at the
/// start of the file stays. A line can end with `\n` or `\r\n`. All other bytes stay the same.
/// `None` if no such line exists, or if more than one exists.
pub fn replace_project_id_line(text: &str, new_id: &str) -> Option<String> {
    let mut found: Option<(usize, usize)> = None;
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        let start = if offset == 0 && line.starts_with('\u{feff}') {
            '\u{feff}'.len_utf8()
        } else {
            0
        };
        let content = line[start..].trim_end_matches('\n').trim_end_matches('\r');
        if content.starts_with("project_id:") {
            let uuid_range = uuid_range_of_line(content)?;
            if found.is_some() {
                return None;
            }
            found = Some((offset + start + uuid_range.0, offset + start + uuid_range.1));
        }
        offset += line.len();
    }
    let (start, end) = found?;
    let mut result = String::with_capacity(text.len());
    result.push_str(&text[..start]);
    result.push_str(new_id);
    result.push_str(&text[end..]);
    Some(result)
}

/// The byte range of the UUID in a `project_id:` line, or `None` if the line has a different form.
fn uuid_range_of_line(line: &str) -> Option<(usize, usize)> {
    let rest_start = "project_id:".len();
    let rest = &line[rest_start..];
    let value_start = rest_start + (rest.len() - rest.trim_start_matches([' ', '\t']).len());
    let value = &line[value_start..];
    let quote = value.chars().next().filter(|c| *c == '"' || *c == '\'');
    let uuid_start = value_start + quote.map_or(0, char::len_utf8);
    let uuid = line.get(uuid_start..uuid_start + 36)?;
    if !is_uuid(uuid, true) {
        return None;
    }
    let mut after = &line[uuid_start + 36..];
    if let Some(quote) = quote {
        after = after.strip_prefix(quote)?;
    }
    let after = after.trim_start_matches([' ', '\t']);
    if !(after.is_empty() || after.starts_with('#')) {
        return None;
    }
    // A comment must follow a space or a tab in YAML. "x#y" would be a part of the value.
    if after.starts_with('#') && !line[..line.len() - after.len()].ends_with([' ', '\t']) {
        return None;
    }
    Some((uuid_start, uuid_start + 36))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b";
    const NEW: &str = "00000000-1111-4222-8333-444444444444";

    #[test]
    fn valid_head_reads_all_fields() {
        let fields = parse_head_fields(&format!(
            "format_version: 1\nproject_id: {ID}\ntitle: X drives growth\nauthors: []\n"
        ));
        assert_eq!(
            fields.head(),
            Some(ProjectHead {
                format_version: 1,
                project_id: ID.into(),
                title: "X drives growth".into()
            })
        );
    }

    #[test]
    fn yaml_1_2_rules_apply() {
        // In YAML 1.2, "no" is a text, not false. The title stays a text.
        let fields =
            parse_head_fields(&format!("format_version: 1\nproject_id: {ID}\ntitle: no\n"));
        assert_eq!(fields.title.as_deref(), Some("no"));
    }

    #[test]
    fn fields_that_are_not_valid_give_no_head() {
        for text in [
            format!("format_version: '1'\nproject_id: {ID}\n"),
            format!("format_version: 1.5\nproject_id: {ID}\n"),
            format!("format_version: 0\nproject_id: {ID}\n"),
            "format_version: 1\nproject_id: ../x\n".to_owned(),
            format!("format_version: 1\nproject_id: {}\n", ID.to_uppercase()),
            format!("project_id: {ID}\n"),
            "- a\n- b\n".to_owned(),
            "format_version: [1\n".to_owned(),
        ] {
            assert_eq!(parse_head_fields(&text).head(), None, "{text}");
        }
    }

    #[test]
    fn duplicate_keys_make_the_yaml_not_valid() {
        let fields = parse_head_fields(&format!(
            "format_version: 1\nproject_id: {ID}\nformat_version: 2\n"
        ));
        assert!(!fields.yaml_valid);
        assert_eq!(fields.head(), None);
    }

    #[test]
    fn alias_bomb_stops_and_gives_no_head() {
        let mut text = String::from("a: &a [x, x, x, x, x, x, x, x, x, x]\n");
        let mut previous = 'a';
        for name in 'b'..='p' {
            let list = vec![format!("*{previous}"); 10].join(", ");
            text.push_str(&format!("{name}: &{name} [{list}]\n"));
            previous = name;
        }
        text.push_str(&format!("format_version: 1\nproject_id: {ID}\n"));
        let start = std::time::Instant::now();
        let fields = parse_head_fields(&text);
        assert!(start.elapsed() < std::time::Duration::from_secs(10));
        assert!(!fields.yaml_valid);
    }

    #[test]
    fn format_gate_compares_the_versions() {
        assert_eq!(format_gate(Some(1), 1), FormatGate::Current);
        assert_eq!(
            format_gate(Some(1), 2),
            FormatGate::NeedsMigration { found: 1 }
        );
        assert_eq!(format_gate(Some(3), 2), FormatGate::TooNew { found: 3 });
        assert_eq!(format_gate(None, 1), FormatGate::Invalid);
        assert_eq!(format_gate(Some(0), 1), FormatGate::Invalid);
        assert_eq!(format_gate(Some(-1), 1), FormatGate::Invalid);
    }

    #[test]
    fn project_id_line_edit_keeps_all_other_bytes() {
        let text = format!("# Project\nformat_version: 1\nproject_id: {ID}\ntitle: X\n");
        let changed = replace_project_id_line(&text, NEW).unwrap();
        assert_eq!(changed, text.replace(ID, NEW));
    }

    #[test]
    fn project_id_line_edit_keeps_crlf_bom_quotes_and_comments() {
        let text = format!("\u{feff}project_id: \"{ID}\"  # copy\r\nformat_version: 1\r\n");
        let changed = replace_project_id_line(&text, NEW).unwrap();
        assert_eq!(
            changed,
            format!("\u{feff}project_id: \"{NEW}\"  # copy\r\nformat_version: 1\r\n")
        );
        let text = format!("project_id:\t'{ID}'");
        assert_eq!(
            replace_project_id_line(&text, NEW).unwrap(),
            format!("project_id:\t'{NEW}'")
        );
    }

    #[test]
    fn project_id_line_edit_refuses_other_forms() {
        for text in [
            "title: X\n".to_owned(),
            format!("  project_id: {ID}\n"),
            format!("project_id: {ID}\nproject_id: {ID}\n"),
            format!("project_id: \"{ID}'\n"),
            format!("project_id: {ID} x\n"),
            format!("project_id: {ID}#x\n"),
            "project_id: ../x\n".to_owned(),
            format!("project_id: [{ID}]\n"),
        ] {
            assert_eq!(replace_project_id_line(&text, NEW), None, "{text:?}");
        }
    }

    #[test]
    fn new_project_ids_are_lowercase_uuids() {
        let id = new_project_id();
        assert!(is_project_id(&id), "{id}");
        assert_ne!(id, new_project_id());
    }

    #[test]
    fn missing_project_file_gives_file_missing() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            read_head_fields(dir.path()).unwrap_err().code,
            crate::ErrorCode::ProjectFileMissing
        );
        assert_eq!(
            read_project_head(dir.path()).unwrap_err().code,
            crate::ErrorCode::PathNotFound
        );
        std::fs::write(
            dir.path().join(PROJECT_FILE),
            format!("format_version: 1\nproject_id: {ID}\ntitle: T\n"),
        )
        .unwrap();
        assert_eq!(read_project_head(dir.path()).unwrap().unwrap().title, "T");
    }

    #[test]
    fn project_file_larger_than_the_limit_is_not_valid() {
        let dir = tempfile::tempdir().unwrap();
        let mut text = format!("format_version: 1\nproject_id: {ID}\n# ");
        text.push_str(&"x".repeat(MAX_YAML_BYTES as usize));
        std::fs::write(dir.path().join(PROJECT_FILE), text).unwrap();
        assert!(!read_head_fields(dir.path()).unwrap().yaml_valid);
    }
}
