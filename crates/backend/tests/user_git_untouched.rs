//! R18: the history store never changes the `.git` folder of the user (`docs/M1-DESIGN.md`,
//! Section 7.4).

mod common;

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::SystemTime;

use panelscribe_backend::hash::ContentHash;

/// The permission bits of an item. On Unix, the full mode (this includes the execute bits). On
/// Windows, only the read-only attribute, because Windows has no execute bit.
fn mode(metadata: &fs::Metadata) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode()
    }
    #[cfg(not(unix))]
    {
        u32::from(metadata.permissions().readonly())
    }
}

type Record = BTreeMap<String, (u32, Option<(u64, SystemTime, ContentHash)>)>;

/// Path → (permission bits, size, modification time, hash) of each file, and path → permission bits
/// of each folder.
fn record(folder: &Path) -> Record {
    let mut result = BTreeMap::new();
    let mut pending = vec![folder.to_path_buf()];
    while let Some(path) = pending.pop() {
        for item in fs::read_dir(&path).unwrap() {
            let item = item.unwrap();
            let relative = item
                .path()
                .strip_prefix(folder)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            let metadata = fs::symlink_metadata(item.path()).unwrap();
            if metadata.is_dir() {
                result.insert(relative, (mode(&metadata), None));
                pending.push(item.path());
            } else {
                let bytes = fs::read(item.path()).unwrap();
                result.insert(
                    relative,
                    (
                        mode(&metadata),
                        Some((
                            metadata.len(),
                            metadata.modified().unwrap(),
                            ContentHash::of_bytes(&bytes),
                        )),
                    ),
                );
            }
        }
    }
    result
}

/// A command with no `GIT_*` variable of the test process.
fn clean_command(program: &str) -> Command {
    let mut command = Command::new(program);
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("GIT_") {
            command.env_remove(name);
        }
    }
    command
}

/// Make the user repository. With `git`, a real repository with one commit. Without `git`, the usual
/// files of a repository. `home` is a folder with no other configuration, so that `git` uses no
/// configuration of the test home.
fn make_user_repository(root: &Path, home: &Path) {
    fs::create_dir_all(home).unwrap();
    // `git commit` can start a background maintenance task. That task writes
    // `objects/maintenance.lock` while the test records the folder. Stop that task.
    fs::write(
        home.join("gitconfig"),
        "[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n",
    )
    .unwrap();
    let git_works = clean_command("git")
        .current_dir(root)
        .env("HOME", home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", home.join("gitconfig"))
        .args(["init", "-q", "-b", "main"])
        .status()
        .is_ok_and(|status| status.success());
    if git_works {
        for arguments in [
            vec!["add", "-A"],
            vec![
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-q",
                "-m",
                "first",
            ],
        ] {
            let status = clean_command("git")
                .current_dir(root)
                .env("HOME", home)
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", home.join("gitconfig"))
                .args(&arguments)
                .status()
                .unwrap();
            assert!(status.success());
        }
    } else {
        let git = root.join(".git");
        for folder in [
            "objects/info",
            "objects/pack",
            "refs/heads",
            "refs/tags",
            "hooks",
        ] {
            fs::create_dir_all(git.join(folder)).unwrap();
        }
        fs::write(git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(
            git.join("config"),
            "[core]\n\trepositoryformatversion = 0\n\tbare = false\n",
        )
        .unwrap();
        fs::write(git.join("description"), "user repository\n").unwrap();
    }
    fs::create_dir_all(root.join(".git/hooks")).unwrap();
    fs::write(
        root.join(".git/hooks/post-checkout"),
        "#!/bin/sh\ntouch hook-ran\n",
    )
    .unwrap();
    // The test compares the permission bits too, so the user hook must be executable.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            root.join(".git/hooks/post-checkout"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
    }
}

/// The test home: a `.gitconfig` with `core.hooksPath`, `init.templateDir` and `core.fsmonitor`.
/// Each points to a script that writes a marker file.
fn make_home(dir: &Path) -> (PathBuf, PathBuf) {
    let home = dir.join("home");
    let marker = dir.join("marker");
    let script = home.join("run.sh");
    fs::create_dir_all(home.join("hooks")).unwrap();
    fs::create_dir_all(home.join("template/hooks")).unwrap();
    let body = format!("#!/bin/sh\ntouch '{}'\n", marker.display());
    fs::write(&script, &body).unwrap();
    for hook in [
        "post-checkout",
        "pre-commit",
        "reference-transaction",
        "post-index-change",
    ] {
        fs::write(home.join("hooks").join(hook), &body).unwrap();
        fs::write(home.join("template/hooks").join(hook), &body).unwrap();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for path in [script.clone(), home.join("hooks/post-checkout")] {
            fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    let config = format!(
        "[core]\n\thooksPath = {}\n\tfsmonitor = {}\n[init]\n\ttemplateDir = {}\n",
        home.join("hooks").display(),
        script.display(),
        home.join("template").display()
    )
    .replace('\\', "/");
    fs::write(home.join(".gitconfig"), &config).unwrap();
    fs::write(home.join("gitconfig-system"), &config).unwrap();
    (home, marker)
}

enum Run {
    Normal,
    CraftedStore,
    Links,
}

fn run(kind: Run) {
    let project = common::Project::new();
    make_user_repository(&project.root, &project.dir.path().join("neutral-home"));
    let (home, marker) = make_home(project.dir.path());
    let root = project.root.clone();
    match kind {
        Run::Normal => {}
        Run::CraftedStore => {
            let store = root.join(".panelscribe/history");
            fs::create_dir_all(store.join("objects/info")).unwrap();
            fs::write(store.join("commondir"), "../../.git\n").unwrap();
            fs::write(
                store.join("objects/info/alternates"),
                "../../../.git/objects\n",
            )
            .unwrap();
        }
        Run::Links => {
            fs::create_dir_all(root.join(".panelscribe")).unwrap();
            common::make_folder_link(&root.join(".git"), &root.join(".panelscribe/history"));
            fs::remove_dir_all(root.join("notes")).unwrap();
            common::make_folder_link(&root.join(".git"), &root.join("notes"));
        }
    }
    let before = record(&root.join(".git"));
    let mut command = Command::new(common::helper());
    command.arg("all-operations").arg(&project.app).arg(&root);
    if matches!(kind, Run::Links) {
        command.arg("--try-git-paths");
    }
    let output = command
        .env("GIT_DIR", root.join(".git"))
        .env("GIT_WORK_TREE", &root)
        .env("GIT_OBJECT_DIRECTORY", root.join(".git/objects"))
        .env("GIT_INDEX_FILE", root.join(".git/index"))
        .env("GIT_CONFIG_GLOBAL", home.join(".gitconfig"))
        .env("GIT_CONFIG_SYSTEM", home.join("gitconfig-system"))
        .env("HOME", &home)
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    println!("{text}");
    assert!(
        output.status.success(),
        "{text}{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let after = record(&root.join(".git"));
    assert_eq!(before, after, "the .git folder changed");
    assert!(!marker.exists(), "a hook or the fsmonitor ran");
    assert!(!root.join("hook-ran").exists());
    match kind {
        Run::Normal | Run::CraftedStore => {
            let errors: Vec<&str> = text
                .lines()
                .filter(|line| line.starts_with("error"))
                .collect();
            assert!(errors.is_empty(), "{errors:?}");
        }
        Run::Links => {
            for path in ["notes/config", "notes/hooks/post-checkout"] {
                let line = text
                    .lines()
                    .find(|line| line.contains(&format!("write-git-path {path} ")))
                    .unwrap();
                assert!(
                    line.starts_with("error") && line.contains("path.reserved"),
                    "{line}"
                );
            }
        }
    }
    if matches!(kind, Run::CraftedStore) {
        let moved = fs::read_dir(root.join(".panelscribe"))
            .unwrap()
            .flatten()
            .any(|item| {
                item.file_name()
                    .to_string_lossy()
                    .starts_with("history-damaged-")
            });
        assert!(moved, "the crafted store did not move");
    }
}

#[test]
fn a_normal_project_leaves_git_untouched() {
    run(Run::Normal);
}

#[test]
fn a_crafted_store_leaves_git_untouched() {
    run(Run::CraftedStore);
}

#[test]
fn links_to_git_leave_git_untouched() {
    run(Run::Links);
}
