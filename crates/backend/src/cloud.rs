//! The check for cloud folders (`docs/M1-DESIGN.md`, Section 9.1).
//!
//! [`detect_cloud`] is a pure function of the canonical root, a [`CloudContext`] and an [`FsProbe`].
//! It takes the operating system from the context, not from the build target. Thus the tests run
//! the macOS and Windows cases on each CI system. The function reads paths as text with the rules
//! of the system in the context (separators, drive letters, case).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::app_info::Platform;
use crate::types::{CloudFolderInfo, CloudProvider};

/// The data about the computer that the check uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CloudContext {
    /// The operating system.
    pub os: Platform,
    /// The home folder of the user.
    pub home: Option<PathBuf>,
    /// The environment variables that the check reads.
    pub env: BTreeMap<String, String>,
}

/// The environment variables that the check reads.
const VARIABLES: [&str; 6] = [
    "OneDrive",
    "OneDriveConsumer",
    "OneDriveCommercial",
    "APPDATA",
    "LOCALAPPDATA",
    "USERPROFILE",
];

impl CloudContext {
    /// The context of this computer.
    pub fn current() -> Self {
        let os = Platform::current();
        let home_variable = if os == Platform::Windows {
            "USERPROFILE"
        } else {
            "HOME"
        };
        let home = std::env::var_os(home_variable)
            .map(PathBuf::from)
            .map(|home| std::fs::canonicalize(&home).unwrap_or(home));
        let env = VARIABLES
            .iter()
            .filter_map(|name| Some(((*name).to_owned(), std::env::var(name).ok()?)))
            .collect();
        CloudContext { os, home, env }
    }

    /// A context with no home folder and no variables. Then only the markers and the path rules apply.
    pub fn empty(os: Platform) -> Self {
        CloudContext {
            os,
            home: None,
            env: BTreeMap::new(),
        }
    }
}

/// The kind of a file system item.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FsKind {
    /// A regular file.
    File,
    /// A folder.
    Folder,
    /// A symbolic link or a junction.
    Link,
}

/// The file system access of the check. Tests give their own probe.
pub trait FsProbe {
    /// The kind of the item, or `None` if it does not exist. Does not follow a link.
    fn kind(&self, path: &Path) -> Option<FsKind>;
    /// The text of a small file.
    fn read_to_string(&self, path: &Path) -> Option<String>;
    /// The names in a folder.
    fn list(&self, path: &Path) -> Option<Vec<String>>;
    /// The canonical path.
    fn canonicalize(&self, path: &Path) -> Option<PathBuf>;
}

/// The probe of the real file system.
#[derive(Debug, Default)]
pub struct RealFs;

impl FsProbe for RealFs {
    fn kind(&self, path: &Path) -> Option<FsKind> {
        let metadata = std::fs::symlink_metadata(path).ok()?;
        Some(if metadata.file_type().is_symlink() {
            FsKind::Link
        } else if metadata.is_dir() {
            FsKind::Folder
        } else {
            FsKind::File
        })
    }

    fn read_to_string(&self, path: &Path) -> Option<String> {
        let bytes = crate::project_fs::read_limited(path, 64 * 1024).ok()??;
        String::from_utf8(bytes).ok()
    }

    fn list(&self, path: &Path) -> Option<Vec<String>> {
        let items = std::fs::read_dir(path).ok()?;
        Some(
            items
                .filter_map(|item| item.ok()?.file_name().into_string().ok())
                .take(100_000)
                .collect(),
        )
    }

    fn canonicalize(&self, path: &Path) -> Option<PathBuf> {
        std::fs::canonicalize(path).ok()
    }
}

/// A path as text, read with the rules of one operating system.
#[derive(Clone, Debug)]
struct SysPath {
    windows: bool,
    /// `/` on Unix, `C:\` or `\\server\share\` on Windows.
    prefix: String,
    parts: Vec<String>,
}

impl SysPath {
    fn parse(text: &str, os: Platform) -> Option<SysPath> {
        if os == Platform::Windows {
            let text = if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
                format!(r"\\{rest}")
            } else if let Some(rest) = text.strip_prefix(r"\\?\") {
                rest.to_owned()
            } else {
                text.to_owned()
            };
            let mut parts = text.split(['\\', '/']).filter(|part| !part.is_empty());
            let prefix = if text.starts_with(r"\\") {
                let server = parts.next()?;
                let share = parts.next()?;
                format!(r"\\{server}\{share}\")
            } else {
                let drive = parts.next()?;
                let valid = drive.len() == 2
                    && drive.as_bytes()[0].is_ascii_alphabetic()
                    && drive.as_bytes()[1] == b':';
                if !valid {
                    return None;
                }
                format!("{}\\", drive.to_uppercase())
            };
            Some(SysPath {
                windows: true,
                prefix,
                parts: parts.map(str::to_owned).collect(),
            })
        } else {
            if !text.starts_with('/') {
                return None;
            }
            Some(SysPath {
                windows: false,
                prefix: "/".to_owned(),
                parts: text
                    .split('/')
                    .filter(|part| !part.is_empty())
                    .map(str::to_owned)
                    .collect(),
            })
        }
    }

    fn text(&self) -> String {
        let separator = if self.windows { "\\" } else { "/" };
        format!("{}{}", self.prefix, self.parts.join(separator))
    }

    fn path(&self) -> PathBuf {
        PathBuf::from(self.text())
    }

    fn child(&self, name: &str) -> SysPath {
        let mut child = self.clone();
        child.parts.push(name.to_owned());
        child
    }

    fn truncated(&self, length: usize) -> SysPath {
        let mut path = self.clone();
        path.parts.truncate(length);
        path
    }
}

/// Compares paths with the case rule of the system. macOS and Windows ignore case.
struct Matcher {
    ignore_case: bool,
}

impl Matcher {
    fn same(&self, a: &str, b: &str) -> bool {
        if self.ignore_case {
            a.to_lowercase() == b.to_lowercase()
        } else {
            a == b
        }
    }

    /// True if `path` is `base` or a path below `base`.
    fn below(&self, path: &SysPath, base: &SysPath) -> bool {
        self.same(&path.prefix, &base.prefix)
            && path.parts.len() >= base.parts.len()
            && base
                .parts
                .iter()
                .zip(&path.parts)
                .all(|(a, b)| self.same(a, b))
    }

    /// The part of `path` directly below `base`, if `path` is below `base`.
    fn part_below<'p>(&self, path: &'p SysPath, base: &SysPath) -> Option<&'p str> {
        if self.below(path, base) {
            path.parts.get(base.parts.len()).map(String::as_str)
        } else {
            None
        }
    }
}

/// Find the cloud folder that contains the canonical root. The first rule that agrees gives the result.
pub fn detect_cloud(
    root: &Path,
    context: &CloudContext,
    fs: &dyn FsProbe,
) -> Option<CloudFolderInfo> {
    let os = context.os;
    let root = SysPath::parse(&root.to_string_lossy(), os)?;
    let matcher = Matcher {
        ignore_case: os != Platform::Linux,
    };
    let home = context
        .home
        .as_ref()
        .and_then(|home| SysPath::parse(&home.to_string_lossy(), os));
    let result = |provider: CloudProvider, length: usize| {
        Some(CloudFolderInfo {
            provider,
            sync_root: root.truncated(length).text(),
        })
    };

    // Rule 1: markers in the root and in each parent folder. Dropbox writes a file `.dropbox` in its
    // sync root. The folder `~/.dropbox` is the configuration of the Dropbox program on Linux and
    // macOS, not a sync root. Thus only a file is a marker.
    for length in (0..=root.parts.len()).rev() {
        let folder = root.truncated(length);
        if fs.kind(&folder.child(".dropbox").path()) == Some(FsKind::File) {
            return result(CloudProvider::Dropbox, length);
        }
        if fs.kind(&folder.child(".stfolder").path()) == Some(FsKind::Folder) {
            return result(CloudProvider::Syncthing, length);
        }
        // MEGA writes `.megaignore` in each sync root. Synology Drive keeps
        // `.SynologyWorkingDirectory` and Seafile keeps `.seafile-data` in the sync folder.
        if fs.kind(&folder.child(".megaignore").path()) == Some(FsKind::File)
            || fs.kind(&folder.child(".SynologyWorkingDirectory").path()) == Some(FsKind::Folder)
            || fs.kind(&folder.child(".seafile-data").path()) == Some(FsKind::Folder)
        {
            return result(CloudProvider::Other, length);
        }
        if let Some(names) = fs.list(&folder.path())
            && names.iter().any(|name| is_nextcloud_marker(name))
        {
            return result(CloudProvider::Nextcloud, length);
        }
    }

    // Rule 2: macOS paths.
    if os == Platform::Macos {
        if let Some(home) = &home {
            let storage = home.child("Library").child("CloudStorage");
            if let Some(name) = matcher.part_below(&root, &storage) {
                let lower = name.to_lowercase();
                let provider = if lower.starts_with("dropbox") {
                    CloudProvider::Dropbox
                } else if lower.starts_with("onedrive") {
                    CloudProvider::Onedrive
                } else if lower.starts_with("googledrive") {
                    CloudProvider::GoogleDrive
                } else if lower.starts_with("box") {
                    CloudProvider::Box
                } else {
                    CloudProvider::Other
                };
                return result(provider, storage.parts.len() + 1);
            }
            let mobile = home.child("Library").child("Mobile Documents");
            if matcher.part_below(&root, &mobile).is_some() {
                return result(CloudProvider::IcloudDrive, mobile.parts.len() + 1);
            }
            // UNVERIFIED: "Desktop & Documents Folders" of iCloud Drive (M1-DESIGN.md, Section 16).
            for folder in ["Desktop", "Documents"] {
                let local = home.child(folder);
                let marker = mobile.child("com~apple~CloudDocs").child(folder);
                if matcher.below(&root, &local) && fs.kind(&marker.path()).is_some() {
                    return result(CloudProvider::IcloudDrive, local.parts.len());
                }
            }
        }
        let volumes = SysPath::parse("/Volumes", os)?;
        if let Some(name) = matcher.part_below(&root, &volumes)
            && name.to_lowercase().starts_with("googledrive")
        {
            return result(CloudProvider::GoogleDrive, volumes.parts.len() + 1);
        }
    }

    // Rule 3: the Dropbox configuration.
    let mut info_files = Vec::new();
    if os == Platform::Windows {
        for variable in ["APPDATA", "LOCALAPPDATA"] {
            if let Some(base) = context
                .env
                .get(variable)
                .and_then(|value| SysPath::parse(value, os))
            {
                info_files.push(base.child("Dropbox").child("info.json"));
            }
        }
    } else if let Some(home) = &home {
        info_files.push(home.child(".dropbox").child("info.json"));
    }
    for file in info_files {
        let Some(text) = fs.read_to_string(&file.path()) else {
            continue;
        };
        for sync_root in dropbox_paths(&text) {
            if let Some(base) = canonical_sys_path(&sync_root, os, fs)
                && matcher.below(&root, &base)
            {
                return result(CloudProvider::Dropbox, base.parts.len());
            }
        }
    }

    if os == Platform::Windows {
        // Rule 4: the OneDrive variables.
        for variable in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
            if let Some(value) = context.env.get(variable)
                && let Some(base) = canonical_sys_path(value, os, fs)
                && matcher.below(&root, &base)
            {
                return result(CloudProvider::Onedrive, base.parts.len());
            }
        }
        // Rule 5: Google Drive for desktop mounts a drive with these folders.
        if let Some(first) = root.parts.first()
            && ["My Drive", "Shared drives", "Other computers"]
                .iter()
                .any(|name| matcher.same(first, name))
        {
            return result(CloudProvider::GoogleDrive, 1);
        }
    }

    // Rule 6: the Google Drive mount of GNOME (gvfs).
    if os == Platform::Linux {
        let gvfs = root
            .parts
            .windows(2)
            .position(|pair| pair[0] == "gvfs" && pair[1].starts_with("google-drive:"));
        if let Some(index) = gvfs {
            return result(CloudProvider::GoogleDrive, index + 2);
        }
    }

    // Rule 7: the usual folder names in the home folder.
    if let Some(home) = &home
        && let Some(name) = matcher.part_below(&root, home)
    {
        let provider = home_folder_provider(name);
        if let Some(provider) = provider {
            return result(provider, home.parts.len() + 1);
        }
    }
    None
}

/// The provider of a folder name in the home folder, or `None`.
fn home_folder_provider(name: &str) -> Option<CloudProvider> {
    let matches = |pattern: &str| crate::exclude::glob_match_ignore_case(pattern, name);
    if matches("Dropbox") || matches("Dropbox (*)") {
        Some(CloudProvider::Dropbox)
    } else if matches("OneDrive") || matches("OneDrive - *") {
        Some(CloudProvider::Onedrive)
    } else if matches("Google Drive") || matches("My Drive") {
        Some(CloudProvider::GoogleDrive)
    } else if matches("iCloudDrive") {
        Some(CloudProvider::IcloudDrive)
    } else if matches("Nextcloud") {
        Some(CloudProvider::Nextcloud)
    } else if matches("Box") || matches("Box Sync") {
        Some(CloudProvider::Box)
    } else if [
        "pCloudDrive",
        "pCloud Drive",
        "MEGA",
        "MEGAsync",
        "Tresors",
        "Proton Drive",
        "Seafile",
        "SynologyDrive",
        "Insync",
    ]
    .iter()
    .any(|pattern| matches(pattern))
    {
        Some(CloudProvider::Other)
    } else {
        None
    }
}

/// True for the marker files of the Nextcloud and ownCloud clients.
fn is_nextcloud_marker(name: &str) -> bool {
    let matches = |pattern: &str| crate::exclude::glob_match_ignore_case(pattern, name);
    matches(".sync_*.db") || matches("._sync_*.db") || matches(".owncloudsync.log")
}

/// The `path` values of the accounts in the Dropbox file `info.json`.
fn dropbox_paths(text: &str) -> Vec<String> {
    let Ok(serde_json::Value::Object(accounts)) = serde_json::from_str::<serde_json::Value>(text)
    else {
        return Vec::new();
    };
    accounts
        .values()
        .filter_map(|account| account.get("path")?.as_str().map(str::to_owned))
        .collect()
}

/// Read a configured path and make it canonical. If that fails, use the path as it is.
fn canonical_sys_path(text: &str, os: Platform, fs: &dyn FsProbe) -> Option<SysPath> {
    let canonical = fs
        .canonicalize(Path::new(text))
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| text.to_owned());
    SysPath::parse(&canonical, os).or_else(|| SysPath::parse(text, os))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use std::collections::BTreeSet;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        os: String,
        home: String,
        env: BTreeMap<String, String>,
        exists: Vec<String>,
        #[serde(default)]
        files: BTreeMap<String, String>,
        root: String,
        provider: Option<CloudProvider>,
        sync_root: Option<String>,
    }

    /// A probe that knows only the paths of one test case.
    struct CaseProbe {
        separator: char,
        files: BTreeSet<String>,
        folders: BTreeSet<String>,
        contents: BTreeMap<String, String>,
    }

    impl CaseProbe {
        fn new(case: &Case) -> Self {
            let separator = if case.os == "windows" { '\\' } else { '/' };
            let mut files = BTreeSet::new();
            let mut folders = BTreeSet::new();
            for path in &case.exists {
                let (path, is_folder) = match path.strip_suffix(separator) {
                    Some(folder) => (folder.to_owned(), true),
                    None => (path.clone(), false),
                };
                if is_folder {
                    folders.insert(path.clone());
                } else {
                    files.insert(path.clone());
                }
                let mut parent = path.as_str();
                while let Some(index) = parent.rfind(separator) {
                    parent = &parent[..index];
                    if !parent.is_empty() {
                        folders.insert(parent.to_owned());
                    }
                }
            }
            CaseProbe {
                separator,
                files,
                folders,
                contents: case.files.clone(),
            }
        }
    }

    impl FsProbe for CaseProbe {
        fn kind(&self, path: &Path) -> Option<FsKind> {
            let text = path.to_string_lossy().into_owned();
            if self.files.contains(&text) {
                Some(FsKind::File)
            } else if self.folders.contains(&text) {
                Some(FsKind::Folder)
            } else {
                None
            }
        }

        fn read_to_string(&self, path: &Path) -> Option<String> {
            self.contents.get(path.to_string_lossy().as_ref()).cloned()
        }

        fn list(&self, path: &Path) -> Option<Vec<String>> {
            let text = path.to_string_lossy().into_owned();
            let prefix = if text.ends_with(self.separator) {
                text.clone()
            } else {
                format!("{text}{}", self.separator)
            };
            let names: Vec<String> = self
                .files
                .iter()
                .chain(self.folders.iter())
                .filter_map(|item| item.strip_prefix(&prefix))
                .filter(|rest| !rest.contains(self.separator))
                .map(str::to_owned)
                .collect();
            Some(names)
        }

        fn canonicalize(&self, path: &Path) -> Option<PathBuf> {
            Some(path.to_path_buf())
        }
    }

    fn platform(name: &str) -> Platform {
        match name {
            "linux" => Platform::Linux,
            "macos" => Platform::Macos,
            "windows" => Platform::Windows,
            other => panic!("unknown system {other}"),
        }
    }

    /// The cases of M1-DESIGN.md, Section 9.2. All cases run on each system, because the function
    /// reads the paths with the rules of the system in the context.
    #[test]
    fn shared_cloud_cases_give_the_expected_provider() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data/cloud-cases.json");
        let cases: Vec<Case> =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mut count = 0;
        for case in &cases {
            let context = CloudContext {
                os: platform(&case.os),
                home: Some(PathBuf::from(&case.home)),
                env: case.env.clone(),
            };
            let probe = CaseProbe::new(case);
            let found = detect_cloud(Path::new(&case.root), &context, &probe);
            assert_eq!(
                found.as_ref().map(|info| info.provider),
                case.provider,
                "root {}",
                case.root
            );
            assert_eq!(
                found.map(|info| info.sync_root),
                case.sync_root,
                "root {}",
                case.root
            );
            count += 1;
        }
        println!("cloud cases: {count}");
        assert_eq!(count, 30);
    }

    #[test]
    fn verbatim_windows_paths_are_read() {
        let context = CloudContext {
            os: Platform::Windows,
            home: Some(PathBuf::from(r"\\?\C:\Users\Ada")),
            env: BTreeMap::new(),
        };
        let probe = CaseProbe {
            separator: '\\',
            files: BTreeSet::new(),
            folders: BTreeSet::new(),
            contents: BTreeMap::new(),
        };
        let found =
            detect_cloud(Path::new(r"\\?\c:\users\ada\Dropbox\x"), &context, &probe).unwrap();
        assert_eq!(found.provider, CloudProvider::Dropbox);
        assert_eq!(found.sync_root, r"C:\users\ada\Dropbox");
    }

    /// The Dropbox program keeps its configuration in the folder `~/.dropbox`. A project in the home
    /// folder is not in Dropbox because of that folder.
    #[test]
    fn real_file_system_ignores_the_dropbox_configuration_folder() {
        let dir = tempfile::tempdir().unwrap();
        let home = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(home.join(".dropbox")).unwrap();
        std::fs::write(
            home.join(".dropbox").join("info.json"),
            r#"{"personal":{"path":"/somewhere/else/Dropbox"}}"#,
        )
        .unwrap();
        let project = home.join("papers").join("x");
        std::fs::create_dir_all(&project).unwrap();
        let context = CloudContext {
            os: Platform::current(),
            home: Some(home.clone()),
            env: BTreeMap::new(),
        };
        assert_eq!(detect_cloud(&project, &context, &RealFs), None);
    }

    #[test]
    fn real_file_system_finds_a_dropbox_marker() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(root.join("papers").join("x")).unwrap();
        std::fs::write(root.join(".dropbox"), "").unwrap();
        let context = CloudContext::empty(Platform::current());
        let project = std::fs::canonicalize(root.join("papers").join("x")).unwrap();
        let found = detect_cloud(&project, &context, &RealFs).unwrap();
        assert_eq!(found.provider, CloudProvider::Dropbox);
        assert_eq!(found.sync_root, crate::project_fs::display_path(&root));
        std::fs::remove_file(root.join(".dropbox")).unwrap();
        assert_eq!(detect_cloud(&project, &context, &RealFs), None);
    }
}
