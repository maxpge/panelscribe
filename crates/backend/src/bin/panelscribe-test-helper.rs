//! The helper program of the process tests (`docs/M1-DESIGN.md`, Sections 7.3 and 7.4).
//!
//! The tests start this program and stop it with `Child::kill` at a random time. The application does
//! not use it. Each line on the standard output is one result: `ready`, `ok <operation>` or
//! `error <operation> <code> <message key>`.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use panelscribe_backend::appdata::AppData;
use panelscribe_backend::clock::SystemClock;
use panelscribe_backend::cloud::CloudContext;
use panelscribe_backend::errors::AdapterError;
use panelscribe_backend::session::{Session, SessionManager, SessionOptions};
use panelscribe_backend::test_support::write_loop_content;
use panelscribe_backend::types::{HistoryLocation, SnapshotKind, WriteCondition};

fn say(line: &str) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}

fn report<T>(operation: &str, result: Result<T, AdapterError>) -> Option<T> {
    match result {
        Ok(value) => {
            say(&format!("ok {operation}"));
            Some(value)
        }
        Err(error) => {
            say(&format!(
                "error {operation} {} {}",
                error.code.as_str(),
                error.message_key
            ));
            None
        }
    }
}

/// A manager with a short quiet period (Section 5.1, step 7). Thus the process tests stop the helper in
/// all steps of a snapshot, not only in the wait.
fn manager(app_data: &Path, watch: bool) -> SessionManager {
    SessionManager::with_options(
        AppData::new(app_data.to_path_buf()),
        Arc::new(SystemClock),
        CloudContext::current(),
        SessionOptions {
            watch,
            quiet_period: Duration::from_millis(10),
            ..SessionOptions::default()
        },
    )
}

fn open(manager: &SessionManager, root: &Path) -> Result<Arc<Session>, AdapterError> {
    let info = manager.open(root)?;
    manager.session(&info.session_id)
}

fn write_loop(app_data: &Path, root: &Path, file: &str, rounds: u64) -> Result<(), AdapterError> {
    let manager = manager(app_data, false);
    let session = open(&manager, root)?;
    say("ready");
    let mut base = session.read_text(file).ok().map(|text| text.content_hash);
    for k in 1..=rounds {
        let content = write_loop_content(k);
        session.record_edit(file, &content, base.clone())?;
        let written = session.write_file(file, &content, WriteCondition::Any)?;
        base = Some(written.content_hash);
    }
    manager.close_all();
    Ok(())
}

fn snapshot_loop(app_data: &Path, root: &Path) -> Result<(), AdapterError> {
    let manager = manager(app_data, false);
    let session = open(&manager, root)?;
    say("ready");
    let mut round = 0u64;
    loop {
        round += 1;
        session.write_file(
            "notes/loop.md",
            &format!("round {round}\n"),
            WriteCondition::Any,
        )?;
        session.take_snapshot(SnapshotKind::Auto, None)?;
        session.take_snapshot(SnapshotKind::Milestone, Some(&format!("Round {round}")))?;
    }
}

fn restore(app_data: &Path, root: &Path, snapshot_id: &str) -> Result<(), AdapterError> {
    let manager = manager(app_data, false);
    let session = open(&manager, root)?;
    session.set_step_hook(Some(Arc::new(|step: &str| {
        say(step);
        Ok(())
    })));
    session.restore_snapshot(snapshot_id)?;
    say("done");
    manager.close_all();
    Ok(())
}

/// Each session operation one time (R18). The function continues after an error and reports it.
fn all_operations(app_data: &Path, root: &Path, try_git_paths: bool) -> Result<(), AdapterError> {
    let manager = manager(app_data, true);
    let session = open(&manager, root)?;
    say("ready");
    report(
        "write",
        session.write_file("notes/helper.md", "helper\n", WriteCondition::Any),
    );
    report(
        "record-edit",
        session.record_edit("notes/helper.md", "helper edit\n", None),
    );
    report("create-folder", session.create_folder("helper-folder"));
    if let Some(entry) = report("delete-to-trash", session.delete_to_trash("helper-folder")) {
        report(
            "restore-from-trash",
            session.restore_from_trash(&entry.entry_id),
        );
    }
    let first = report("snapshot", session.take_snapshot(SnapshotKind::Auto, None));
    report(
        "milestone",
        session.take_snapshot(SnapshotKind::Milestone, Some("Helper")),
    );
    report("list", session.list_snapshots());
    if let Some(first) = first {
        report(
            "restore",
            session.restore_snapshot(&first.snapshot.snapshot_id),
        );
    }
    report("history-size", session.history_size());
    report("retention", session.run_retention_now());
    report(
        "location-app-data",
        session.set_history_location(HistoryLocation::AppData),
    );
    report(
        "location-project",
        session.set_history_location(HistoryLocation::Project),
    );
    if try_git_paths {
        for path in ["notes/config", "notes/hooks/post-checkout"] {
            report(
                &format!("write-git-path {path}"),
                session.write_file(path, "x\n", WriteCondition::Any),
            );
        }
    }
    report("close", manager.close(&session.info().session_id));
    Ok(())
}

fn run(arguments: &[String]) -> Result<(), String> {
    let path = |index: usize| -> Result<PathBuf, String> {
        arguments
            .get(index)
            .map(PathBuf::from)
            .ok_or_else(|| "an argument is missing".to_owned())
    };
    let text = |index: usize| -> Result<&str, String> {
        arguments
            .get(index)
            .map(String::as_str)
            .ok_or_else(|| "an argument is missing".to_owned())
    };
    let show = |error: AdapterError| format!("{} {}", error.code.as_str(), error.message_key);
    match text(0)? {
        "write-loop" => {
            let rounds = text(4)?
                .parse::<u64>()
                .map_err(|_| "the number of rounds is not valid".to_owned())?;
            write_loop(&path(1)?, &path(2)?, text(3)?, rounds).map_err(show)
        }
        "snapshot-loop" => snapshot_loop(&path(1)?, &path(2)?).map_err(show),
        "restore" => restore(&path(1)?, &path(2)?, text(3)?).map_err(show),
        "all-operations" => {
            let try_git_paths = arguments
                .get(3)
                .is_some_and(|flag| flag == "--try-git-paths");
            all_operations(&path(1)?, &path(2)?, try_git_paths).map_err(show)
        }
        _ => Err("the subcommand is not known".to_owned()),
    }
}

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match run(&arguments) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("panelscribe-test-helper: {message}");
            ExitCode::FAILURE
        }
    }
}
