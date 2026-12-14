//! IPC tests with the Tauri mock runtime.
//!
//! The tests use the real configuration and the real capability files.
//! They examine the command names, the JSON shapes and the permissions of the frontend.

use serde_json::{Value, json};
use tauri::Manager;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;

use crate::project_roots::ProjectRoots;
use crate::{AppDataLocation, add_commands};

/// A mock application with a temporary application data folder.
struct TestApp {
    app: tauri::App<MockRuntime>,
    _data: tempfile::TempDir,
}

impl std::ops::Deref for TestApp {
    type Target = tauri::App<MockRuntime>;

    fn deref(&self) -> &Self::Target {
        &self.app
    }
}

fn app_with_data(data: &std::path::Path) -> tauri::App<MockRuntime> {
    add_commands(
        mock_builder(),
        AppDataLocation::Fixed(data.to_path_buf()),
        false,
    )
    .build(tauri::generate_context!())
    .expect("the mock application must start")
}

fn app() -> TestApp {
    let data = tempfile::tempdir().unwrap();
    TestApp {
        app: app_with_data(data.path()),
        _data: data,
    }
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
    let other = tauri::WebviewWindowBuilder::new(&app.app, "other", Default::default())
        .build()
        .unwrap();
    let error = invoke(&other, "get_app_info", json!({})).unwrap_err();
    assert_acl_refusal(&error, "get_app_info");
}

/// The commands of `build.rs`, read from its source text.
fn build_commands() -> Vec<String> {
    let source = include_str!("../build.rs");
    let start = source.find("const COMMANDS").unwrap();
    let end = start + source[start..].find("];").unwrap();
    source[start..end]
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            line.strip_prefix('"')
                .and_then(|rest| rest.strip_suffix("\","))
                .map(str::to_owned)
        })
        .collect()
}

/// Each command of `docs/IPC.md` is in `build.rs`, has a permission in the capability file and has a
/// handler. The capability has no other permission.
#[test]
fn each_command_has_exactly_one_permission() {
    let commands = build_commands();
    assert_eq!(commands.len(), 30);
    let capability: Value =
        serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    let expected: Vec<String> = commands
        .iter()
        .map(|command| format!("allow-{}", command.replace('_', "-")))
        .collect();
    assert_eq!(permissions, expected);
    let ipc = include_str!("../../../../docs/IPC.md");
    for command in &commands {
        assert!(
            ipc.contains(&format!("| `{command}` |")),
            "{command} is not in IPC.md"
        );
    }
    let app = app();
    let window = main_window(&app);
    for command in &commands {
        if command == "select_project_folder" {
            // The command opens the folder dialog. The M0 tests cover it.
            continue;
        }
        if let Err(error) = invoke(&window, command, json!({})) {
            let text = error.to_string();
            assert!(!text.contains("not allowed"), "{command}: {text}");
            assert!(
                !text.contains("not found"),
                "{command} has no handler: {text}"
            );
        }
    }
}

fn project_folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("panelscribe.yaml"),
        "format_version: 1\nproject_id: 0b5f4c1e-7a8d-4c3b-9e2f-1a2b3c4d5e6f\ntitle: IPC\n",
    )
    .unwrap();
    std::fs::create_dir(dir.path().join("notes")).unwrap();
    std::fs::write(dir.path().join("notes/a.md"), "first\n").unwrap();
    dir
}

#[test]
fn a_session_works_through_the_commands() {
    let app = app();
    let window = main_window(&app);
    let project = project_folder();
    let root = project.path().to_str().unwrap();
    let error = invoke(&window, "open_project", json!({ "projectRoot": root })).unwrap_err();
    assert_eq!(error["messageKey"], "error.root_not_selected");
    app.state::<ProjectRoots>().allow(project.path());
    let info = invoke(&window, "open_project", json!({ "projectRoot": root })).unwrap();
    assert_eq!(info["access"], "read_write");
    let session_id = info["sessionId"].as_str().unwrap().to_owned();
    let again = invoke(&window, "open_project", json!({ "projectRoot": root })).unwrap();
    assert_eq!(again["sessionId"], info["sessionId"]);

    let text = invoke(
        &window,
        "read_project_text",
        json!({ "sessionId": session_id, "relativePath": "notes/a.md" }),
    )
    .unwrap();
    assert_eq!(text["text"], "first\n");
    let written = invoke(
        &window,
        "write_project_file",
        json!({
            "sessionId": session_id,
            "relativePath": "notes/a.md",
            "text": "second\n",
            "condition": { "kind": "hash", "hash": text["contentHash"] }
        }),
    )
    .unwrap();
    assert_eq!(written["contentHash"].as_str().unwrap().len(), 64);
    let conflict = invoke(
        &window,
        "write_project_file",
        json!({
            "sessionId": session_id,
            "relativePath": "notes/a.md",
            "text": "third\n",
            "condition": { "kind": "absent" }
        }),
    )
    .unwrap_err();
    assert_eq!(conflict["code"], "file.conflict");
    let names = invoke(
        &window,
        "list_project_dir",
        json!({ "projectRoot": root, "relativePath": "" }),
    )
    .unwrap();
    assert_eq!(names, json!([".panelscribe", "notes", "panelscribe.yaml"]));
    let reserved = invoke(
        &window,
        "write_project_file",
        json!({
            "sessionId": session_id,
            "relativePath": ".git/config",
            "text": "x",
            "condition": { "kind": "any" }
        }),
    )
    .unwrap_err();
    assert_eq!(reserved["code"], "path.reserved");

    let subscription = invoke(
        &window,
        "subscribe_project_events",
        json!({ "sessionId": session_id, "onEvent": "__CHANNEL__:7" }),
    )
    .unwrap();
    let subscription_id = subscription["subscriptionId"].as_str().unwrap().to_owned();
    let snapshot = invoke(
        &window,
        "save_milestone",
        json!({ "sessionId": session_id, "name": "First" }),
    )
    .unwrap();
    assert_eq!(snapshot["snapshot"]["kind"], "milestone");
    let refused_kind = invoke(
        &window,
        "take_snapshot",
        json!({ "sessionId": session_id, "kind": "milestone" }),
    );
    assert!(refused_kind.is_err());
    let list = invoke(
        &window,
        "list_snapshots",
        json!({ "sessionId": session_id }),
    )
    .unwrap();
    assert_eq!(list.as_array().unwrap().len(), 1);
    invoke(
        &window,
        "unsubscribe_project_events",
        json!({ "sessionId": session_id, "subscriptionId": subscription_id }),
    )
    .unwrap();
    let state = invoke(
        &window,
        "get_recovery_state",
        json!({ "sessionId": session_id }),
    )
    .unwrap();
    assert_eq!(state, json!({ "edits": [], "interruptedChange": null }));
    let not_found = invoke(
        &window,
        "restore_snapshot",
        json!({ "sessionId": session_id, "snapshotId": "../x" }),
    )
    .unwrap_err();
    assert_eq!(not_found["code"], "history.not_found");

    assert_eq!(
        invoke(&window, "close_project", json!({ "sessionId": session_id })).unwrap(),
        Value::Null
    );
    let closed = invoke(&window, "list_trash", json!({ "sessionId": session_id })).unwrap_err();
    assert_eq!(closed["code"], "session.not_found");
}

/// The backend permits the roots of the recent projects after a new start. `forget_recent_project` removes
/// the root.
#[test]
fn recent_roots_are_permitted_roots() {
    let data = tempfile::tempdir().unwrap();
    let project = project_folder();
    let root = project.path().to_str().unwrap();
    {
        let app = app_with_data(data.path());
        let window = main_window(&app);
        app.state::<ProjectRoots>().allow(project.path());
        let info = invoke(&window, "open_project", json!({ "projectRoot": root })).unwrap();
        invoke(
            &window,
            "close_project",
            json!({ "sessionId": info["sessionId"] }),
        )
        .unwrap();
    }
    let app = app_with_data(data.path());
    let window = main_window(&app);
    let recent = invoke(&window, "list_recent_projects", json!({})).unwrap();
    let recent_root = recent[0]["root"].as_str().unwrap().to_owned();
    let text = invoke(
        &window,
        "read_project_file",
        json!({ "projectRoot": root, "relativePath": "notes/a.md" }),
    )
    .unwrap();
    assert_eq!(text, json!("first\n"));
    let info = invoke(&window, "open_project", json!({ "projectRoot": root })).unwrap();
    invoke(
        &window,
        "close_project",
        json!({ "sessionId": info["sessionId"] }),
    )
    .unwrap();
    invoke(
        &window,
        "forget_recent_project",
        json!({ "projectRoot": recent_root }),
    )
    .unwrap();
    let error = invoke(&window, "open_project", json!({ "projectRoot": root })).unwrap_err();
    assert_eq!(error["messageKey"], "error.root_not_selected");
}
