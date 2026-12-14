//! IPC tests with the Tauri mock runtime.
//!
//! The tests use the real configuration and the real capability files.
//! They examine the command names, the JSON shapes and the permissions of the frontend.

use serde_json::{Value, json};
use tauri::Manager;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;

use crate::add_commands;
use crate::project_roots::ProjectRoots;

fn app() -> tauri::App<MockRuntime> {
    add_commands(mock_builder())
        .build(tauri::generate_context!())
        .expect("the mock application must start")
}

/// The URL of the local frontend. Requests from this URL get the local capabilities.
fn local_url() -> tauri::Url {
    let url = if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };
    url.parse().unwrap()
}

fn invoke(
    webview: &tauri::WebviewWindow<MockRuntime>,
    cmd: &str,
    body: Value,
) -> Result<Value, Value> {
    let request = InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: local_url(),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    };
    get_ipc_response(webview, request).map(|body| body.deserialize::<Value>().unwrap())
}

/// Make the main window from the window configuration in `tauri.conf.json`.
fn main_window(app: &tauri::App<MockRuntime>) -> tauri::WebviewWindow<MockRuntime> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .expect("the configuration must contain the main window")
        .clone();
    tauri::WebviewWindowBuilder::from_config(app, &config)
        .unwrap()
        .build()
        .unwrap()
}

/// The access control list (ACL) of Tauri refused the command. A different error is not sufficient.
fn assert_acl_refusal(error: &Value, cmd: &str) {
    let text = error.as_str().unwrap_or_default();
    assert!(
        text.contains("not allowed"),
        "{cmd} must get an ACL refusal, not {error}"
    );
}

#[test]
fn get_app_info_gives_the_documented_json() {
    let app = app();
    let window = main_window(&app);
    let info = invoke(&window, "get_app_info", json!({})).unwrap();
    assert_eq!(info["name"], "Panelscribe");
    assert_eq!(info["version"], "0.0.0");
    assert!(matches!(
        info["platform"].as_str(),
        Some("macos" | "windows" | "linux")
    ));
    let sidecars = info["sidecars"].as_array().unwrap();
    let names: Vec<&str> = sidecars
        .iter()
        .map(|sidecar| sidecar["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["pandoc", "typst"]);
    for sidecar in sidecars {
        let keys: Vec<&String> = sidecar.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["foundVersion", "name", "pinnedVersion"]);
        assert!(sidecar["pinnedVersion"].is_string());
    }
}

#[test]
fn read_project_file_refuses_a_root_that_the_user_did_not_select() {
    let app = app();
    let window = main_window(&app);
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("abstract.md"), "Text.\n").unwrap();
    let root = dir.path().to_str().unwrap();
    let error = invoke(
        &window,
        "read_project_file",
        json!({ "projectRoot": root, "relativePath": "abstract.md" }),
    )
    .unwrap_err();
    assert_eq!(
        error,
        json!({
            "code": "path.outside_project",
            "messageKey": "error.root_not_selected",
            "params": { "path": root }
        })
    );
}

#[test]
fn read_project_file_reads_a_file_in_a_selected_root() {
    let app = app();
    let window = main_window(&app);
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("abstract.md"), "Text.\n").unwrap();
    app.state::<ProjectRoots>().allow(dir.path());
    let root = dir.path().to_str().unwrap();

    let text = invoke(
        &window,
        "read_project_file",
        json!({ "projectRoot": root, "relativePath": "abstract.md" }),
    )
    .unwrap();
    assert_eq!(text, json!("Text.\n"));

    let error = invoke(
        &window,
        "read_project_file",
        json!({ "projectRoot": root, "relativePath": "missing.md" }),
    )
    .unwrap_err();
    assert_eq!(
        error,
        json!({
            "code": "path.not_found",
            "messageKey": "error.path_not_found",
            "params": { "path": "missing.md" }
        })
    );

    let error = invoke(
        &window,
        "read_project_file",
        json!({ "projectRoot": root, "relativePath": "../x" }),
    )
    .unwrap_err();
    assert_eq!(error["code"], "path.outside_project");
    assert_eq!(error["messageKey"], "error.path_outside_project");
}

#[test]
fn read_project_file_needs_the_camel_case_arguments() {
    let app = app();
    let window = main_window(&app);
    let result = invoke(
        &window,
        "read_project_file",
        json!({ "project_root": "/", "relative_path": "x" }),
    );
    assert!(result.is_err());
}

/// The frontend must not use the plugins directly. The capability permits only the three commands.
#[test]
fn frontend_cannot_call_plugin_commands() {
    let app = app();
    let window = main_window(&app);
    for cmd in [
        "plugin:dialog|open",
        "plugin:dialog|message",
        "plugin:fs|read_text_file",
        "plugin:shell|execute",
        "plugin:window-state|save_window_state",
        "plugin:window|set_title",
        "plugin:event|listen",
    ] {
        let error = invoke(&window, cmd, json!({})).unwrap_err();
        assert_acl_refusal(&error, cmd);
    }
}

/// A window with a different label has no capability.
#[test]
fn other_windows_cannot_call_the_commands() {
    let app = app();
    let other = tauri::WebviewWindowBuilder::new(&app, "other", Default::default())
        .build()
        .unwrap();
    let error = invoke(&other, "get_app_info", json!({})).unwrap_err();
    assert_acl_refusal(&error, "get_app_info");
}
