//! Build script for the Tauri shell.
//!
//! The app manifest makes a permission for each IPC command (`allow-<command>`).
//! A command is available to the frontend only if a capability file contains its permission.

const COMMANDS: &[&str] = &["get_app_info", "select_project_folder", "read_project_file"];

fn main() {
    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    if let Err(error) = tauri_build::try_build(attributes) {
        panic!("the Tauri build script failed: {error:#}");
    }
}
