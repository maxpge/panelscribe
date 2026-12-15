// The Tauri shell of Panelscribe.
// The shell registers the plugins and the IPC commands. The backend crate does the work.

// On Windows, a release build does not open a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_events;
mod commands;
mod editor_commands;
#[cfg(test)]
mod ipc_tests;
#[cfg(target_os = "linux")]
mod linux_rendering;
mod project_roots;
mod session_commands;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::Duration;

use panelscribe_backend::appdata::AppData;
use panelscribe_backend::clock::SystemClock;
use panelscribe_backend::cloud::CloudContext;
use panelscribe_backend::session::SessionManager;
use tauri::{Manager, RunEvent, Runtime, WindowEvent};

use app_events::{AppEvents, CloseDecision};
use editor_commands::LinkOpener;

/// The time between two calls of `tick` (`docs/M1-DESIGN.md`, Section 11.4).
const TICK_INTERVAL: Duration = Duration::from_secs(60);

/// The location of the application data folder.
#[derive(Clone, Debug)]
pub enum AppDataLocation {
    /// `app_local_data_dir` of Tauri. The application uses it.
    System,
    /// A fixed folder. The IPC tests use a temporary folder.
    #[cfg_attr(not(test), allow(dead_code))]
    Fixed(PathBuf),
}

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
    let context = tauri::generate_context!();
    // Rule S4: the window goes only to the addresses of the application. Only a debug build loads the
    // front end from the Vite server.
    let dev_url = if cfg!(debug_assertions) {
        context.config().build.dev_url.clone()
    } else {
        None
    };
    let builder = builder.plugin(editor_commands::navigation_plugin(dev_url));
    let app = add_commands(
        builder,
        AppDataLocation::System,
        true,
        LinkOpener::system(),
        AppEvents::default(),
    )
    .build(context)
    .expect("the Tauri application did not start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            // A final snapshot for each changed project, then the locks go.
            app.state::<session_commands::Manager>().close_all();
        }
    });
}

/// Add the dialog plugin, the state, the close rule and the IPC commands. The IPC tests use the same
/// function.
///
/// `tick` starts the thread that calls `tick_all` each 60 s. The IPC tests do not start it.
/// Tauri runs `setup` when the event loop starts. The IPC tests do not run the event loop, so a fixed
/// folder gives the state immediately. `opener` opens the URLs of `open_external_link`. `events` holds
/// the subscriptions of `subscribe_app_events`.
fn add_commands<R: Runtime>(
    builder: tauri::Builder<R>,
    location: AppDataLocation,
    tick: bool,
    opener: LinkOpener,
    events: AppEvents,
) -> tauri::Builder<R> {
    let roots = project_roots::ProjectRoots::default();
    let builder = builder
        // Only Rust uses the dialog plugin. The frontend has no dialog permission.
        .plugin(tauri_plugin_dialog::init())
        .manage(roots.clone())
        .manage(opener)
        .manage(events)
        .on_window_event(on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::select_project_folder,
            commands::read_project_file,
            session_commands::list_project_dir,
            session_commands::open_project,
            session_commands::close_project,
            session_commands::list_recent_projects,
            session_commands::forget_recent_project,
            session_commands::assign_new_project_id,
            session_commands::read_project_text,
            session_commands::write_project_file,
            session_commands::record_edit,
            session_commands::create_project_folder,
            session_commands::delete_to_trash,
            session_commands::list_trash,
            session_commands::restore_from_trash,
            session_commands::take_snapshot,
            session_commands::save_milestone,
            session_commands::list_snapshots,
            session_commands::restore_snapshot,
            session_commands::get_history_size,
            session_commands::set_history_location,
            session_commands::get_recovery_state,
            session_commands::keep_recovered_edits,
            session_commands::discard_recovered_edits,
            session_commands::dismiss_interrupted_change,
            session_commands::begin_bulk_change,
            session_commands::end_bulk_change,
            session_commands::subscribe_project_events,
            session_commands::unsubscribe_project_events,
            editor_commands::take_snapshot_with_text,
            editor_commands::check_spelling,
            editor_commands::suggest_spelling,
            editor_commands::read_editor_state,
            editor_commands::write_editor_state,
            editor_commands::open_external_link,
            editor_commands::subscribe_app_events,
            editor_commands::unsubscribe_app_events,
            editor_commands::confirm_close,
        ]);
    match location {
        AppDataLocation::Fixed(folder) => builder.manage(new_manager(folder, &roots, tick)),
        AppDataLocation::System => builder.setup(move |app| {
            let folder = app.path().app_local_data_dir()?;
            app.manage(new_manager(folder, &roots, tick));
            Ok(())
        }),
    }
}

/// The close rule of the main window (`docs/M3-DESIGN.md`, Section 7.7). If a front end subscribed
/// to the app events, the close waits for `confirm_close`, for a maximum of 10 s.
fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if window.label() != "main" {
        return;
    }
    let events = window.state::<AppEvents>().inner().clone();
    if let CloseDecision::Wait { request } = events.close_requested() {
        api.prevent_close();
        let timer_window = window.clone();
        let timer = std::thread::Builder::new()
            .name("panelscribe-close".to_owned())
            .spawn(move || {
                std::thread::sleep(events.timeout());
                if events.time_out(request) {
                    // The close sends a new close request. The rule lets it pass.
                    let _ = timer_window.close();
                }
            });
        if timer.is_err() {
            // Without the timer, the window must not wait for an answer that does not come. The
            // second close request closes the window at once.
            let _ = window.close();
        }
    }
}

/// Make the session manager. The roots of the recent projects become permitted roots (IPC.md,
/// Section 1.2).
fn new_manager(
    folder: PathBuf,
    roots: &project_roots::ProjectRoots,
    tick: bool,
) -> session_commands::Manager {
    let manager: session_commands::Manager = Arc::new(SessionManager::new(
        AppData::new(folder),
        Arc::new(SystemClock),
        CloudContext::current(),
    ));
    for project in manager.recent_projects() {
        roots.allow(Path::new(&project.root));
    }
    if tick && let Err(error) = start_tick(Arc::downgrade(&manager)) {
        // Without the thread, the application works but makes no automatic snapshots.
        eprintln!("panelscribe: the tick thread did not start: {error}");
    }
    manager
}

/// Start the thread that calls `tick_all` each 60 s. The thread stops when the manager goes away.
fn start_tick(manager: Weak<SessionManager>) -> std::io::Result<()> {
    std::thread::Builder::new()
        .name("panelscribe-tick".to_owned())
        .spawn(move || {
            loop {
                std::thread::sleep(TICK_INTERVAL);
                match manager.upgrade() {
                    Some(manager) => manager.tick_all(),
                    None => break,
                }
            }
        })
        .map(|_| ())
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
