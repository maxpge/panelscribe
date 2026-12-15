//! Build script for the Tauri shell.
//!
//! The app manifest makes a permission for each IPC command (`allow-<command>`).
//! A command is available to the frontend only if a capability file contains its permission.
//! `docs/IPC.md` lists the commands. `src/ipc_tests.rs` checks that this list, the capability file and
//! the command handler agree.

const COMMANDS: &[&str] = &[
    // M0.
    "get_app_info",
    "select_project_folder",
    "read_project_file",
    // M1: application commands.
    "list_project_dir",
    // M1: session commands.
    "open_project",
    "close_project",
    "list_recent_projects",
    "forget_recent_project",
    "assign_new_project_id",
    // M1: file commands.
    "read_project_text",
    "write_project_file",
    "record_edit",
    "create_project_folder",
    // M1: trash commands.
    "delete_to_trash",
    "list_trash",
    "restore_from_trash",
    // M1: history commands.
    "take_snapshot",
    "save_milestone",
    "list_snapshots",
    "restore_snapshot",
    "get_history_size",
    "set_history_location",
    // M1: recovery and change commands.
    "get_recovery_state",
    "keep_recovered_edits",
    "discard_recovered_edits",
    "dismiss_interrupted_change",
    "begin_bulk_change",
    "end_bulk_change",
    // M1: events.
    "subscribe_project_events",
    "unsubscribe_project_events",
    // M3: editor commands.
    "take_snapshot_with_text",
    "check_spelling",
    "suggest_spelling",
    "read_editor_state",
    "write_editor_state",
    "open_external_link",
    "subscribe_app_events",
    "unsubscribe_app_events",
    "confirm_close",
];

fn main() {
    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    if let Err(error) = tauri_build::try_build(attributes) {
        panic!("the Tauri build script failed: {error:#}");
    }
}
