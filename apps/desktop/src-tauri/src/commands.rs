//! The IPC commands. Names and JSON shapes agree with `docs/IPC.md`.
//!
//! Each command does its blocking work on a blocking thread of the async runtime.
//! Thus the main thread and the window do not stop.

use std::path::PathBuf;

use panelscribe_backend::app_info::sidecar_statuses_not_found;
use panelscribe_backend::sidecar::{VERSION_TIMEOUT, executable_folder};
use panelscribe_backend::{AdapterError, AppInfo};
use tauri::{AppHandle, Runtime, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::project_roots::ProjectRoots;

/// `get_app_info`: return data about the application and the sidecars.
///
/// The command looks for the sidecars in the folder of the executable.
/// Tauri puts the `externalBin` files in this folder.
#[tauri::command]
pub async fn get_app_info<R: Runtime>(app: AppHandle<R>) -> AppInfo {
    let package = app.package_info();
    let name = package.name.clone();
    let version = package.version.to_string();
    let folders: Vec<PathBuf> = executable_folder().into_iter().collect();

    let (task_name, task_version) = (name.clone(), version.clone());
    let task = tauri::async_runtime::spawn_blocking(move || {
        AppInfo::collect(&task_name, &task_version, &folders, VERSION_TIMEOUT)
    });
    match task.await {
        Ok(info) => info,
        // If the task fails, show the sidecars as not available.
        Err(_) => AppInfo::new(&name, &version, sidecar_statuses_not_found()),
    }
}

/// `select_project_folder`: show the folder dialog. Return the absolute path, or `null` if the user cancels.
///
/// The dialog runs in Rust. The frontend has no dialog permission.
/// The plugin needs the blocking dialog on a thread that is not the main thread.
/// The selected folder becomes a permitted project root for `read_project_file`.
///
/// Errors (code `io.failed`): `error.dialog_failed` if the dialog fails,
/// `error.path_not_unicode` if the path is not valid Unicode.
#[tauri::command]
pub async fn select_project_folder<R: Runtime>(
    window: WebviewWindow<R>,
    roots: State<'_, ProjectRoots>,
) -> Result<Option<String>, AdapterError> {
    let task = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .blocking_pick_folder()
    });
    let picked = task.await.map_err(|_| AdapterError::dialog_failed())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|_| AdapterError::dialog_failed())?;
    // JSON text must be valid Unicode. A path with other bytes cannot go to the frontend.
    let Some(text) = path.to_str().map(str::to_owned) else {
        return Err(AdapterError::path_not_unicode(&path));
    };
    roots.allow(&path);
    Ok(Some(text))
}

/// `read_project_file`: read one UTF-8 text file in a project.
///
/// The JSON arguments are `projectRoot` and `relativePath`. Tauri gives them to the
/// snake case parameters. The root must be a folder that the user selected.
#[tauri::command]
pub async fn read_project_file(
    project_root: String,
    relative_path: String,
    roots: State<'_, ProjectRoots>,
) -> Result<String, AdapterError> {
    let roots = roots.inner().clone();
    let path_for_error = relative_path.clone();
    tauri::async_runtime::spawn_blocking(move || roots.read_text(&project_root, &relative_path))
        .await
        .map_err(|_| AdapterError::io_failed(&path_for_error))?
}
