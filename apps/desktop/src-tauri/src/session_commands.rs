//! The M1 IPC commands (`docs/IPC.md`, Sections 2 to 8). Each command is thin: it runs the backend
//! function on a blocking thread. The backend checks the IDs and the paths, so the Rust tests of the
//! backend cover the checks.

use std::path::Path;
use std::sync::Arc;

use panelscribe_backend::AdapterError;
use panelscribe_backend::events::EventSink;
use panelscribe_backend::hash::ContentHash;
use panelscribe_backend::project_fs::list_project_dir as backend_list_project_dir;
use panelscribe_backend::session::{Session, SessionManager};
use panelscribe_backend::types::{
    BulkChange, BulkChangeKind, HistoryInfo, HistoryLocation, HistorySize, KeepRecoveredResult,
    ManualSnapshotKind, ProjectEvent, RecentProject, RecoveryState, RestoreResult, SessionInfo,
    SnapshotInfo, SnapshotKind, SnapshotResult, TextFile, TrashEntry, TrashRestoreResult,
    WriteCondition, WriteResult,
};
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;

use crate::project_roots::ProjectRoots;

/// The state type of the session manager.
pub type Manager = Arc<SessionManager>;

/// Run `work` on a blocking thread of the async runtime.
pub(crate) async fn blocking<T, F>(work: F) -> Result<T, AdapterError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AdapterError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| AdapterError::io_failed(""))?
}

/// Run `work` with the session `session_id` on a blocking thread.
pub(crate) async fn with_session<T, F>(
    manager: &State<'_, Manager>,
    session_id: String,
    work: F,
) -> Result<T, AdapterError>
where
    T: Send + 'static,
    F: FnOnce(Arc<Session>) -> Result<T, AdapterError> + Send + 'static,
{
    let manager = Arc::clone(manager.inner());
    blocking(move || work(manager.session(&session_id)?)).await
}

/// An [`EventSink`] for a Tauri channel. `Channel::send` gives an error if the webview does not exist
/// anymore. Then the session removes the subscription.
struct ChannelSink(Channel<ProjectEvent>);

impl EventSink for ChannelSink {
    fn send(&self, event: &ProjectEvent) -> bool {
        self.0.send(event.clone()).is_ok()
    }
}

/// The result of `subscribe_project_events`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    subscription_id: String,
}

// Section 2: application commands.

/// `list_project_dir`: the names in a folder of a permitted root, or `null`.
#[tauri::command]
pub async fn list_project_dir(
    project_root: String,
    relative_path: String,
    roots: State<'_, ProjectRoots>,
) -> Result<Option<Vec<String>>, AdapterError> {
    let roots = roots.inner().clone();
    blocking(move || {
        let root = Path::new(&project_root);
        if !roots.is_allowed(root) {
            return Err(AdapterError::root_not_selected(&project_root));
        }
        backend_list_project_dir(root, &relative_path)
    })
    .await
}

// Section 3: session commands.

/// `open_project`: open a project in a permitted root (IPC.md, Section 1.2).
#[tauri::command]
pub async fn open_project(
    project_root: String,
    manager: State<'_, Manager>,
    roots: State<'_, ProjectRoots>,
) -> Result<SessionInfo, AdapterError> {
    let manager = Arc::clone(manager.inner());
    let roots = roots.inner().clone();
    blocking(move || {
        let root = Path::new(&project_root);
        if !roots.is_allowed(root) {
            return Err(AdapterError::root_not_selected(&project_root));
        }
        let info = manager.open(root)?;
        roots.allow(Path::new(&info.root));
        Ok(info)
    })
    .await
}

/// `close_project`.
#[tauri::command]
pub async fn close_project(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    let manager = Arc::clone(manager.inner());
    blocking(move || manager.close(&session_id)).await
}

/// `list_recent_projects`: the recent projects. Each root becomes a permitted root.
#[tauri::command]
pub async fn list_recent_projects(
    manager: State<'_, Manager>,
    roots: State<'_, ProjectRoots>,
) -> Result<Vec<RecentProject>, AdapterError> {
    let manager = Arc::clone(manager.inner());
    let roots = roots.inner().clone();
    blocking(move || {
        let recent = manager.recent_projects();
        for project in &recent {
            roots.allow(Path::new(&project.root));
        }
        Ok(recent)
    })
    .await
}

/// `forget_recent_project`: remove the entry and the permitted root.
#[tauri::command]
pub async fn forget_recent_project(
    project_root: String,
    manager: State<'_, Manager>,
    roots: State<'_, ProjectRoots>,
) -> Result<(), AdapterError> {
    let manager = Arc::clone(manager.inner());
    let roots = roots.inner().clone();
    blocking(move || {
        manager.forget_recent_project(&project_root)?;
        roots.forget(Path::new(&project_root));
        Ok(())
    })
    .await
}

/// `assign_new_project_id`.
#[tauri::command]
pub async fn assign_new_project_id(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<SessionInfo, AdapterError> {
    let manager = Arc::clone(manager.inner());
    blocking(move || manager.assign_new_project_id(&session_id)).await
}

// Section 4: file commands.

/// `read_project_text`.
#[tauri::command]
pub async fn read_project_text(
    session_id: String,
    relative_path: String,
    manager: State<'_, Manager>,
) -> Result<TextFile, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.read_text(&relative_path)
    })
    .await
}

/// `write_project_file`.
#[tauri::command]
pub async fn write_project_file(
    session_id: String,
    relative_path: String,
    text: String,
    condition: WriteCondition,
    manager: State<'_, Manager>,
) -> Result<WriteResult, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.write_file(&relative_path, &text, condition)
    })
    .await
}

/// `record_edit`.
#[tauri::command]
pub async fn record_edit(
    session_id: String,
    relative_path: String,
    text: String,
    base_hash: Option<ContentHash>,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.record_edit(&relative_path, &text, base_hash)
    })
    .await
}

/// `create_project_folder`.
#[tauri::command]
pub async fn create_project_folder(
    session_id: String,
    relative_path: String,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.create_folder(&relative_path)
    })
    .await
}

// Section 5: trash commands.

/// `delete_to_trash`.
#[tauri::command]
pub async fn delete_to_trash(
    session_id: String,
    relative_path: String,
    manager: State<'_, Manager>,
) -> Result<TrashEntry, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.delete_to_trash(&relative_path)
    })
    .await
}

/// `list_trash`.
#[tauri::command]
pub async fn list_trash(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<Vec<TrashEntry>, AdapterError> {
    with_session(&manager, session_id, move |session| session.list_trash()).await
}

/// `restore_from_trash`.
#[tauri::command]
pub async fn restore_from_trash(
    session_id: String,
    entry_id: String,
    manager: State<'_, Manager>,
) -> Result<TrashRestoreResult, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.restore_from_trash(&entry_id)
    })
    .await
}

// Section 6: history commands.

/// `take_snapshot`: the kinds `auto` and `before-export`.
#[tauri::command]
pub async fn take_snapshot(
    session_id: String,
    kind: ManualSnapshotKind,
    manager: State<'_, Manager>,
) -> Result<SnapshotResult, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.take_snapshot(SnapshotKind::from(kind), None)
    })
    .await
}

/// `save_milestone`.
#[tauri::command]
pub async fn save_milestone(
    session_id: String,
    name: String,
    manager: State<'_, Manager>,
) -> Result<SnapshotResult, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.take_snapshot(SnapshotKind::Milestone, Some(&name))
    })
    .await
}

/// `list_snapshots`.
#[tauri::command]
pub async fn list_snapshots(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<Vec<SnapshotInfo>, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.list_snapshots()
    })
    .await
}

/// `restore_snapshot`.
#[tauri::command]
pub async fn restore_snapshot(
    session_id: String,
    snapshot_id: String,
    manager: State<'_, Manager>,
) -> Result<RestoreResult, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.restore_snapshot(&snapshot_id)
    })
    .await
}

/// `get_history_size`.
#[tauri::command]
pub async fn get_history_size(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<HistorySize, AdapterError> {
    with_session(&manager, session_id, move |session| session.history_size()).await
}

/// `set_history_location`.
#[tauri::command]
pub async fn set_history_location(
    session_id: String,
    location: HistoryLocation,
    manager: State<'_, Manager>,
) -> Result<HistoryInfo, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.set_history_location(location)
    })
    .await
}

// Section 7: recovery and change commands.

/// `get_recovery_state`.
#[tauri::command]
pub async fn get_recovery_state(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<RecoveryState, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.recovery_state()
    })
    .await
}

/// `keep_recovered_edits`.
#[tauri::command]
pub async fn keep_recovered_edits(
    session_id: String,
    edit_ids: Vec<String>,
    manager: State<'_, Manager>,
) -> Result<KeepRecoveredResult, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.keep_recovered_edits(&edit_ids)
    })
    .await
}

/// `discard_recovered_edits`.
#[tauri::command]
pub async fn discard_recovered_edits(
    session_id: String,
    edit_ids: Vec<String>,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.discard_recovered_edits(&edit_ids)
    })
    .await
}

/// `dismiss_interrupted_change`.
#[tauri::command]
pub async fn dismiss_interrupted_change(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.dismiss_interrupted_change()
    })
    .await
}

/// `begin_bulk_change`.
#[tauri::command]
pub async fn begin_bulk_change(
    session_id: String,
    kind: BulkChangeKind,
    manager: State<'_, Manager>,
) -> Result<BulkChange, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.begin_bulk_change(kind)
    })
    .await
}

/// `end_bulk_change`.
#[tauri::command]
pub async fn end_bulk_change(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<SessionInfo, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.end_bulk_change()
    })
    .await
}

// Section 8: events.

/// `subscribe_project_events`: send the events of the session to the channel.
#[tauri::command]
pub async fn subscribe_project_events(
    session_id: String,
    on_event: Channel<ProjectEvent>,
    manager: State<'_, Manager>,
) -> Result<Subscription, AdapterError> {
    with_session(&manager, session_id, move |session| {
        let subscription_id = session.subscribe(Box::new(ChannelSink(on_event)));
        Ok(Subscription { subscription_id })
    })
    .await
}

/// `unsubscribe_project_events`.
#[tauri::command]
pub async fn unsubscribe_project_events(
    session_id: String,
    subscription_id: String,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.unsubscribe(&subscription_id);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_subscription_uses_camel_case() {
        let value = serde_json::to_value(Subscription {
            subscription_id: "abc".to_owned(),
        })
        .unwrap();
        assert_eq!(value, serde_json::json!({ "subscriptionId": "abc" }));
    }

    #[test]
    fn blocking_gives_the_result_of_the_work() {
        let ok = tauri::async_runtime::block_on(blocking(|| Ok(7)));
        assert_eq!(ok.unwrap(), 7);
        let error = tauri::async_runtime::block_on(blocking::<(), _>(|| {
            Err(AdapterError::session_not_found())
        }));
        assert_eq!(error.unwrap_err(), AdapterError::session_not_found());
    }

    #[test]
    fn a_closed_channel_ends_the_subscription() {
        let channel: Channel<ProjectEvent> =
            Channel::new(|_| Err(tauri::Error::FailedToReceiveMessage));
        let sink = ChannelSink(channel);
        let event = ProjectEvent::Rescan {
            session_id: "s".to_owned(),
        };
        assert!(!sink.send(&event));
        let open: Channel<ProjectEvent> = Channel::new(|_| Ok(()));
        assert!(ChannelSink(open).send(&event));
    }
}
