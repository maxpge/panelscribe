//! The application data folder: recent projects and project settings.
//!
//! `docs/FORMAT.md`, Section 13, gives the files. The folder is on the local disk of the computer.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic::atomic_write;
use crate::clock::{Clock, SystemClock, Timestamp};
use crate::project_fs::read_limited;
use crate::project_head::is_project_id;
use crate::types::HistoryLocation;

/// The format version of the JSON files of the application data folder.
pub const APP_DATA_FORMAT_VERSION: u32 = 1;

/// The maximum number of recent projects.
pub const MAX_RECENT_PROJECTS: usize = 10;

/// The maximum number of known roots of a project.
pub const MAX_KNOWN_ROOTS: usize = 10;

/// The maximum size of a JSON file of the application data folder that the backend reads.
const MAX_JSON_BYTES: u64 = 1024 * 1024;

/// One entry of `recent-projects.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProjectRecord {
    /// The canonical root.
    pub root: String,
    /// The project ID, or `None`.
    pub project_id: Option<String>,
    /// The title at the last open, or `None`.
    pub title: Option<String>,
    /// ISO 8601 UTC time.
    pub last_opened_at: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecentFile {
    format_version: u32,
    projects: Vec<RecentProjectRecord>,
}

/// The settings of one project (`settings.json`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSettings {
    /// Always 1.
    pub format_version: u32,
    /// The project ID.
    pub project_id: String,
    /// `None` until the user answers the cloud offer.
    #[serde(default)]
    pub history_location: Option<HistoryLocation>,
    /// The canonical roots that opened this project ID, newest first.
    #[serde(default)]
    pub known_roots: Vec<String>,
    /// The time of the last retention run.
    #[serde(default)]
    pub last_retention_at: Option<String>,
    /// The time of the last prune.
    #[serde(default)]
    pub last_prune_at: Option<String>,
    /// The path of a history store that the backend must remove.
    #[serde(default)]
    pub old_store: Option<String>,
    /// True if the file has a newer format version. Then the backend does not write the file.
    #[serde(skip)]
    pub newer_format: bool,
}

impl ProjectSettings {
    /// The default settings of a project.
    pub fn new(project_id: &str) -> Self {
        ProjectSettings {
            format_version: APP_DATA_FORMAT_VERSION,
            project_id: project_id.to_owned(),
            history_location: None,
            known_roots: Vec::new(),
            last_retention_at: None,
            last_prune_at: None,
            old_store: None,
            newer_format: false,
        }
    }

    /// Put a root at the start of `known_roots`. Keep a maximum of 10 roots.
    pub fn add_known_root(&mut self, root: &str) {
        self.known_roots.retain(|known| known != root);
        self.known_roots.insert(0, root.to_owned());
        self.known_roots.truncate(MAX_KNOWN_ROOTS);
    }
}

/// The application data folder.
#[derive(Debug, Clone)]
pub struct AppData {
    root: PathBuf,
}

impl AppData {
    /// Use the given folder. The backend makes the folder when it writes the first file.
    pub fn new(root: PathBuf) -> Self {
        AppData { root }
    }

    /// The folder.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The folder of a project: `<appdata>/projects/<project_id>`.
    ///
    /// The caller must give a valid project ID ([`is_project_id`]). Thus a value such as `../x`
    /// never becomes a part of the path. For a value that is not valid, the function gives a folder
    /// with the name `invalid`, which no project uses.
    pub fn project_dir(&self, project_id: &str) -> PathBuf {
        let name = if is_project_id(project_id) {
            project_id
        } else {
            "invalid"
        };
        self.root.join("projects").join(name)
    }

    fn recent_file(&self) -> PathBuf {
        self.root.join("recent-projects.json")
    }

    /// The recent projects, newest first. A file that is not valid gives an empty list.
    pub fn recent_projects(&self) -> Vec<RecentProjectRecord> {
        let Ok(Some(bytes)) = read_limited(&self.recent_file(), MAX_JSON_BYTES) else {
            return Vec::new();
        };
        match serde_json::from_slice::<RecentFile>(&bytes) {
            Ok(file) if file.format_version == APP_DATA_FORMAT_VERSION => {
                let mut projects = file.projects;
                projects.truncate(MAX_RECENT_PROJECTS);
                projects
            }
            _ => Vec::new(),
        }
    }

    /// Put a project at the start of the list. Keep a maximum of 10 entries.
    pub fn add_recent_project(&self, record: RecentProjectRecord) -> io::Result<()> {
        let mut projects = self.recent_projects();
        projects.retain(|entry| entry.root != record.root);
        projects.insert(0, record);
        projects.truncate(MAX_RECENT_PROJECTS);
        self.write_recent(projects)
    }

    /// Remove a project from the list. The folder of the project does not change.
    pub fn forget_recent_project(&self, root: &str) -> io::Result<()> {
        let mut projects = self.recent_projects();
        let canonical = fs::canonicalize(root)
            .ok()
            .map(|path| crate::project_fs::display_path(&path));
        let before = projects.len();
        projects.retain(|entry| entry.root != root && Some(&entry.root) != canonical.as_ref());
        if projects.len() == before {
            return Ok(());
        }
        self.write_recent(projects)
    }

    fn write_recent(&self, projects: Vec<RecentProjectRecord>) -> io::Result<()> {
        let file = RecentFile {
            format_version: APP_DATA_FORMAT_VERSION,
            projects,
        };
        write_json(&self.recent_file(), &file)
    }

    /// The settings of a project. A missing file gives the default settings.
    /// A file that is not valid moves to `settings-damaged-<time>.json`.
    pub fn load_settings(&self, project_id: &str) -> ProjectSettings {
        self.load_settings_at(project_id, SystemClock.now())
    }

    /// The same as [`AppData::load_settings`], with a given time for the name of a damaged file.
    pub fn load_settings_at(&self, project_id: &str, now: Timestamp) -> ProjectSettings {
        let dir = self.project_dir(project_id);
        let path = dir.join("settings.json");
        let bytes = match read_limited(&path, MAX_JSON_BYTES) {
            Ok(Some(bytes)) => bytes,
            Ok(None) if !path.exists() => return ProjectSettings::new(project_id),
            _ => {
                move_damaged(&dir, &path, now);
                return ProjectSettings::new(project_id);
            }
        };
        let value: serde_json::Value = match serde_json::from_slice(&bytes) {
            Ok(value) => value,
            Err(_) => {
                move_damaged(&dir, &path, now);
                return ProjectSettings::new(project_id);
            }
        };
        let version = value
            .get("formatVersion")
            .and_then(serde_json::Value::as_u64);
        if version.is_some_and(|version| version > u64::from(APP_DATA_FORMAT_VERSION)) {
            // A newer version of the application wrote the file. Do not change it.
            let mut settings = ProjectSettings::new(project_id);
            settings.newer_format = true;
            return settings;
        }
        match serde_json::from_value::<ProjectSettings>(value) {
            Ok(settings)
                if settings.project_id == project_id
                    && settings.format_version == APP_DATA_FORMAT_VERSION =>
            {
                settings
            }
            _ => {
                move_damaged(&dir, &path, now);
                ProjectSettings::new(project_id)
            }
        }
    }

    /// Write the settings atomically. A file of a newer format does not change.
    pub fn save_settings(&self, settings: &ProjectSettings) -> io::Result<()> {
        if settings.newer_format {
            return Ok(());
        }
        let path = self.project_dir(&settings.project_id).join("settings.json");
        write_json(&path, settings)
    }
}

/// Rename a damaged settings file. If the rename fails, the next save replaces the file.
fn move_damaged(dir: &Path, path: &Path, now: Timestamp) {
    let target = dir.join(format!("settings-damaged-{}.json", now.to_id_prefix()));
    let _ = fs::rename(path, target);
}

/// Write a JSON file atomically with 2 spaces of indentation and one line end. Make the folder first.
pub fn write_json<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut text = serde_json::to_string_pretty(value).map_err(io::Error::other)?;
    text.push('\n');
    atomic_write(path, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b";

    fn record(root: &str) -> RecentProjectRecord {
        RecentProjectRecord {
            root: root.into(),
            project_id: Some(ID.into()),
            title: Some("T".into()),
            last_opened_at: "2026-12-14T09:30:00.123Z".into(),
        }
    }

    #[test]
    fn recent_projects_are_newest_first_with_a_maximum_of_ten() {
        let dir = tempfile::tempdir().unwrap();
        let data = AppData::new(dir.path().to_path_buf());
        assert!(data.recent_projects().is_empty());
        for index in 0..12 {
            data.add_recent_project(record(&format!("/p/{index}")))
                .unwrap();
        }
        data.add_recent_project(record("/p/5")).unwrap();
        let roots: Vec<String> = data.recent_projects().into_iter().map(|r| r.root).collect();
        assert_eq!(roots.len(), 10);
        assert_eq!(roots[0], "/p/5");
        assert_eq!(roots[1], "/p/11");
        assert_eq!(roots.iter().filter(|root| *root == "/p/5").count(), 1);
        data.forget_recent_project("/p/5").unwrap();
        assert_eq!(data.recent_projects()[0].root, "/p/11");
    }

    #[test]
    fn recent_file_has_the_documented_form() {
        let dir = tempfile::tempdir().unwrap();
        let data = AppData::new(dir.path().to_path_buf());
        data.add_recent_project(record("/p/a")).unwrap();
        let text = fs::read_to_string(dir.path().join("recent-projects.json")).unwrap();
        assert!(text.ends_with("}\n"));
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "formatVersion": 1,
                "projects": [{
                    "root": "/p/a",
                    "projectId": ID,
                    "title": "T",
                    "lastOpenedAt": "2026-12-14T09:30:00.123Z"
                }]
            })
        );
    }

    #[test]
    fn recent_file_that_is_not_valid_gives_an_empty_list() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("recent-projects.json"), "{").unwrap();
        let data = AppData::new(dir.path().to_path_buf());
        assert!(data.recent_projects().is_empty());
        data.add_recent_project(record("/p/a")).unwrap();
        assert_eq!(data.recent_projects().len(), 1);
    }

    #[test]
    fn project_dir_uses_only_valid_ids() {
        let data = AppData::new(PathBuf::from("/data"));
        assert_eq!(
            data.project_dir(ID),
            Path::new("/data").join("projects").join(ID)
        );
        assert_eq!(
            data.project_dir("../x"),
            Path::new("/data").join("projects").join("invalid")
        );
    }

    #[test]
    fn settings_save_and_load() {
        let dir = tempfile::tempdir().unwrap();
        let data = AppData::new(dir.path().to_path_buf());
        let mut settings = data.load_settings(ID);
        assert_eq!(settings, ProjectSettings::new(ID));
        settings.history_location = Some(HistoryLocation::AppData);
        for index in 0..12 {
            settings.add_known_root(&format!("/p/{index}"));
        }
        settings.add_known_root("/p/3");
        data.save_settings(&settings).unwrap();
        let loaded = data.load_settings(ID);
        assert_eq!(loaded, settings);
        assert_eq!(loaded.known_roots.len(), 10);
        assert_eq!(loaded.known_roots[0], "/p/3");
        let text = fs::read_to_string(data.project_dir(ID).join("settings.json")).unwrap();
        assert!(text.contains("\"oldStore\": null"));
        assert!(text.contains("\"historyLocation\": \"app_data\""));
    }

    #[test]
    fn damaged_settings_move_away() {
        let dir = tempfile::tempdir().unwrap();
        let data = AppData::new(dir.path().to_path_buf());
        let project = data.project_dir(ID);
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("settings.json"), "{ not json").unwrap();
        let now = Timestamp::from_millis(1_797_240_600_123);
        assert_eq!(data.load_settings_at(ID, now), ProjectSettings::new(ID));
        assert!(
            project
                .join("settings-damaged-20261214-093000-123.json")
                .exists()
        );
        assert!(!project.join("settings.json").exists());
    }

    #[test]
    fn settings_of_a_newer_format_do_not_change() {
        let dir = tempfile::tempdir().unwrap();
        let data = AppData::new(dir.path().to_path_buf());
        let project = data.project_dir(ID);
        fs::create_dir_all(&project).unwrap();
        let text = format!("{{\"formatVersion\": 2, \"projectId\": \"{ID}\", \"x\": 1}}");
        fs::write(project.join("settings.json"), &text).unwrap();
        let settings = data.load_settings(ID);
        assert!(settings.newer_format);
        data.save_settings(&settings).unwrap();
        assert_eq!(
            fs::read_to_string(project.join("settings.json")).unwrap(),
            text
        );
    }
}
