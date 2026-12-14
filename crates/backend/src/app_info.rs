//! Data about the running application and its sidecars.
//!
//! The JSON form agrees with `AppInfo` in `docs/IPC.md` and in
//! `packages/core/src/platform/adapter.ts`.

use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::sidecar::{SidecarSpec, found_version};

/// The sidecar manifest at the repository root. The build includes the file.
const SIDECARS_JSON: &str = include_str!("../../../sidecars.json");

/// The operating system family.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    /// macOS.
    Macos,
    /// Windows.
    Windows,
    /// Linux and other Unix systems.
    Linux,
}

impl Platform {
    /// The platform of this build.
    pub fn current() -> Platform {
        if cfg!(target_os = "macos") {
            Platform::Macos
        } else if cfg!(windows) {
            Platform::Windows
        } else {
            Platform::Linux
        }
    }
}

/// The status of one bundled sidecar program.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    /// The program name: `pandoc` or `typst`.
    pub name: String,
    /// The pinned version, for example `3.14`.
    pub pinned_version: String,
    /// The version that the program reports, or `None` if the program is not available.
    pub found_version: Option<String>,
}

/// Data about the running application.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// The application name.
    pub name: String,
    /// The application version.
    pub version: String,
    /// The operating system family.
    pub platform: Platform,
    /// The status of each sidecar, in the sequence pandoc, typst.
    pub sidecars: Vec<SidecarStatus>,
}

#[derive(Deserialize)]
struct SidecarManifest {
    pandoc: ManifestEntry,
    typst: ManifestEntry,
}

#[derive(Deserialize)]
struct ManifestEntry {
    version: String,
}

/// The pinned sidecars from `sidecars.json`, in the sequence pandoc, typst.
///
/// The function parses the manifest one time. A test makes sure that the manifest is valid.
pub fn pinned_sidecars() -> &'static [SidecarSpec] {
    static PINNED: OnceLock<Vec<SidecarSpec>> = OnceLock::new();
    PINNED.get_or_init(|| {
        let manifest: SidecarManifest =
            serde_json::from_str(SIDECARS_JSON).expect("sidecars.json must be valid");
        vec![
            SidecarSpec {
                name: "pandoc".to_owned(),
                pinned_version: manifest.pandoc.version,
            },
            SidecarSpec {
                name: "typst".to_owned(),
                pinned_version: manifest.typst.version,
            },
        ]
    })
}

/// Make the status of each pinned sidecar. Find and query the programs at the same time.
///
/// `folders` are the folders to examine, in sequence. Each query stops after `timeout`.
pub fn sidecar_statuses(folders: &[PathBuf], timeout: Duration) -> Vec<SidecarStatus> {
    std::thread::scope(|scope| {
        let handles: Vec<_> = pinned_sidecars()
            .iter()
            .map(|spec| {
                (
                    spec,
                    scope.spawn(move || found_version(spec, folders, timeout)),
                )
            })
            .collect();
        handles
            .into_iter()
            .map(|(spec, handle)| SidecarStatus {
                name: spec.name.clone(),
                pinned_version: spec.pinned_version.clone(),
                // If the query thread fails, the version is not available.
                found_version: handle.join().unwrap_or(None),
            })
            .collect()
    })
}

/// The status of each pinned sidecar, with no found version.
pub fn sidecar_statuses_not_found() -> Vec<SidecarStatus> {
    pinned_sidecars()
        .iter()
        .map(|spec| SidecarStatus {
            name: spec.name.clone(),
            pinned_version: spec.pinned_version.clone(),
            found_version: None,
        })
        .collect()
}

impl AppInfo {
    /// Make the data for this platform with the given sidecar statuses.
    pub fn new(name: &str, version: &str, sidecars: Vec<SidecarStatus>) -> AppInfo {
        AppInfo {
            name: name.to_owned(),
            version: version.to_owned(),
            platform: Platform::current(),
            sidecars,
        }
    }

    /// Find and query the sidecars, then make the data.
    pub fn collect(name: &str, version: &str, folders: &[PathBuf], timeout: Duration) -> AppInfo {
        AppInfo::new(name, version, sidecar_statuses(folders, timeout))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::VERSION_TIMEOUT;
    use serde_json::json;

    #[test]
    fn json_form_agrees_with_the_ipc_document() {
        let info = AppInfo {
            name: "Panelscribe".to_owned(),
            version: "0.0.0".to_owned(),
            platform: Platform::Linux,
            sidecars: vec![
                SidecarStatus {
                    name: "pandoc".to_owned(),
                    pinned_version: "3.14".to_owned(),
                    found_version: Some("3.14".to_owned()),
                },
                SidecarStatus {
                    name: "typst".to_owned(),
                    pinned_version: "0.15.1".to_owned(),
                    found_version: None,
                },
            ],
        };
        let expected = json!({
            "name": "Panelscribe",
            "version": "0.0.0",
            "platform": "linux",
            "sidecars": [
                { "name": "pandoc", "pinnedVersion": "3.14", "foundVersion": "3.14" },
                { "name": "typst", "pinnedVersion": "0.15.1", "foundVersion": null }
            ]
        });
        assert_eq!(serde_json::to_value(&info).unwrap(), expected);
        let back: AppInfo = serde_json::from_value(expected).unwrap();
        assert_eq!(back, info);
    }

    #[test]
    fn platform_names_are_lowercase() {
        for (platform, text) in [
            (Platform::Macos, "\"macos\""),
            (Platform::Windows, "\"windows\""),
            (Platform::Linux, "\"linux\""),
        ] {
            assert_eq!(serde_json::to_string(&platform).unwrap(), text);
        }
    }

    #[test]
    fn current_platform_agrees_with_the_build_target() {
        let expected = match std::env::consts::OS {
            "macos" => Platform::Macos,
            "windows" => Platform::Windows,
            _ => Platform::Linux,
        };
        assert_eq!(Platform::current(), expected);
    }

    /// Compare the included manifest with the file on the disk.
    #[test]
    fn pinned_versions_come_from_the_sidecar_manifest() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sidecars.json");
        let text = std::fs::read_to_string(path).unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        let pinned = pinned_sidecars();
        assert_eq!(pinned.len(), 2);
        assert_eq!(pinned[0].name, "pandoc");
        assert_eq!(pinned[1].name, "typst");
        for spec in pinned {
            assert_eq!(manifest[&spec.name]["version"], json!(spec.pinned_version));
            assert!(!spec.pinned_version.is_empty());
        }
    }

    #[test]
    fn statuses_without_programs_have_no_found_version() {
        let dir = tempfile::tempdir().unwrap();
        let statuses = sidecar_statuses(&[dir.path().to_path_buf()], VERSION_TIMEOUT);
        assert_eq!(statuses, sidecar_statuses_not_found());
        assert_eq!(statuses.len(), 2);
    }

    #[test]
    fn collect_uses_the_given_name_and_version() {
        let info = AppInfo::collect("Panelscribe", "1.2.3", &[], VERSION_TIMEOUT);
        assert_eq!(info.name, "Panelscribe");
        assert_eq!(info.version, "1.2.3");
        assert_eq!(info.platform, Platform::current());
        assert_eq!(info.sidecars, sidecar_statuses_not_found());
    }

    #[cfg(unix)]
    #[test]
    fn statuses_report_the_versions_of_fake_programs() {
        use crate::sidecar::executable_name;
        use crate::sidecar::test_support::{lock, write_script};
        let _guard = lock();
        let dir = tempfile::tempdir().unwrap();
        write_script(
            &dir.path().join(executable_name("pandoc")),
            "echo 'pandoc 3.14'",
        );
        write_script(
            &dir.path().join(executable_name("typst")),
            "echo 'typst 0.14.0 (abc)'",
        );
        let statuses = sidecar_statuses(&[dir.path().to_path_buf()], VERSION_TIMEOUT);
        assert_eq!(statuses[0].found_version.as_deref(), Some("3.14"));
        assert_eq!(statuses[1].found_version.as_deref(), Some("0.14.0"));
        assert_eq!(
            statuses[1].pinned_version,
            pinned_sidecars()[1].pinned_version
        );
    }
}
