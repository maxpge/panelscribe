//! Names of conflict copies (`docs/M1-DESIGN.md`, Section 9.3).
//!
//! A sync program makes a conflict copy when two computers change the same file. The scan finds
//! such copies by their names. It never changes a file.

use std::collections::BTreeSet;
use std::path::Path;

use crate::exclude::is_excluded;
use crate::types::{CloudProvider, ConflictCopy, ConflictPattern};

/// The data that some patterns need.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ConflictContext {
    /// The sync program of the project folder, if there is one.
    pub provider: Option<CloudProvider>,
    /// The computer name (`%COMPUTERNAME%` on Windows).
    pub computer_name: Option<String>,
}

impl ConflictContext {
    /// The context of this computer for a project with this sync program.
    pub fn current(provider: Option<CloudProvider>) -> Self {
        ConflictContext {
            provider,
            computer_name: std::env::var("COMPUTERNAME")
                .ok()
                .filter(|name| !name.is_empty()),
        }
    }
}

/// The largest number of items that the scan examines. A larger project gives a partial list.
const MAX_SCAN_ITEMS: usize = 200_000;

/// The sync program that makes names of this pattern.
pub fn pattern_provider(pattern: ConflictPattern) -> CloudProvider {
    match pattern {
        ConflictPattern::DropboxConflictedCopy
        | ConflictPattern::DropboxCaseConflict
        | ConflictPattern::DropboxUnicodeConflict => CloudProvider::Dropbox,
        ConflictPattern::NextcloudConflictedCopy | ConflictPattern::OwncloudConflict => {
            CloudProvider::Nextcloud
        }
        ConflictPattern::SyncthingConflict => CloudProvider::Syncthing,
        ConflictPattern::OnedriveComputerName => CloudProvider::Onedrive,
        ConflictPattern::GoogleDriveConflict | ConflictPattern::GoogleDriveNumbered => {
            CloudProvider::GoogleDrive
        }
        ConflictPattern::IcloudNumbered => CloudProvider::IcloudDrive,
    }
}

/// The ways to split a name into a stem and an extension. The first way uses the last dot. The
/// second way has no extension. A dot at the start of a name does not start an extension.
fn splits(name: &str) -> Vec<(&str, &str)> {
    let mut result = Vec::new();
    if let Some(index) = name.rfind('.')
        && index > 0
    {
        result.push((&name[..index], &name[index..]));
    }
    result.push((name, ""));
    result
}

fn all_digits(text: &str, count: usize) -> bool {
    text.len() == count && text.bytes().all(|byte| byte.is_ascii_digit())
}

/// `<stem> (conflicted copy YYYY-MM-DD HHMMSS)`.
fn nextcloud_stem(stem: &str) -> Option<&str> {
    let inner = stem.strip_suffix(')')?;
    let index = inner.rfind(" (conflicted copy ")?;
    let rest = &inner[index + " (conflicted copy ".len()..];
    let (date, time) = rest.split_once(' ')?;
    let date_parts: Vec<&str> = date.split('-').collect();
    let valid = date_parts.len() == 3
        && all_digits(date_parts[0], 4)
        && all_digits(date_parts[1], 2)
        && all_digits(date_parts[2], 2)
        && all_digits(time, 6);
    (valid && index > 0).then(|| &inner[..index])
}

/// `<stem> (<text>conflicted copy<text>)`.
fn dropbox_stem(stem: &str) -> Option<&str> {
    let inner = stem.strip_suffix(')')?;
    let index = inner.rfind(" (")?;
    let text = &inner[index + 2..];
    (index > 0 && text.contains("conflicted copy")).then(|| &inner[..index])
}

/// `<stem> (Case Conflict)` or `<stem> (Case Conflict <n>)`.
fn case_conflict_stem(stem: &str) -> Option<&str> {
    let inner = stem.strip_suffix(')')?;
    let index = inner.rfind(" (Case Conflict")?;
    let rest = &inner[index + " (Case Conflict".len()..];
    let valid = rest.is_empty()
        || rest
            .strip_prefix(' ')
            .is_some_and(|number| !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()));
    (valid && index > 0).then(|| &inner[..index])
}

/// `<stem> (Unicode Encoding Conflict)`.
fn unicode_conflict_stem(stem: &str) -> Option<&str> {
    stem.strip_suffix(" (Unicode Encoding Conflict)")
        .filter(|base| !base.is_empty())
}

/// `<stem>_conflict-YYYYMMDD-HHMMSS`.
fn owncloud_stem(stem: &str) -> Option<&str> {
    let index = stem.rfind("_conflict-")?;
    let rest = &stem[index + "_conflict-".len()..];
    let (date, time) = rest.split_once('-')?;
    (index > 0 && all_digits(date, 8) && all_digits(time, 6)).then(|| &stem[..index])
}

/// `<stem>.sync-conflict-YYYYMMDD-HHMMSS-<ID>`. The ID has 7 characters from `A-Z` and `0-9`.
fn syncthing_stem(stem: &str) -> Option<&str> {
    let index = stem.rfind(".sync-conflict-")?;
    let rest = &stem[index + ".sync-conflict-".len()..];
    let parts: Vec<&str> = rest.split('-').collect();
    let valid = parts.len() == 3
        && all_digits(parts[0], 8)
        && all_digits(parts[1], 6)
        && parts[2].len() == 7
        && parts[2]
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit());
    (valid && index > 0).then(|| &stem[..index])
}

/// `<stem>-<COMPUTER>`.
fn onedrive_stem<'a>(stem: &'a str, computer_name: Option<&str>) -> Option<&'a str> {
    if let Some(computer) = computer_name
        && let Some(index) = stem.len().checked_sub(computer.len() + 1)
        && stem.is_char_boundary(index)
        && stem[index..].starts_with('-')
        && stem[index + 1..].eq_ignore_ascii_case(computer)
        && index > 0
    {
        return Some(&stem[..index]);
    }
    for prefix in ["-DESKTOP-", "-LAPTOP-"] {
        if let Some(index) = stem.rfind(prefix) {
            let code = &stem[index + prefix.len()..];
            let valid = (7..=8).contains(&code.len())
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit());
            if valid && index > 0 {
                return Some(&stem[..index]);
            }
        }
    }
    None
}

/// `<stem> (<n>)`.
fn numbered_in_brackets_stem(stem: &str) -> Option<&str> {
    let inner = stem.strip_suffix(')')?;
    let index = inner.rfind(" (")?;
    let number = &inner[index + 2..];
    let valid = !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit());
    (valid && index > 0).then(|| &inner[..index])
}

/// `<stem> <n>` with n of 2 or more.
fn icloud_stem(stem: &str) -> Option<&str> {
    let index = stem.rfind(' ')?;
    let number = &stem[index + 1..];
    let valid = !number.is_empty()
        && number.len() <= 9
        && number.bytes().all(|byte| byte.is_ascii_digit())
        && !number.starts_with('0')
        && number.parse::<u32>().is_ok_and(|value| value >= 2);
    (valid && index > 0).then(|| &stem[..index])
}

/// Classify one file name. The result is the pattern and the original name in the same folder.
/// `exists` answers for a name in the same folder.
pub fn classify_conflict_name(
    name: &str,
    context: &ConflictContext,
    exists: &dyn Fn(&str) -> bool,
) -> Option<(ConflictPattern, String)> {
    type StemRule = fn(&str) -> Option<&str>;
    let always: [(ConflictPattern, StemRule); 6] = [
        (ConflictPattern::NextcloudConflictedCopy, nextcloud_stem),
        (ConflictPattern::DropboxConflictedCopy, dropbox_stem),
        (ConflictPattern::DropboxCaseConflict, case_conflict_stem),
        (
            ConflictPattern::DropboxUnicodeConflict,
            unicode_conflict_stem,
        ),
        (ConflictPattern::OwncloudConflict, owncloud_stem),
        (ConflictPattern::SyncthingConflict, syncthing_stem),
    ];
    // The order of the table in Section 9.3. The rule for nextcloud_conflicted_copy comes first.
    for (pattern, rule) in always {
        for (stem, extension) in splits(name) {
            if let Some(base) = rule(stem) {
                return Some((pattern, format!("{base}{extension}")));
            }
        }
    }
    let provider = context.provider?;
    let with_original = |pattern: ConflictPattern, base: &str, extension: &str| {
        let original = format!("{base}{extension}");
        exists(&original).then_some((pattern, original))
    };
    for (stem, extension) in splits(name) {
        let found = match provider {
            CloudProvider::Onedrive => onedrive_stem(stem, context.computer_name.as_deref())
                .and_then(|base| {
                    with_original(ConflictPattern::OnedriveComputerName, base, extension)
                }),
            CloudProvider::GoogleDrive => {
                if let Some(base) = stem.strip_prefix("[Conflict] ").filter(|b| !b.is_empty()) {
                    Some((
                        ConflictPattern::GoogleDriveConflict,
                        format!("{base}{extension}"),
                    ))
                } else {
                    numbered_in_brackets_stem(stem).and_then(|base| {
                        with_original(ConflictPattern::GoogleDriveNumbered, base, extension)
                    })
                }
            }
            CloudProvider::IcloudDrive => icloud_stem(stem)
                .and_then(|base| with_original(ConflictPattern::IcloudNumbered, base, extension)),
            _ => None,
        };
        if found.is_some() {
            return found;
        }
    }
    None
}

/// Find the conflict copies in one folder of the project, with no recursion. `relative` is the
/// normal relative path of the folder ("" for the root).
pub fn scan_folder(root: &Path, relative: &str, context: &ConflictContext) -> Vec<ConflictCopy> {
    let folder = if relative.is_empty() {
        root.to_path_buf()
    } else {
        root.join(relative)
    };
    let Ok(items) = std::fs::read_dir(&folder) else {
        return Vec::new();
    };
    let mut files = Vec::new();
    let mut names = BTreeSet::new();
    for item in items.take(MAX_SCAN_ITEMS).flatten() {
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        if item.file_type().is_ok_and(|kind| kind.is_file()) {
            files.push(name.clone());
        }
        names.insert(name);
    }
    let join = |name: &str| {
        if relative.is_empty() {
            name.to_owned()
        } else {
            format!("{relative}/{name}")
        }
    };
    let mut copies = Vec::new();
    for name in files {
        let path = join(&name);
        let parts: Vec<&str> = path.split('/').collect();
        if is_excluded(&parts) {
            continue;
        }
        let exists = |other: &str| names.contains(other);
        if let Some((pattern, original)) = classify_conflict_name(&name, context, &exists) {
            copies.push(ConflictCopy {
                path,
                original_path: names.contains(&original).then(|| join(&original)),
                pattern,
                provider: pattern_provider(pattern),
            });
        }
    }
    copies.sort_by(|a, b| a.path.cmp(&b.path));
    copies
}

/// Find the conflict copies in the project folder. It does not follow links and skips the
/// excluded folders (`exclude.rs`).
pub fn scan_conflict_copies(root: &Path, context: &ConflictContext) -> Vec<ConflictCopy> {
    let mut copies = Vec::new();
    let mut folders = vec![String::new()];
    let mut seen = 0usize;
    while let Some(relative) = folders.pop() {
        copies.extend(scan_folder(root, &relative, context));
        let folder = if relative.is_empty() {
            root.to_path_buf()
        } else {
            root.join(&relative)
        };
        let Ok(items) = std::fs::read_dir(&folder) else {
            continue;
        };
        for item in items.flatten() {
            seen += 1;
            if seen > MAX_SCAN_ITEMS {
                break;
            }
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if !item.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            let child = if relative.is_empty() {
                name
            } else {
                format!("{relative}/{name}")
            };
            let parts: Vec<&str> = child.split('/').collect();
            if !is_excluded(&parts) {
                folders.push(child);
            }
        }
    }
    copies.sort_by(|a, b| a.path.cmp(&b.path));
    copies
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        name: String,
        provider: Option<CloudProvider>,
        #[serde(default)]
        computer_name: Option<String>,
        #[serde(default)]
        original_exists: Option<bool>,
        pattern: Option<ConflictPattern>,
        #[serde(default)]
        original: Option<String>,
    }

    #[test]
    fn shared_conflict_cases_give_the_expected_pattern() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/data/conflict-cases.json"
        );
        let cases: Vec<Case> =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in &cases {
            let context = ConflictContext {
                provider: case.provider,
                computer_name: case.computer_name.clone(),
            };
            let exists_value = case.original_exists.unwrap_or(true);
            let exists = |_: &str| exists_value;
            let found = classify_conflict_name(&case.name, &context, &exists);
            assert_eq!(
                found.as_ref().map(|f| f.0),
                case.pattern,
                "name {}",
                case.name
            );
            if case.pattern.is_some() {
                assert_eq!(found.map(|f| f.1), case.original, "name {}", case.name);
            }
        }
        println!("conflict cases: {}", cases.len());
        assert_eq!(cases.len(), 21);
    }

    #[test]
    fn names_with_no_extension_are_classified() {
        let context = ConflictContext::default();
        let no = |_: &str| false;
        assert_eq!(
            classify_conflict_name("notes (conflicted copy)", &context, &no),
            Some((ConflictPattern::DropboxConflictedCopy, "notes".to_owned()))
        );
        assert_eq!(
            classify_conflict_name("v1.2 (conflicted copy)", &context, &no),
            Some((ConflictPattern::DropboxConflictedCopy, "v1.2".to_owned()))
        );
        assert_eq!(
            classify_conflict_name("notes.sync-conflict-20261214-093000-ABCDEFG", &context, &no),
            Some((ConflictPattern::SyncthingConflict, "notes".to_owned()))
        );
        assert_eq!(
            classify_conflict_name(" (conflicted copy).md", &context, &no),
            None
        );
    }

    #[test]
    fn scan_finds_copies_and_skips_excluded_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("results")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(root.join(".panelscribe/history")).unwrap();
        std::fs::write(root.join("results/growth.md"), "a").unwrap();
        std::fs::write(
            root.join("results/growth (Ada's conflicted copy 2026-12-14).md"),
            "b",
        )
        .unwrap();
        std::fs::write(root.join("x_conflict-20160101-153110.md"), "c").unwrap();
        std::fs::write(root.join(".git/HEAD (conflicted copy).md"), "d").unwrap();
        std::fs::write(
            root.join(".panelscribe/history/x (conflicted copy).md"),
            "e",
        )
        .unwrap();
        let copies = scan_conflict_copies(root, &ConflictContext::default());
        assert_eq!(
            copies,
            vec![
                ConflictCopy {
                    path: "results/growth (Ada's conflicted copy 2026-12-14).md".to_owned(),
                    original_path: Some("results/growth.md".to_owned()),
                    pattern: ConflictPattern::DropboxConflictedCopy,
                    provider: CloudProvider::Dropbox,
                },
                ConflictCopy {
                    path: "x_conflict-20160101-153110.md".to_owned(),
                    original_path: None,
                    pattern: ConflictPattern::OwncloudConflict,
                    provider: CloudProvider::Nextcloud,
                },
            ]
        );
    }

    #[test]
    fn scan_uses_the_folder_list_for_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("growth.md"), "a").unwrap();
        std::fs::write(root.join("growth 2.md"), "b").unwrap();
        std::fs::write(root.join("other 3.md"), "c").unwrap();
        let context = ConflictContext {
            provider: Some(CloudProvider::IcloudDrive),
            computer_name: None,
        };
        let copies = scan_conflict_copies(root, &context);
        assert_eq!(copies.len(), 1);
        assert_eq!(copies[0].path, "growth 2.md");
        assert_eq!(copies[0].original_path.as_deref(), Some("growth.md"));
    }
}
