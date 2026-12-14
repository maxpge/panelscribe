//! Sidecar programs (pandoc and Typst).
//!
//! Rules:
//! - The backend starts a sidecar only with a fixed argument list.
//! - The backend never starts a sidecar through a shell.
//! - Each start has a timeout.
//!
//! The bundled files have the prefix `panelscribe-`, for example `panelscribe-pandoc`.
//! Thus a Linux package does not put a second `pandoc` in `/usr/bin`.
//! Such a file can conflict with the `pandoc` package of the distribution,
//! and it can replace the `pandoc` of the user on `PATH`.
//!
//! Tauri copies each `externalBin` file into the folder of the main executable.
//! The copy has no target triple in its name, for example `panelscribe-pandoc` or `panelscribe-pandoc.exe`.
//! The source folder `apps/desktop/src-tauri/binaries` has the names with the target triple,
//! for example `panelscribe-pandoc-x86_64-unknown-linux-gnu`. [`find_sidecar`] accepts both forms.
//! It never accepts a file with only the program name, for example a system `pandoc`.

use std::fmt;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

/// The target triple of this build, for example `x86_64-unknown-linux-gnu`.
pub const TARGET_TRIPLE: &str = env!("PANELSCRIBE_TARGET_TRIPLE");

/// The maximum time for `<program> --version`.
pub const VERSION_TIMEOUT: Duration = Duration::from_secs(5);

/// The maximum number of bytes that the backend reads from the version output.
const MAX_VERSION_OUTPUT: u64 = 64 * 1024;

/// The time between two checks for the end of the process.
const POLL_INTERVAL: Duration = Duration::from_millis(10);

/// The prefix of each bundled sidecar file name.
pub const FILE_PREFIX: &str = "panelscribe-";

/// One pinned sidecar program.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SidecarSpec {
    /// The program name, for example `pandoc`.
    pub name: String,
    /// The pinned version, for example `3.14`.
    pub pinned_version: String,
}

/// The file name of the sidecar next to the main executable,
/// for example `panelscribe-pandoc`, or `panelscribe-pandoc.exe` on Windows.
pub fn executable_name(name: &str) -> String {
    format!("{FILE_PREFIX}{name}{}", std::env::consts::EXE_SUFFIX)
}

/// The file name with the target triple, for example `panelscribe-pandoc-x86_64-unknown-linux-gnu`.
pub fn triple_executable_name(name: &str) -> String {
    format!(
        "{FILE_PREFIX}{name}-{TARGET_TRIPLE}{}",
        std::env::consts::EXE_SUFFIX
    )
}

/// The folder of the running executable. Tauri puts the sidecars in this folder.
pub fn executable_folder() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    executable.parent().map(Path::to_path_buf)
}

/// Find a sidecar program in the given folders. Examine the folders in sequence.
///
/// In each folder, look for the name without the target triple first,
/// then for the name with the target triple.
pub fn find_sidecar(name: &str, folders: &[PathBuf]) -> Option<PathBuf> {
    let names = [executable_name(name), triple_executable_name(name)];
    folders
        .iter()
        .flat_map(|folder| names.iter().map(move |file| folder.join(file)))
        .find(|candidate| candidate.is_file())
}

/// The reasons why the version query can fail.
#[derive(Debug)]
pub enum VersionError {
    /// The program did not start.
    Start(io::Error),
    /// The program did not stop before the timeout. The backend stopped it.
    Timeout,
    /// The program stopped with an error status.
    Failed(ExitStatus),
    /// The output does not contain a version.
    NoVersion(String),
}

impl fmt::Display for VersionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VersionError::Start(error) => write!(f, "the program did not start: {error}"),
            VersionError::Timeout => write!(f, "the program did not stop before the timeout"),
            VersionError::Failed(status) => write!(f, "the program stopped with {status}"),
            VersionError::NoVersion(line) => write!(f, "the output has no version: {line:?}"),
        }
    }
}

impl std::error::Error for VersionError {}

/// Run `<program> --version` and return the version.
///
/// The function uses a fixed argument list and no shell. Standard input is empty.
/// If the program does not stop before `timeout`, the function stops the program.
pub fn query_version(
    program: &Path,
    name: &str,
    timeout: Duration,
) -> Result<String, VersionError> {
    let output = run_with_timeout(program, &["--version"], timeout)?;
    let text = String::from_utf8_lossy(&output);
    parse_version(name, &text)
        .ok_or_else(|| VersionError::NoVersion(text.lines().next().unwrap_or_default().to_owned()))
}

/// Find the sidecar and return the version that it reports.
/// Return `None` if the function cannot find the program or the program does not give a version.
pub fn found_version(spec: &SidecarSpec, folders: &[PathBuf], timeout: Duration) -> Option<String> {
    let program = find_sidecar(&spec.name, folders)?;
    query_version(&program, &spec.name, timeout).ok()
}

/// Get the version from the first line of the version output.
///
/// Examples of a first line:
/// - `pandoc 3.14`
/// - `panelscribe-pandoc.exe 3.14` (some builds of pandoc use the name of the file that started them)
/// - `typst 0.15.1 (8ace67d9 @ 2026-11-02)`
pub fn parse_version(name: &str, output: &str) -> Option<String> {
    let first_line = output.lines().next()?;
    let mut words = first_line.split_whitespace();
    let program = words.next()?.to_ascii_lowercase();
    let version = words.next()?;

    let program = program.strip_prefix(FILE_PREFIX).unwrap_or(&program);
    let rest = program.strip_prefix(&name.to_ascii_lowercase())?;
    let name_agrees = rest.is_empty() || rest.starts_with(['.', '-', '_']);
    let version_is_valid = version.starts_with(|c: char| c.is_ascii_digit())
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'));
    (name_agrees && version_is_valid).then(|| version.to_owned())
}

/// Run a program with a fixed argument list and return its standard output.
fn run_with_timeout(
    program: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<Vec<u8>, VersionError> {
    let deadline = Instant::now() + timeout;
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_console_window(&mut command);
    let mut child = command.spawn().map_err(VersionError::Start)?;

    // Read the output in a different thread, so that a full pipe cannot stop the program.
    let (sender, receiver) = mpsc::channel();
    if let Some(stdout) = child.stdout.take() {
        thread::spawn(move || {
            let mut stdout = stdout;
            let mut bytes = Vec::new();
            // Keep the first bytes. Read and discard the remaining bytes, so that the program can stop.
            let result = (&mut stdout)
                .take(MAX_VERSION_OUTPUT)
                .read_to_end(&mut bytes)
                .and_then(|_| io::copy(&mut stdout, &mut io::sink()))
                .map(|_| bytes);
            // The receiver can stop waiting before this point. Then the send fails. Ignore that.
            let _ = sender.send(result);
        });
    }

    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                stop(&mut child);
                return Err(VersionError::Timeout);
            }
            Ok(None) => thread::sleep(POLL_INTERVAL),
            Err(error) => {
                stop(&mut child);
                return Err(VersionError::Start(error));
            }
        }
    };
    if !status.success() {
        return Err(VersionError::Failed(status));
    }

    // A child process of the program can keep the pipe open. Do not wait after the deadline.
    let remaining = deadline.saturating_duration_since(Instant::now());
    match receiver.recv_timeout(remaining.max(POLL_INTERVAL)) {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(error)) => Err(VersionError::Start(error)),
        Err(_) => Err(VersionError::Timeout),
    }
}

/// Stop the program and collect its exit status.
fn stop(child: &mut std::process::Child) {
    // The program can stop between the check and the kill. Then the kill fails. Ignore that.
    let _ = child.kill();
    let _ = child.wait();
}

/// On Windows, a console program opens a console window. A GUI application must prevent this.
#[cfg(windows)]
fn hide_console_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console_window(_command: &mut Command) {}

/// Help for tests that write and start small scripts.
#[cfg(all(test, unix))]
pub(crate) mod test_support {
    use std::fs::OpenOptions;
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::Path;
    use std::sync::{Mutex, MutexGuard};

    /// Linux refuses to start a file that is open for writing ("text file busy").
    /// A different test thread can start a process while a script file is open,
    /// and that process gets a copy of the open file. Thus all tests that write
    /// or start scripts hold this lock.
    static PROCESS_LOCK: Mutex<()> = Mutex::new(());

    pub(crate) fn lock() -> MutexGuard<'static, ()> {
        PROCESS_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Write an executable shell script. Hold the lock from [`lock`] while you call this function.
    pub(crate) fn write_script(path: &Path, body: &str) {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o755)
            .open(path)
            .unwrap();
        file.write_all(format!("#!/bin/sh\n{body}\n").as_bytes())
            .unwrap();
        file.sync_all().unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_pandoc_version() {
        let output = "pandoc 3.14\nFeatures: +server +lua\nScripting engine: Lua 5.4\n";
        assert_eq!(parse_version("pandoc", output).as_deref(), Some("3.14"));
    }

    #[test]
    fn parse_typst_version() {
        let output = "typst 0.15.1 (8ace67d9 @ 2026-11-02)\n";
        assert_eq!(parse_version("typst", output).as_deref(), Some("0.15.1"));
    }

    #[test]
    fn parse_accepts_the_program_file_name() {
        for (name, output, version) in [
            ("pandoc", "pandoc.exe 3.14", "3.14"),
            ("pandoc", "pandoc-x86_64-unknown-linux-gnu 3.14", "3.14"),
            ("pandoc", "panelscribe-pandoc 3.14", "3.14"),
            ("pandoc", "panelscribe-pandoc.exe 3.14", "3.14"),
            (
                "pandoc",
                "panelscribe-pandoc-x86_64-pc-windows-msvc.exe 3.14",
                "3.14",
            ),
            ("typst", "Typst 0.15.1", "0.15.1"),
        ] {
            assert_eq!(
                parse_version(name, output).as_deref(),
                Some(version),
                "output {output:?}"
            );
        }
    }

    #[test]
    fn parse_accepts_windows_line_ends() {
        assert_eq!(
            parse_version("pandoc", "pandoc 3.14\r\nFeatures").as_deref(),
            Some("3.14")
        );
    }

    #[test]
    fn parse_refuses_other_output() {
        for (name, output) in [
            ("pandoc", ""),
            ("pandoc", "\npandoc 3.14"),
            ("pandoc", "pandoc"),
            ("pandoc", "typst 0.15.1"),
            ("pandoc", "pandocx 3.14"),
            ("pandoc", "panelscribe-typst 3.14"),
            ("pandoc", "panelscribe- 3.14"),
            ("pandoc", "pandoc version"),
            ("pandoc", "pandoc v3.14"),
            ("typst", "typst 0.15.1;rm"),
            ("typst", "error: unknown argument"),
        ] {
            assert_eq!(parse_version(name, output), None, "output {output:?}");
        }
    }

    #[test]
    fn executable_names_use_the_prefix_and_the_platform_suffix() {
        let suffix = std::env::consts::EXE_SUFFIX;
        assert_eq!(
            executable_name("pandoc"),
            format!("panelscribe-pandoc{suffix}")
        );
        assert_eq!(
            triple_executable_name("typst"),
            format!("panelscribe-typst-{TARGET_TRIPLE}{suffix}")
        );
    }

    /// A Linux package puts the main executable in `/usr/bin`. The system `pandoc` can also be there.
    /// The backend must not use it.
    #[test]
    fn find_ignores_a_program_with_only_the_program_name() {
        let dir = tempfile::tempdir().unwrap();
        let suffix = std::env::consts::EXE_SUFFIX;
        std::fs::write(dir.path().join(format!("pandoc{suffix}")), "").unwrap();
        std::fs::write(
            dir.path().join(format!("pandoc-{TARGET_TRIPLE}{suffix}")),
            "",
        )
        .unwrap();
        assert_eq!(find_sidecar("pandoc", &[dir.path().to_path_buf()]), None);

        let bundled = dir.path().join(executable_name("pandoc"));
        std::fs::write(&bundled, "").unwrap();
        assert_eq!(
            find_sidecar("pandoc", &[dir.path().to_path_buf()]),
            Some(bundled)
        );
    }

    #[test]
    fn find_returns_none_when_no_folder_has_the_program() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(find_sidecar("pandoc", &[dir.path().to_path_buf()]), None);
        assert_eq!(find_sidecar("pandoc", &[]), None);
    }

    #[test]
    fn find_ignores_a_folder_with_the_program_name() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(executable_name("pandoc"))).unwrap();
        assert_eq!(find_sidecar("pandoc", &[dir.path().to_path_buf()]), None);
    }

    #[test]
    fn find_accepts_both_file_names_and_prefers_the_first_folder() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let with_triple = first.path().join(triple_executable_name("typst"));
        std::fs::write(&with_triple, "").unwrap();
        let plain = second.path().join(executable_name("typst"));
        std::fs::write(&plain, "").unwrap();
        let folders = [first.path().to_path_buf(), second.path().to_path_buf()];
        assert_eq!(find_sidecar("typst", &folders), Some(with_triple.clone()));

        // In one folder, the name without the triple comes first.
        let plain_in_first = first.path().join(executable_name("typst"));
        std::fs::write(&plain_in_first, "").unwrap();
        assert_eq!(find_sidecar("typst", &folders), Some(plain_in_first));
    }

    #[test]
    fn missing_program_gives_a_start_error() {
        let dir = tempfile::tempdir().unwrap();
        let result = query_version(&dir.path().join("missing"), "pandoc", VERSION_TIMEOUT);
        assert!(matches!(result, Err(VersionError::Start(_))), "{result:?}");
    }

    #[cfg(unix)]
    mod scripts {
        use super::*;
        use crate::sidecar::test_support::{lock, write_script};

        #[test]
        fn fake_pandoc_gives_its_version() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            write_script(
                &program,
                "echo 'pandoc 3.14'\necho 'Features: +server +lua'",
            );
            let version = query_version(&program, "pandoc", VERSION_TIMEOUT).unwrap();
            assert_eq!(version, "3.14");
        }

        #[test]
        fn fake_typst_gives_its_version() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("typst");
            write_script(&program, "echo 'typst 0.15.1 (8ace67d9 @ 2026-11-02)'");
            let version = query_version(&program, "typst", VERSION_TIMEOUT).unwrap();
            assert_eq!(version, "0.15.1");
        }

        #[test]
        fn program_gets_only_the_fixed_argument() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            let record = dir.path().join("arguments.txt");
            write_script(
                &program,
                &format!(
                    "printf '%s\\n' \"$#\" \"$@\" > '{}'\necho 'pandoc 3.14'",
                    record.display()
                ),
            );
            query_version(&program, "pandoc", VERSION_TIMEOUT).unwrap();
            assert_eq!(std::fs::read_to_string(&record).unwrap(), "1\n--version\n");
        }

        #[test]
        fn program_that_does_not_stop_is_stopped_at_the_timeout() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            write_script(&program, "exec sleep 30");
            let start = Instant::now();
            let result = query_version(&program, "pandoc", Duration::from_millis(300));
            assert!(matches!(result, Err(VersionError::Timeout)), "{result:?}");
            assert!(start.elapsed() < Duration::from_secs(5));
        }

        #[test]
        fn child_process_that_keeps_the_output_open_gives_a_timeout() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            // The script stops at once, but a child process keeps the output pipe open.
            write_script(&program, "sleep 30 &\necho 'pandoc 3.14'");
            let start = Instant::now();
            let result = query_version(&program, "pandoc", Duration::from_millis(300));
            assert!(matches!(result, Err(VersionError::Timeout)), "{result:?}");
            assert!(start.elapsed() < Duration::from_secs(5));
        }

        #[test]
        fn error_status_gives_failed() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            write_script(&program, "echo 'pandoc 3.14'\nexit 3");
            let result = query_version(&program, "pandoc", VERSION_TIMEOUT);
            assert!(matches!(result, Err(VersionError::Failed(_))), "{result:?}");
        }

        #[test]
        fn output_without_a_version_gives_no_version() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            write_script(&program, "echo 'hello'");
            let result = query_version(&program, "pandoc", VERSION_TIMEOUT);
            assert!(
                matches!(result, Err(VersionError::NoVersion(_))),
                "{result:?}"
            );
        }

        #[test]
        fn large_output_does_not_block_the_program() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            let program = dir.path().join("pandoc");
            write_script(
                &program,
                "echo 'pandoc 3.14'\ni=0\nwhile [ $i -lt 3000 ]; do echo 'line of text for the pipe buffer'; i=$((i+1)); done",
            );
            let version = query_version(&program, "pandoc", VERSION_TIMEOUT).unwrap();
            assert_eq!(version, "3.14");
        }

        #[test]
        fn found_version_finds_and_runs_the_sidecar() {
            let _guard = lock();
            let dir = tempfile::tempdir().unwrap();
            write_script(
                &dir.path().join(triple_executable_name("pandoc")),
                &format!("echo 'panelscribe-pandoc-{TARGET_TRIPLE} 3.14'"),
            );
            let spec = SidecarSpec {
                name: "pandoc".to_owned(),
                pinned_version: "3.14".to_owned(),
            };
            let folders = [dir.path().to_path_buf()];
            assert_eq!(
                found_version(&spec, &folders, VERSION_TIMEOUT).as_deref(),
                Some("3.14")
            );

            let empty = tempfile::tempdir().unwrap();
            let folders = [empty.path().to_path_buf()];
            assert_eq!(found_version(&spec, &folders, VERSION_TIMEOUT), None);
        }
    }
}
