//! The names that snapshots and the file watcher ignore.
//!
//! `docs/FORMAT.md`, Section 12.1 (rules for project files) and Section 12.4 (files of the operating
//! system and of sync programs) give the rules.

use crate::atomic::TEMP_FILE_PREFIX;

/// The names of files of the operating system and of sync programs. `*` is zero or more characters.
/// The comparison ignores case.
pub const SYSTEM_NAME_PATTERNS: [&str; 26] = [
    // macOS
    ".DS_Store",
    "Icon\r",
    "._*",
    ".fseventsd",
    ".Spotlight-V100",
    ".TemporaryItems",
    ".Trashes",
    // Windows
    "Thumbs.db",
    "desktop.ini",
    "$RECYCLE.BIN",
    "System Volume Information",
    // Office programs
    "~$*",
    ".~lock.*#",
    // Dropbox
    ".dropbox",
    ".dropbox.attr",
    ".dropbox.cache",
    // Syncthing
    ".stfolder",
    ".stversions",
    // Nextcloud and ownCloud
    ".sync_*.db*",
    "._sync_*.db*",
    ".owncloudsync.log*",
    // iCloud Drive
    ".*.icloud",
    // Google Drive
    ".tmp.drivedownload",
    ".tmp.driveupload",
    // Linux desktops
    ".Trash",
    ".Trash-*",
];

/// True if the name is a file of the operating system or of a sync program (Section 12.4).
pub fn is_system_name(name: &str) -> bool {
    SYSTEM_NAME_PATTERNS
        .iter()
        .any(|pattern| glob_match_ignore_case(pattern, name))
}

/// The code points that HFS+ ignores in a name. On HFS+, `.g\u{200c}it` is the folder `.git`. Git
/// uses the same list (`is_hfs_dotgit` in `utf8.c`).
const HFS_IGNORABLE: [char; 16] = [
    '\u{200c}', '\u{200d}', '\u{200e}', '\u{200f}', '\u{202a}', '\u{202b}', '\u{202c}', '\u{202d}',
    '\u{202e}', '\u{206a}', '\u{206b}', '\u{206c}', '\u{206d}', '\u{206e}', '\u{206f}', '\u{feff}',
];

/// The name without the code points that HFS+ ignores.
pub fn without_hfs_ignorables(name: &str) -> String {
    name.chars()
        .filter(|character| !HFS_IGNORABLE.contains(character))
        .collect()
}

/// True if the name is `.git`. The comparison ignores case and the code points that HFS+ ignores. It
/// also ignores the dots and spaces at the end, because Windows ignores them.
pub fn is_git_name(name: &str) -> bool {
    without_hfs_ignorables(name)
        .trim_end_matches(['.', ' '])
        .eq_ignore_ascii_case(".git")
}

/// True if snapshots and the watcher ignore this relative path. `parts` has no empty part.
///
/// The rules:
/// - `.panelscribe` and `exports` at the root, with all content.
/// - Each part `.git` at all levels.
/// - Temporary files of the application (`.panelscribe-tmp-*`).
/// - Files of the operating system and of sync programs (FORMAT.md, Section 12.4).
pub fn is_excluded(parts: &[&str]) -> bool {
    let Some(first) = parts.first() else {
        return false;
    };
    if without_hfs_ignorables(first)
        .trim_end_matches(['.', ' '])
        .eq_ignore_ascii_case(".panelscribe")
        || *first == "exports"
    {
        return true;
    }
    parts
        .iter()
        .any(|part| is_git_name(part) || part.starts_with(TEMP_FILE_PREFIX) || is_system_name(part))
}

/// Match a pattern with `*` (zero or more characters) against a text. The comparison ignores case.
pub fn glob_match_ignore_case(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.to_lowercase().chars().collect();
    let text: Vec<char> = text.to_lowercase().chars().collect();
    glob_match_chars(&pattern, &text)
}

/// The usual two-pointer algorithm for `*` patterns. It needs no recursion.
fn glob_match_chars(pattern: &[char], text: &[char]) -> bool {
    let (mut p, mut t) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        if p < pattern.len() && pattern[p] == '*' {
            star = Some((p, t));
            p += 1;
        } else if p < pattern.len() && pattern[p] == text[t] {
            p += 1;
            t += 1;
        } else if let Some((star_p, star_t)) = star {
            p = star_p + 1;
            t = star_t + 1;
            star = Some((star_p, star_t + 1));
        } else {
            return false;
        }
    }
    pattern[p..].iter().all(|&c| c == '*')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn excluded(path: &str) -> bool {
        let parts: Vec<&str> = path.split('/').collect();
        is_excluded(&parts)
    }

    #[test]
    fn application_folders_at_the_root_are_excluded() {
        assert!(excluded(".panelscribe"));
        assert!(excluded(".panelscribe/history/HEAD"));
        assert!(excluded(".Panelscribe/x"));
        assert!(excluded("exports/paper.pdf"));
        assert!(!excluded("results/exports/x.md"));
        assert!(!excluded("results/.panelscribe/x.md"));
    }

    #[test]
    fn git_parts_are_excluded_at_all_levels() {
        for path in [
            ".git",
            ".git/HEAD",
            "sub/.git",
            "sub/.GIT/config",
            "a/.git./x",
        ] {
            assert!(excluded(path), "{path}");
        }
        assert!(!excluded("a/.gitignore"));
        assert!(!excluded("a/git"));
    }

    /// HFS+ ignores some code points in names. Git refuses the same names.
    #[test]
    fn names_with_code_points_that_hfs_ignores_are_git_names() {
        for name in [
            ".g\u{200c}it",
            "\u{200d}.git",
            ".GI\u{feff}T",
            ".git\u{206f}",
            ".g\u{202e}it.",
        ] {
            assert!(is_git_name(name), "{name:?}");
            assert!(excluded(&format!("sub/{name}/config")), "{name:?}");
        }
        assert!(excluded(".panel\u{200c}scribe/history"));
        assert!(!is_git_name(".g\u{00e9}it"));
        assert!(!is_git_name(".gi"));
    }

    #[test]
    fn temporary_files_of_the_application_are_excluded() {
        assert!(excluded("results/.panelscribe-tmp-12-3"));
        assert!(!excluded("results/.panelscribe-case-0011aabb"));
    }

    #[test]
    fn system_names_are_excluded_with_any_case() {
        for name in [
            ".DS_Store",
            ".ds_store",
            "Icon\r",
            "._growth.md",
            "Thumbs.db",
            "DESKTOP.INI",
            "$RECYCLE.BIN",
            "~$paper.docx",
            ".~lock.table.xlsx#",
            ".dropbox.cache",
            ".stversions",
            ".sync_1a2b.db",
            ".sync_1a2b.db-wal",
            "._sync_1a2b.db",
            ".owncloudsync.log.1",
            ".growth.md.icloud",
            ".tmp.drivedownload",
            ".Trash-1000",
        ] {
            assert!(is_system_name(name), "{name}");
            assert!(excluded(&format!("figures/{name}")), "{name}");
        }
        for name in [
            "growth.md",
            "Icon",
            "desktop.ini.md",
            "thumbs.db.bak",
            "~paper.docx",
        ] {
            assert!(!is_system_name(name), "{name}");
        }
    }

    #[test]
    fn glob_handles_stars_at_each_position() {
        assert!(glob_match_ignore_case("*", ""));
        assert!(glob_match_ignore_case("a*", "a"));
        assert!(glob_match_ignore_case("*b", "aab"));
        assert!(glob_match_ignore_case("a*b*c", "axxbyyc"));
        assert!(!glob_match_ignore_case("a*b*c", "axxbyy"));
        assert!(glob_match_ignore_case("*secret*", "My-Secret-File.txt"));
        assert!(!glob_match_ignore_case("abc", "abcd"));
    }

    #[test]
    fn empty_path_is_not_excluded() {
        assert!(!is_excluded(&[]));
    }
}
