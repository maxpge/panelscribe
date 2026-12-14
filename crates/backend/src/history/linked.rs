//! Linked files (`docs/M1-DESIGN.md`, Section 5.4).
//!
//! A figure or a table can link to a file outside the project folder. A snapshot stores such a file,
//! if the security rules permit it. The rules stop a crafted link that would copy a secret file of the
//! user into the history store.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Deserialize;

use crate::exclude::glob_match_ignore_case;
use crate::project_fs::{MAX_YAML_BYTES, is_cloud_placeholder, read_limited};
use crate::types::{LinkField, LinkedReason};

/// The extensions for the field `file` of a figure.
const FIGURE_EXTENSIONS: [&str; 12] = [
    "png", "jpg", "jpeg", "gif", "svg", "pdf", "tif", "tiff", "eps", "ai", "webp", "bmp",
];

/// The extensions for the field `file` of a table.
const TABLE_EXTENSIONS: [&str; 7] = ["csv", "tsv", "md", "txt", "xlsx", "xls", "ods"];

/// The extensions for the field `source.script`.
const SCRIPT_EXTENSIONS: [&str; 11] = [
    "r", "rmd", "qmd", "py", "ipynb", "jl", "m", "do", "sas", "sps", "sh",
];

/// Names of key files and password files. The backend refuses a `source_data` link with such a name.
const SECRET_PATTERNS: [&str; 20] = [
    "id_rsa*",
    "id_dsa*",
    "id_ecdsa*",
    "id_ed25519*",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.jks",
    "*.keystore",
    "*.kdbx",
    "*.gpg",
    "*.asc",
    "credentials*",
    "*.netrc",
    "*.pgpass",
    "*.env",
    "*secret*",
    "*password*",
    "*token*",
];

/// The kind of the YAML file of a link.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeclaringFile {
    /// `figures/<id>/figure.yaml`.
    Figure,
    /// `tables/<id>/table.yaml`.
    Table,
}

/// One link from a YAML file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkDeclaration {
    /// The relative path of the YAML file.
    pub declared_in: String,
    /// The kind of the YAML file.
    pub declaring: DeclaringFile,
    /// The field.
    pub field: LinkField,
    /// The link text.
    pub link: String,
}

#[derive(Deserialize)]
struct RawSource {
    #[serde(default)]
    script: Option<String>,
}

#[derive(Deserialize)]
struct RawFigure {
    #[serde(default)]
    file: Option<String>,
    #[serde(default)]
    source: Option<RawSource>,
    #[serde(default)]
    source_data: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct RawTable {
    #[serde(default)]
    file: Option<String>,
}

/// The links of one YAML text. A text with an error has no links.
pub fn parse_links(
    text: &str,
    declaring: DeclaringFile,
    declared_in: &str,
) -> Vec<LinkDeclaration> {
    let options = serde_saphyr::Options::default();
    let mut links = Vec::new();
    let mut add = |field: LinkField, link: String| {
        links.push(LinkDeclaration {
            declared_in: declared_in.to_owned(),
            declaring,
            field,
            link,
        });
    };
    match declaring {
        DeclaringFile::Figure => {
            let Ok(raw) = serde_saphyr::from_str_with_options::<RawFigure>(text, options) else {
                return Vec::new();
            };
            if let Some(file) = raw.file {
                add(LinkField::File, file);
            }
            for data in raw.source_data.unwrap_or_default() {
                add(LinkField::SourceData, data);
            }
            if let Some(script) = raw.source.and_then(|source| source.script) {
                add(LinkField::SourceScript, script);
            }
        }
        DeclaringFile::Table => {
            let Ok(raw) = serde_saphyr::from_str_with_options::<RawTable>(text, options) else {
                return Vec::new();
            };
            if let Some(file) = raw.file {
                add(LinkField::File, file);
            }
        }
    }
    links
}

/// Read the links of each `figures/*/figure.yaml` and each `tables/*/table.yaml`. The function does not
/// follow a link to a folder or to a YAML file. A YAML file larger than 1 MiB counts as a file with an
/// error.
pub fn find_link_declarations(root: &Path) -> Vec<LinkDeclaration> {
    let mut links = Vec::new();
    for (folder, file, declaring) in [
        ("figures", "figure.yaml", DeclaringFile::Figure),
        ("tables", "table.yaml", DeclaringFile::Table),
    ] {
        let base = root.join(folder);
        if !fs::symlink_metadata(&base).is_ok_and(|m| m.is_dir()) {
            continue;
        }
        let Ok(items) = fs::read_dir(&base) else {
            continue;
        };
        let mut names: Vec<String> = items
            .flatten()
            .filter(|item| item.file_type().is_ok_and(|kind| kind.is_dir()))
            .filter_map(|item| item.file_name().into_string().ok())
            .collect();
        names.sort();
        for name in names {
            let path = base.join(&name).join(file);
            if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
                continue;
            }
            let Ok(Some(bytes)) = read_limited(&path, MAX_YAML_BYTES) else {
                continue;
            };
            let Ok(text) = String::from_utf8(bytes) else {
                continue;
            };
            let declared_in = format!("{folder}/{name}/{file}");
            links.extend(parse_links(&text, declaring, &declared_in));
        }
    }
    links
}

/// The rules for links of one snapshot.
#[derive(Clone, Debug, Default)]
pub struct LinkPolicy {
    /// The canonical project root.
    pub root: PathBuf,
    /// True for a store in the project folder of a project in a cloud folder (rule 6). The sync program
    /// sends such a store to each person who shares the folder. The backend cannot know which folder
    /// the user shares: the project folder, or a folder above it. Thus rule 6 refuses each target
    /// outside the project folder, also a target in the same sync account.
    pub shared_store: bool,
    /// The canonical application data folder.
    pub app_data: Option<PathBuf>,
    /// The size limit. A larger file has the reason `too_large`.
    pub max_size: u64,
}

/// The result of the check of one link.
#[derive(Debug)]
pub enum LinkCheck {
    /// The link is not a linked file: empty, absolute, a URL or a project file.
    Ignore,
    /// Store the file at this canonical path.
    Store(PathBuf, fs::Metadata),
    /// Do not store the file.
    NotStored(LinkedReason),
}

/// True if the link is absolute on Unix or on Windows.
fn is_absolute_link(link: &str) -> bool {
    let bytes = link.as_bytes();
    link.starts_with('/')
        || link.starts_with('\\')
        || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
        || Path::new(link).is_absolute()
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

/// True if a security rule refuses the canonical target.
fn refused(target: &Path, declaring: DeclaringFile, field: LinkField, policy: &LinkPolicy) -> bool {
    let hidden = target.components().any(|part| match part {
        Component::Normal(name) => name.to_string_lossy().starts_with('.'),
        _ => false,
    });
    if hidden {
        return true;
    }
    if let Some(app_data) = &policy.app_data
        && target.starts_with(app_data)
    {
        return true;
    }
    let extension = extension_of(target);
    let name = target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    match (declaring, field) {
        (DeclaringFile::Figure, LinkField::File) => {
            !FIGURE_EXTENSIONS.contains(&extension.as_str())
        }
        (DeclaringFile::Table, LinkField::File) => !TABLE_EXTENSIONS.contains(&extension.as_str()),
        (_, LinkField::SourceScript) => !SCRIPT_EXTENSIONS.contains(&extension.as_str()),
        (_, LinkField::SourceData) => SECRET_PATTERNS
            .iter()
            .any(|pattern| glob_match_ignore_case(pattern, &name)),
    }
}

/// Apply the rules of Section 5.4 to one link.
pub fn check_link(declaration: &LinkDeclaration, policy: &LinkPolicy) -> LinkCheck {
    let link = declaration.link.as_str();
    // Rule 1.
    if link.trim().is_empty() || is_absolute_link(link) || link.contains("://") {
        return LinkCheck::Ignore;
    }
    // Rule 2. The link is relative to the folder of the YAML file.
    let yaml_folder = Path::new(&declaration.declared_in)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let joined = policy.root.join(yaml_folder).join(link.replace('\\', "/"));
    let target = match fs::canonicalize(&joined) {
        Ok(target) => target,
        Err(error) if crate::paths::is_missing(&error) => {
            return LinkCheck::NotStored(LinkedReason::Missing);
        }
        Err(_) => return LinkCheck::NotStored(LinkedReason::ReadFailed),
    };
    // Rule 3.
    if target.starts_with(&policy.root) {
        return LinkCheck::Ignore;
    }
    // Rule 4.
    let metadata = match fs::metadata(&target) {
        Ok(metadata) => metadata,
        Err(_) => return LinkCheck::NotStored(LinkedReason::ReadFailed),
    };
    if !metadata.is_file() {
        return LinkCheck::NotStored(LinkedReason::NotAFile);
    }
    if is_cloud_placeholder(&metadata) {
        return LinkCheck::NotStored(LinkedReason::ReadFailed);
    }
    // Rule 5.
    if refused(&target, declaration.declaring, declaration.field, policy) {
        return LinkCheck::NotStored(LinkedReason::NotPermitted);
    }
    // Rule 6. Rule 3 ignored each target in the project folder. Thus each target here is outside the
    // project folder.
    if policy.shared_store {
        return LinkCheck::NotStored(LinkedReason::OutsideSyncRoot);
    }
    // Rule 7. The read can still fail later.
    if metadata.len() > policy.max_size {
        return LinkCheck::NotStored(LinkedReason::TooLarge);
    }
    LinkCheck::Store(target, metadata)
}

/// The name of a restored linked file: `<n>-<name>`. `name` is the last part of the link after a split
/// at `/` and at `\`, with the Windows name rules on all systems (Section 5.3, step 12).
pub fn restored_file_name(index: usize, link: &str) -> String {
    let last = link.rsplit(['/', '\\']).next().unwrap_or("");
    let name = if last.is_empty() || last == "." || last == ".." {
        "file"
    } else {
        last
    };
    crate::names::sanitize_name(&format!("{index}-{name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_are_read_from_figures_and_tables() {
        let text = "id: growth\nkind: main\nfile: ../../../out/fig2.png\nsource:\n  script: ../../../fig2.R\nsource_data: [a.csv, ../../../raw.h5]\nstatus: draft\npanels: []\n";
        let links = parse_links(text, DeclaringFile::Figure, "figures/growth/figure.yaml");
        let fields: Vec<(LinkField, &str)> =
            links.iter().map(|l| (l.field, l.link.as_str())).collect();
        assert_eq!(
            fields,
            [
                (LinkField::File, "../../../out/fig2.png"),
                (LinkField::SourceData, "a.csv"),
                (LinkField::SourceData, "../../../raw.h5"),
                (LinkField::SourceScript, "../../../fig2.R"),
            ]
        );
        let table = parse_links(
            "id: t\nfile: table.csv\n",
            DeclaringFile::Table,
            "tables/t/table.yaml",
        );
        assert_eq!(table.len(), 1);
        assert!(parse_links("file: [", DeclaringFile::Figure, "x").is_empty());
        assert!(parse_links("file: null\n", DeclaringFile::Figure, "x").is_empty());
    }

    #[test]
    fn restored_names_follow_the_windows_rules() {
        assert_eq!(
            restored_file_name(0, "../../../analysis/out/fig2.png"),
            "0-fig2.png"
        );
        assert_eq!(restored_file_name(1, "..\\data\\raw.h5"), "1-raw.h5");
        assert_eq!(restored_file_name(2, "../x/"), "2-file");
        assert_eq!(restored_file_name(3, ".."), "3-file");
        assert_eq!(restored_file_name(4, "a:b?.png"), "4-a_b_.png");
        assert_eq!(restored_file_name(5, "name. "), "5-name._");
    }

    fn policy(root: &Path) -> LinkPolicy {
        LinkPolicy {
            root: fs::canonicalize(root).unwrap(),
            shared_store: false,
            app_data: None,
            max_size: 1000,
        }
    }

    fn declaration(field: LinkField, link: &str) -> LinkDeclaration {
        LinkDeclaration {
            declared_in: "figures/growth/figure.yaml".to_owned(),
            declaring: DeclaringFile::Figure,
            field,
            link: link.to_owned(),
        }
    }

    #[test]
    fn the_rules_of_the_design_apply() {
        let base = tempfile::Builder::new().prefix("ps-").tempdir().unwrap();
        let root = base.path().join("project");
        fs::create_dir_all(root.join("figures/growth")).unwrap();
        fs::create_dir_all(base.path().join("out/folder")).unwrap();
        fs::create_dir_all(base.path().join(".ssh")).unwrap();
        fs::write(base.path().join("out/fig2.png"), "png").unwrap();
        fs::write(base.path().join("out/big.png"), vec![0u8; 2000]).unwrap();
        fs::write(base.path().join("out/notes.exe"), "x").unwrap();
        fs::write(base.path().join("out/secrets.pem"), "x").unwrap();
        fs::write(base.path().join(".ssh/id_ed25519.png"), "x").unwrap();
        fs::write(root.join("figures/growth/inside.png"), "x").unwrap();
        let policy = policy(&root);
        let check = |field, link: &str| check_link(&declaration(field, link), &policy);

        assert!(matches!(
            check(LinkField::File, "../../../out/fig2.png"),
            LinkCheck::Store(..)
        ));
        assert!(matches!(
            check(LinkField::File, "inside.png"),
            LinkCheck::Ignore
        ));
        assert!(matches!(check(LinkField::File, ""), LinkCheck::Ignore));
        assert!(matches!(
            check(LinkField::File, "/etc/passwd"),
            LinkCheck::Ignore
        ));
        assert!(matches!(
            check(LinkField::File, "https://example.com/a.png"),
            LinkCheck::Ignore
        ));
        let reason = |field, link: &str| match check(field, link) {
            LinkCheck::NotStored(reason) => Some(reason),
            _ => None,
        };
        assert_eq!(
            reason(LinkField::File, "../../../out/none.png"),
            Some(LinkedReason::Missing)
        );
        assert_eq!(
            reason(LinkField::File, "../../../out/folder"),
            Some(LinkedReason::NotAFile)
        );
        assert_eq!(
            reason(LinkField::File, "../../../out/big.png"),
            Some(LinkedReason::TooLarge)
        );
        assert_eq!(
            reason(LinkField::File, "../../../out/notes.exe"),
            Some(LinkedReason::NotPermitted)
        );
        assert_eq!(
            reason(LinkField::SourceData, "../../../out/secrets.pem"),
            Some(LinkedReason::NotPermitted)
        );
        assert_eq!(
            reason(LinkField::File, "../../../.ssh/id_ed25519.png"),
            Some(LinkedReason::NotPermitted)
        );
        assert_eq!(
            reason(LinkField::SourceScript, "../../../out/fig2.png"),
            Some(LinkedReason::NotPermitted)
        );
        assert!(matches!(
            check(LinkField::SourceData, "../../../out/notes.exe"),
            LinkCheck::Store(..)
        ));

        let mut cloud = policy.clone();
        cloud.shared_store = true;
        assert!(matches!(
            check_link(
                &declaration(LinkField::File, "../../../out/fig2.png"),
                &cloud
            ),
            LinkCheck::NotStored(LinkedReason::OutsideSyncRoot)
        ));
        // Rule 6 does not change rule 3: a project file is not a linked file.
        assert!(matches!(
            check_link(&declaration(LinkField::File, "inside.png"), &cloud),
            LinkCheck::Ignore
        ));
        let mut app = policy.clone();
        app.app_data = Some(fs::canonicalize(base.path().join("out")).unwrap());
        assert!(matches!(
            check_link(&declaration(LinkField::File, "../../../out/fig2.png"), &app),
            LinkCheck::NotStored(LinkedReason::NotPermitted)
        ));
    }

    #[test]
    fn declarations_are_found_on_the_disk() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("figures/b")).unwrap();
        fs::create_dir_all(root.join("figures/a")).unwrap();
        fs::create_dir_all(root.join("tables/t")).unwrap();
        fs::write(root.join("figures/a/figure.yaml"), "file: a.png\n").unwrap();
        fs::write(root.join("figures/b/figure.yaml"), "file: [\n").unwrap();
        fs::write(root.join("tables/t/table.yaml"), "file: t.csv\n").unwrap();
        let links = find_link_declarations(root);
        let found: Vec<&str> = links.iter().map(|l| l.declared_in.as_str()).collect();
        assert_eq!(found, ["figures/a/figure.yaml", "tables/t/table.yaml"]);
    }
}
