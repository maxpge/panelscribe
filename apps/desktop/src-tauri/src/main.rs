// The Tauri shell of Panelscribe.
// The shell registers the plugins and the IPC commands. The backend crate does the work.

// On Windows, a release build does not open a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
#[cfg(test)]
mod ipc_tests;
#[cfg(target_os = "linux")]
mod linux_rendering;
mod project_roots;

use tauri::{Manager, Runtime};

fn main() {
    // Set the variables before Tauri starts and before other threads exist.
    #[cfg(target_os = "linux")]
    linux_rendering::apply();

    let builder = tauri::Builder::default()
        // Register the single-instance plugin first. A second start shows the window of the first instance.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build());
    add_commands(builder)
        .run(tauri::generate_context!())
        .expect("the Tauri application did not start");
}

/// Add the dialog plugin, the state and the IPC commands. The IPC tests use the same function.
fn add_commands<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        // Only Rust uses the dialog plugin. The frontend has no dialog permission.
        .plugin(tauri_plugin_dialog::init())
        .manage(project_roots::ProjectRoots::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::select_project_folder,
            commands::read_project_file,
        ])
}

/// Show the main window and give it the focus.
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // The window can be in a state that does not permit a change. Ignore these errors.
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
