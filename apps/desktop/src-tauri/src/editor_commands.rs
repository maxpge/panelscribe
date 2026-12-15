//! The IPC commands of the section editor (`docs/IPC.md`, Section "Editor commands", and
//! `docs/M3-DESIGN.md`, Section 15.1). Each command is thin: the backend crate does the work and the
//! checks.

use std::sync::Arc;

use panelscribe_backend::AdapterError;
use panelscribe_backend::editor_state::EditorState;
use panelscribe_backend::links::{check_external_url, is_app_address};
use panelscribe_backend::spelling::{self, Language};
use panelscribe_backend::types::{SnapshotKind, SnapshotResult};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::plugin::TauriPlugin;
use tauri::{Runtime, State, Url, WebviewWindow};

use crate::app_events::{AppEvent, AppEvents};
use crate::session_commands::{Manager, blocking, with_session};

/// The function that opens a URL with the system. The application uses `open::that_detached`. The IPC
/// tests use a function that only records the URL.
#[derive(Clone)]
pub struct LinkOpener(Arc<OpenFunction>);

/// The type of the function of [`LinkOpener`].
type OpenFunction = dyn Fn(&str) -> std::io::Result<()> + Send + Sync;

impl std::fmt::Debug for LinkOpener {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("LinkOpener")
    }
}

impl LinkOpener {
    /// Open the URL with the default program of the system (browser or e-mail program).
    pub fn system() -> Self {
        LinkOpener(Arc::new(|url| open::that_detached(url)))
    }

    /// A different function, for tests.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn with(open: impl Fn(&str) -> std::io::Result<()> + Send + Sync + 'static) -> Self {
        LinkOpener(Arc::new(open))
    }
}

/// The result of `check_spelling`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellingCheck {
    unknown: Vec<u32>,
}

/// The result of `suggest_spelling`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpellingSuggestions {
    suggestions: Vec<String>,
}

/// The result of `subscribe_app_events`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSubscription {
    subscription_id: String,
}

/// `take_snapshot_with_text`: a snapshot of the kind `before-save` or `before-load` in which
/// `relativePath` has the given text. The file on the disk does not change.
#[tauri::command]
pub async fn take_snapshot_with_text(
    session_id: String,
    relative_path: String,
    text: String,
    kind: String,
    manager: State<'_, Manager>,
) -> Result<SnapshotResult, AdapterError> {
    let kind = SnapshotKind::parse(&kind).ok_or_else(|| AdapterError::input_invalid("kind"))?;
    with_session(&manager, session_id, move |session| {
        session.take_snapshot_with_text(&relative_path, &text, kind)
    })
    .await
}

/// `check_spelling`: the indexes of the unknown words. The command needs no session.
#[tauri::command]
pub async fn check_spelling(
    language: String,
    words: Vec<String>,
) -> Result<SpellingCheck, AdapterError> {
    blocking(move || {
        let language = Language::parse(&language)?;
        Ok(SpellingCheck {
            unknown: spelling::check(language, &words)?,
        })
    })
    .await
}

/// `suggest_spelling`: 6 suggestions or fewer. The work takes up to 35 ms, so it runs on a blocking
/// thread.
#[tauri::command]
pub async fn suggest_spelling(
    language: String,
    word: String,
) -> Result<SpellingSuggestions, AdapterError> {
    blocking(move || {
        let language = Language::parse(&language)?;
        Ok(SpellingSuggestions {
            suggestions: spelling::suggest(language, &word)?,
        })
    })
    .await
}

/// `read_editor_state`: the content of `editor-state.json` of the project, or the empty state.
#[tauri::command]
pub async fn read_editor_state(
    session_id: String,
    manager: State<'_, Manager>,
) -> Result<EditorState, AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.read_editor_state()
    })
    .await
}

/// `write_editor_state`: write `editor-state.json` of the project. The backend checks the state.
#[tauri::command]
pub async fn write_editor_state(
    session_id: String,
    state: serde_json::Value,
    manager: State<'_, Manager>,
) -> Result<(), AdapterError> {
    with_session(&manager, session_id, move |session| {
        session.write_editor_state(state)
    })
    .await
}

/// `open_external_link`: open an `http`, `https` or `mailto` URL with the system (rule S3). The
/// command opens the parsed URL, never the given text.
#[tauri::command]
pub async fn open_external_link(
    url: String,
    opener: State<'_, LinkOpener>,
) -> Result<(), AdapterError> {
    let parsed = check_external_url(&url)?;
    let opener = opener.inner().clone();
    blocking(move || {
        (opener.0)(parsed.as_str()).map_err(|_| AdapterError::link_open_failed(parsed.as_str()))
    })
    .await
}

/// `subscribe_app_events`: send the events of the application window to the channel.
#[tauri::command]
pub fn subscribe_app_events(
    on_event: Channel<AppEvent>,
    events: State<'_, AppEvents>,
) -> AppSubscription {
    let subscription_id = events.subscribe(Box::new(move |event| on_event.send(event).is_ok()));
    AppSubscription { subscription_id }
}

/// `unsubscribe_app_events`: end a subscription. An unknown ID does nothing.
#[tauri::command]
pub fn unsubscribe_app_events(subscription_id: String, events: State<'_, AppEvents>) {
    events.unsubscribe(&subscription_id);
}

/// `confirm_close`: the answer to `closeRequested`. With `close: true`, the main window closes. With
/// `close: false`, it stays open. Without a close request, the command does nothing.
#[tauri::command]
pub fn confirm_close<R: Runtime>(
    close: bool,
    window: WebviewWindow<R>,
    events: State<'_, AppEvents>,
) -> Result<(), AdapterError> {
    if events.confirm(close) {
        window.close().map_err(|_| AdapterError::io_failed(""))?;
    }
    Ok(())
}

/// The plugin of rule S4: the webviews go only to the addresses of the application. `dev_url` is the
/// address of the Vite server in a debug build, else `None`.
pub fn navigation_plugin<R: Runtime>(dev_url: Option<Url>) -> TauriPlugin<R> {
    tauri::plugin::Builder::new("panelscribe-navigation")
        .on_navigation(move |_webview, url| is_app_address(url, dev_url.as_ref()))
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_results_use_camel_case() {
        assert_eq!(
            serde_json::to_value(SpellingCheck {
                unknown: vec![0, 2]
            })
            .unwrap(),
            serde_json::json!({ "unknown": [0, 2] })
        );
        assert_eq!(
            serde_json::to_value(SpellingSuggestions {
                suggestions: vec!["the".to_owned()]
            })
            .unwrap(),
            serde_json::json!({ "suggestions": ["the"] })
        );
        assert_eq!(
            serde_json::to_value(AppSubscription {
                subscription_id: "a".to_owned()
            })
            .unwrap(),
            serde_json::json!({ "subscriptionId": "a" })
        );
    }

    #[test]
    fn the_system_opener_is_not_called_in_the_tests() {
        // Only a test opener runs. The test only checks the debug text.
        let opener = LinkOpener::with(|_| Ok(()));
        assert_eq!(format!("{opener:?}"), "LinkOpener");
        assert!((opener.0)("https://example.org/").is_ok());
    }
}
