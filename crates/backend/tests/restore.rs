//! R9 to R13, R20, R23, R24 and R26: snapshots and restores (`docs/M1-DESIGN.md`, Sections 5.2 and
//! 5.3).

mod common;

use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};

use common::CraftEntry;
use gix::objs::tree::EntryKind;
use panelscribe_backend::clock::{SystemClock, Timestamp};
use panelscribe_backend::errors::ErrorCode;
use panelscribe_backend::history::collect::{BlobCache, QUIET_PERIOD};
use panelscribe_backend::history::linked::LinkPolicy;
use panelscribe_backend::history::{HASH_ONLY_ABOVE, HistoryStore, SnapshotInput, WARN_ABOVE};
use panelscribe_backend::session::SessionOptions;
use panelscribe_backend::test_support::SplitMix64;
use panelscribe_backend::types::{NotRestoredReason, SkipReason, SnapshotKind, WriteCondition};

const NAMES: [&str; 8] = [
    "data",
    "notes",
    "résumé",
    "日本語",
    "grüße",
    "fig-2",
    "a b",
    "ñandú",
];

/// Random file content: text, binary or empty.
fn random_content(random: &mut SplitMix64) -> Vec<u8> {
    match random.range(0, 3) {
        0 => Vec::new(),
        1 => format!("text {}\nline two\n", random.next_u64()).into_bytes(),
        _ => (0..random.range(1, 70_000))
            .map(|_| (random.next_u64() & 0xff) as u8)
            .collect(),
    }
}

/// A random relative path with one to three parts.
fn random_path(random: &mut SplitMix64) -> String {
    let depth = random.range(1, 3);
    let mut parts = Vec::new();
    for _ in 0..depth {
        parts.push(NAMES[random.range(0, NAMES.len() as u64 - 1) as usize].to_owned());
    }
    let last = parts.last_mut().unwrap();
    last.push_str(&format!("-{}.bin", random.range(0, 9)));
    parts.join("/")
}

/// Write a file. A part that is a file on the disk becomes a different name, so that the tree stays
/// valid.
fn write_random(root: &Path, relative: &str, bytes: &[u8]) {
    let path = root.join(relative);
    let mut parent = path.parent().unwrap().to_path_buf();
    while parent != root {
        if parent.is_file() {
            return;
        }
        parent = parent.parent().unwrap().to_path_buf();
    }
    if path.is_dir() {
        return;
    }
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, bytes).unwrap();
}

#[cfg(unix)]
fn modes(
    root: &Path,
    files: &std::collections::BTreeMap<String, Vec<u8>>,
) -> std::collections::BTreeMap<String, bool> {
    use std::os::unix::fs::PermissionsExt;
    files
        .keys()
        .map(|path| {
            let mode = fs::metadata(root.join(path)).unwrap().permissions().mode();
            (path.clone(), mode & 0o111 != 0)
        })
        .collect()
}

#[test]
fn random_trees_restore_byte_for_byte() {
    const SEED: u64 = 0x5eed_0009_2026_1214;
    println!("random tree seed: {SEED:#x}");
    let mut random = SplitMix64::new(SEED);
    for round in 0..6 {
        let project = common::Project::new();
        for _ in 0..random.range(10, 60) {
            let path = random_path(&mut random);
            let content = random_content(&mut random);
            write_random(&project.root, &path, &content);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for (index, path) in common::tree(&project.root).keys().enumerate() {
                if index % 3 == 0 {
                    let full = project.root.join(path);
                    fs::set_permissions(&full, fs::Permissions::from_mode(0o755)).unwrap();
                }
            }
        }
        let expected = common::tree(&project.root);
        #[cfg(unix)]
        let expected_modes = modes(&project.root, &expected);
        let manager = common::manager(&project.app);
        let session = common::open(&manager, &project.root);
        let snapshot = session
            .take_snapshot(SnapshotKind::Milestone, Some("Random"))
            .unwrap();
        assert!(snapshot.skipped_files.is_empty());
        // Change the tree: new files, changed files, removed files and a file in place of a folder.
        let paths: Vec<String> = expected.keys().cloned().collect();
        for (index, path) in paths.iter().enumerate() {
            match index % 4 {
                0 => fs::remove_file(project.root.join(path)).unwrap(),
                1 => fs::write(project.root.join(path), random_content(&mut random)).unwrap(),
                _ => {}
            }
        }
        for _ in 0..10 {
            let path = random_path(&mut random);
            let content = random_content(&mut random);
            write_random(&project.root, &path, &content);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for path in paths.iter().skip(2).step_by(5) {
                let full = project.root.join(path);
                if full.is_file() {
                    fs::set_permissions(&full, fs::Permissions::from_mode(0o644)).unwrap();
                }
            }
        }
        session
            .restore_snapshot(&snapshot.snapshot.snapshot_id)
            .unwrap();
        let restored = common::tree(&project.root);
        assert_eq!(
            restored.keys().collect::<Vec<_>>(),
            expected.keys().collect::<Vec<_>>(),
            "round {round}"
        );
        assert!(restored == expected, "round {round}: the bytes differ");
        #[cfg(unix)]
        assert_eq!(
            modes(&project.root, &restored),
            expected_modes,
            "round {round}"
        );
        manager.close_all();
    }
}

#[test]
fn a_large_file_goes_through_the_stream() {
    let project = common::Project::new();
    let mut random = SplitMix64::new(70);
    let mut bytes = Vec::with_capacity(70 * 1024 * 1024);
    while bytes.len() < 70 * 1024 * 1024 {
        bytes.extend_from_slice(&random.next_u64().to_le_bytes());
    }
    project.write("data/large.bin", &bytes);
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    assert_eq!(snapshot.large_files.len(), 1);
    assert!(snapshot.large_files[0].stored);
    fs::write(project.root.join("data/large.bin"), b"small").unwrap();
    session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    assert!(fs::read(project.root.join("data/large.bin")).unwrap() == bytes);
    manager.close_all();
}

#[test]
fn hash_only_files_are_not_restored() {
    let project = common::Project::new();
    project.write("data/big.bin", &[7u8; 5000]);
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            hash_only_above: 4096,
            warn_above: 1000,
            ..common::options()
        },
    );
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let large = &snapshot.large_files[0];
    assert_eq!(large.path, "data/big.bin");
    assert!(!large.stored);
    fs::write(project.root.join("data/big.bin"), [8u8; 6000]).unwrap();
    let result = session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    assert_eq!(result.not_restored.len(), 1);
    assert_eq!(result.not_restored[0].path, "data/big.bin");
    assert_eq!(result.not_restored[0].reason, NotRestoredReason::HashOnly);
    assert_eq!(
        fs::read(project.root.join("data/big.bin")).unwrap(),
        vec![8u8; 6000]
    );
    manager.close_all();
}

#[test]
fn extra_files_go_to_the_trash_and_come_back() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    project.write("notes/extra.md", b"extra\n");
    project.write("new-folder/inner/file.txt", b"inner\n");
    let result = session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    let mut moved = result.moved_to_trash.clone();
    moved.sort();
    assert_eq!(
        moved,
        vec![
            "new-folder/inner/file.txt".to_owned(),
            "notes/extra.md".to_owned()
        ]
    );
    assert!(!project.root.join("notes/extra.md").exists());
    assert!(!project.root.join("new-folder").exists());
    let entries = session.list_trash().unwrap();
    for entry in &entries {
        session.restore_from_trash(&entry.entry_id).unwrap();
    }
    assert_eq!(
        fs::read(project.root.join("notes/extra.md")).unwrap(),
        b"extra\n"
    );
    assert_eq!(
        fs::read(project.root.join("new-folder/inner/file.txt")).unwrap(),
        b"inner\n"
    );
    manager.close_all();
}

#[test]
fn names_that_differ_only_in_case() {
    let project = common::Project::new();
    project.write("notes/Readme.md", b"readme\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let base = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let store = project.root.join(".panelscribe/history");
    let crafted = common::craft_snapshot(
        &store,
        &base.snapshot.snapshot_id,
        &[
            CraftEntry::blob(b"case.md", b"lower\n"),
            CraftEntry::blob(b"CASE.md", b"upper\n"),
        ],
    );
    // A different program renames the file with a different case.
    fs::rename(
        project.root.join("notes/Readme.md"),
        project.root.join("notes/README.md"),
    )
    .unwrap();
    let result = session.restore_snapshot(&crafted).unwrap();
    let names: Vec<String> = fs::read_dir(project.root.join("notes"))
        .unwrap()
        .map(|item| item.unwrap().file_name().into_string().unwrap())
        .collect();
    if session.info().case_sensitive {
        // Linux CI: both names are files, and the old spelling goes to the trash.
        assert!(result.not_restored.is_empty());
        assert_eq!(fs::read(project.root.join("case.md")).unwrap(), b"lower\n");
        assert_eq!(fs::read(project.root.join("CASE.md")).unwrap(), b"upper\n");
        assert!(names.contains(&"Readme.md".to_owned()));
        assert!(!names.contains(&"README.md".to_owned()));
    } else {
        // macOS and Windows CI: the first name wins, and the second gives `case_collision`. The file
        // gets the spelling of the snapshot (case alignment).
        assert_eq!(result.not_restored.len(), 1, "{:?}", result.not_restored);
        assert_eq!(
            result.not_restored[0].reason,
            NotRestoredReason::CaseCollision
        );
        assert!(names.contains(&"Readme.md".to_owned()), "{names:?}");
        assert!(!names.contains(&"README.md".to_owned()), "{names:?}");
    }
    assert_eq!(
        fs::read(project.root.join("notes/Readme.md")).unwrap(),
        b"readme\n"
    );
    manager.close_all();
}

#[test]
fn snapshots_contain_no_git_folder() {
    let project = common::Project::new();
    project.write(".git/HEAD", b"ref: refs/heads/main\n");
    project.write(".git/objects/ab/cdef", b"object");
    project.write("sub/.git", b"gitdir: ../.git/modules/sub\n");
    project.write("sub/file.md", b"sub\n");
    project.write("other/.GIT/config", b"x");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let store = HistoryStore::open_or_create(&project.root.join(".panelscribe/history")).unwrap();
    let content = store.load(&snapshot.snapshot.snapshot_id).unwrap();
    let paths: Vec<&String> = content.files.keys().collect();
    assert!(paths.iter().any(|path| path.as_str() == "sub/file.md"));
    for path in &paths {
        assert!(
            !path
                .split('/')
                .any(|part| part.eq_ignore_ascii_case(".git")),
            "{path}"
        );
    }
    manager.close_all();
}

#[test]
fn crafted_trees_give_history_damaged() {
    let project = common::Project::new();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let base = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let store = project.root.join(".panelscribe/history");
    let cases = [
        CraftEntry::blob(b"..", b"x"),
        CraftEntry::blob(b".git", b"x"),
        CraftEntry::blob(b"a\\b", b"x"),
        CraftEntry::blob(b".", b"x"),
        CraftEntry::blob(b"con.txt", b"x"),
        CraftEntry {
            name: b".git".to_vec(),
            mode: EntryKind::Tree,
            content: Vec::new(),
        },
        CraftEntry {
            name: b"link".to_vec(),
            mode: EntryKind::Link,
            content: b"../../outside".to_vec(),
        },
        CraftEntry {
            name: b"sub".to_vec(),
            mode: EntryKind::Commit,
            content: Vec::new(),
        },
    ];
    let before = common::tree(&project.root);
    for case in cases {
        let name = String::from_utf8_lossy(&case.name).into_owned();
        let windows_only = name == "con.txt";
        let crafted = common::craft_snapshot(&store, &base.snapshot.snapshot_id, &[case]);
        match session.restore_snapshot(&crafted) {
            Err(error) => assert_eq!(error.code, ErrorCode::HistoryDamaged, "{name}"),
            Ok(result) => {
                // A Windows device name is valid in a tree. Restores on Windows skip it with
                // `name_not_permitted`; other systems write it.
                assert!(windows_only, "{name}: {result:?}");
                assert_eq!(
                    result.not_restored.is_empty(),
                    !cfg!(windows),
                    "{name}: {result:?}"
                );
                fs::remove_file(project.root.join("con.txt")).ok();
                continue;
            }
        }
        assert_eq!(common::tree(&project.root), before, "{name}");
    }
    manager.close_all();
}

#[test]
fn a_link_to_an_outside_folder_goes_to_the_trash() {
    let project = common::Project::new();
    project.write("results/growth.md", b"growth\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let snapshot = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let outside = project.dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("keep.md"), "outside\n").unwrap();
    fs::remove_dir_all(project.root.join("results")).unwrap();
    common::make_folder_link(&outside, &project.root.join("results"));
    let outside_before = common::tree(&outside);
    let result = session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    assert!(
        result.moved_to_trash.contains(&"results".to_owned()),
        "{result:?}"
    );
    let metadata = fs::symlink_metadata(project.root.join("results")).unwrap();
    assert!(metadata.is_dir() && !metadata.file_type().is_symlink());
    assert_eq!(
        fs::read(project.root.join("results/growth.md")).unwrap(),
        b"growth\n"
    );
    assert_eq!(common::tree(&outside), outside_before);
    assert!(!outside.join("growth.md").exists());
    manager.close_all();
}

/// A writer thread writes a file in place. It stops in the middle of some versions for a short time,
/// as a loaded computer stops a thread. Sometimes it stops between two versions for a long time. Each
/// snapshot must store a complete version or skip the file with `read_failed` (Section 5.1, step 7).
#[test]
fn a_file_in_a_write_gives_a_complete_version_or_read_failed() {
    const SIZE: usize = 4 * 1024 * 1024;
    const BLOCK: usize = 64 * 1024;
    const ROUNDS: usize = 12;
    const SEED: u64 = 0x5eed_0f01_2026_1214;
    println!("writer seed: {SEED:#x}");
    let project = common::Project::new();
    project.write("data/moving.bin", &vec![0u8; SIZE]);
    // The full quiet period of the application. The stops of the writer are shorter.
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            quiet_period: QUIET_PERIOD,
            ..common::options()
        },
    );
    let session = common::open(&manager, &project.root);
    let stop = Arc::new(AtomicBool::new(false));
    let path = project.root.join("data/moving.bin");
    let writer = {
        let stop = stop.clone();
        let path = path.clone();
        std::thread::spawn(move || {
            use std::io::{Seek, SeekFrom, Write};
            let mut random = SplitMix64::new(SEED);
            let mut version = 0u8;
            while !stop.load(Ordering::SeqCst) {
                version = version.wrapping_add(1);
                let block = vec![version; BLOCK];
                let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
                file.seek(SeekFrom::Start(0)).unwrap();
                for _ in 0..SIZE / BLOCK {
                    file.write_all(&block).unwrap();
                    // A stop in the middle of a version. It is much shorter than the quiet period.
                    if random.range(0, 15) == 0 {
                        std::thread::sleep(Duration::from_millis(random.range(1, 20)));
                    }
                }
                drop(file);
                // A stop between two versions: usually short, sometimes longer than the quiet period.
                let pause = if random.range(0, 9) == 0 {
                    random.range(800, 1500)
                } else {
                    3
                };
                std::thread::sleep(Duration::from_millis(pause));
            }
        })
    };
    let store = HistoryStore::open_or_create(&project.root.join(".panelscribe/history")).unwrap();
    let mut complete = 0;
    let mut failed = 0;
    let mut second_reads = 0;
    for round in 0..ROUNDS {
        let started = Instant::now();
        let result = session
            .take_snapshot(SnapshotKind::Milestone, Some(&format!("Round {round}")))
            .unwrap();
        // A snapshot that takes two quiet periods found a change and read the file again.
        if started.elapsed() >= 2 * QUIET_PERIOD {
            second_reads += 1;
        }
        if result
            .skipped_files
            .iter()
            .any(|file| file.path == "data/moving.bin" && file.reason == SkipReason::ReadFailed)
        {
            failed += 1;
            continue;
        }
        let content = store.load(&result.snapshot.snapshot_id).unwrap();
        let blob = content.files["data/moving.bin"].blob;
        let bytes = store.read_blob(blob).unwrap();
        assert_eq!(bytes.len(), SIZE, "round {round}");
        let first = bytes[0];
        assert!(
            bytes.iter().all(|byte| *byte == first),
            "round {round}: a mix of versions"
        );
        complete += 1;
    }
    stop.store(true, Ordering::SeqCst);
    writer.join().unwrap();
    println!(
        "complete versions: {complete}, read_failed: {failed}, rounds with a second read: \
         {second_reads}"
    );
    assert_eq!(complete + failed, ROUNDS);
    assert!(complete > 0);
    session
        .write_file("notes/a.md", "end\n", WriteCondition::Any)
        .unwrap();
    manager.close_all();
}

/// A program writes a file in place. It stops in the middle of a version for 100 ms, a time shorter
/// than the quiet period, while the snapshot reads the file. The snapshot stores a complete version or
/// skips the file. Before the check after the quiet period, the snapshot stored a mix of two versions
/// in each run of this test.
#[test]
fn a_stop_in_a_write_shorter_than_the_quiet_period_gives_no_mix() {
    use std::io::Write;
    const SIZE: usize = 4 * 1024 * 1024;
    let project = common::Project::new();
    project.write("data/moving.bin", &vec![1u8; SIZE]);
    let root = project.canonical();
    let store = HistoryStore::open_or_create(&root.join(".panelscribe/history")).unwrap();
    let cache = BlobCache::default();
    let (stopped, wait) = std::sync::mpsc::channel();
    let path = root.join("data/moving.bin");
    let writer = std::thread::spawn(move || {
        let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
        file.write_all(&vec![2u8; SIZE / 2]).unwrap();
        stopped.send(()).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        file.write_all(&vec![2u8; SIZE / 2]).unwrap();
    });
    wait.recv().unwrap();
    let started = Instant::now();
    let result = store.write_snapshot(store_input(&root, &cache)).unwrap();
    let took = started.elapsed();
    writer.join().unwrap();
    assert!(took >= QUIET_PERIOD, "{took:?}");
    let content = store.load(&result.snapshot.snapshot_id).unwrap();
    match content.files.get("data/moving.bin") {
        None => {
            assert!(
                result
                    .skipped_files
                    .iter()
                    .any(|file| file.path == "data/moving.bin"
                        && file.reason == SkipReason::ReadFailed),
                "{result:?}"
            );
            println!("read_failed after {took:?}");
        }
        Some(file) => {
            let bytes = store.read_blob(file.blob).unwrap();
            let old = bytes.iter().filter(|byte| **byte == 1).count();
            let new = bytes.iter().filter(|byte| **byte == 2).count();
            println!("stored after {took:?}: {old} bytes of version 1, {new} bytes of version 2");
            assert_eq!(old + new, SIZE);
            assert!(old == 0 || new == 0, "a mix of versions");
        }
    }
}

/// A Git checkout or a copy changes many files at the same time. The snapshot waits for the quiet
/// period one time for all of them, not one time for each file.
#[test]
fn many_recent_files_cost_one_quiet_period() {
    const FILES: usize = 500;
    let project = common::Project::new();
    for index in 0..FILES {
        project.write(
            &format!("data/part-{}/file-{index}.txt", index % 10),
            format!("first {index}\n").as_bytes(),
        );
    }
    let root = project.canonical();
    let store = HistoryStore::open_or_create(&root.join(".panelscribe/history")).unwrap();
    let cache = BlobCache::default();
    // The same work without the wait: the reads, the blobs, the second reads and the flush.
    let started = Instant::now();
    let first = store
        .write_snapshot_with(store_input(&root, &cache), Duration::ZERO)
        .unwrap();
    let reads = started.elapsed();
    assert!(first.skipped_files.is_empty(), "{first:?}");
    for index in 0..FILES {
        project.write(
            &format!("data/part-{}/file-{index}.txt", index % 10),
            format!("second {index}\n").as_bytes(),
        );
    }
    let started = Instant::now();
    let second = store.write_snapshot(store_input(&root, &cache)).unwrap();
    let took = started.elapsed();
    println!("{FILES} files: {reads:?} without the wait, {took:?} with the wait");
    assert!(second.skipped_files.is_empty(), "{second:?}");
    assert_eq!(second.snapshot.file_count, first.snapshot.file_count);
    assert!(took >= QUIET_PERIOD, "{took:?}");
    assert!(
        took < QUIET_PERIOD + reads * 2 + Duration::from_secs(5),
        "{took:?}, the reads took {reads:?}"
    );
}

/// The application saves the file that the user edits while a snapshot waits for the quiet period.
/// The save writes a temporary file and renames it. The snapshot stores the new file, not
/// `read_failed`, and the newest snapshot after the close keeps the last edit.
#[test]
fn a_save_during_a_snapshot_stays_in_the_history() {
    let project = common::Project::new();
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            quiet_period: Duration::from_secs(1),
            ..common::options()
        },
    );
    let session = common::open(&manager, &project.root);
    session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    session
        .write_file("notes/a.md", "second\n", WriteCondition::Any)
        .unwrap();
    let snapshot = {
        let session = session.clone();
        std::thread::spawn(move || session.take_snapshot(SnapshotKind::Auto, None).unwrap())
    };
    std::thread::sleep(Duration::from_millis(300));
    session
        .write_file("notes/a.md", "third, the last edit\n", WriteCondition::Any)
        .unwrap();
    let result = snapshot.join().unwrap();
    assert!(result.skipped_files.is_empty(), "{result:?}");
    manager.close_all();
    let store = HistoryStore::open_or_create(&project.root.join(".panelscribe/history")).unwrap();
    let newest = &store.list().unwrap()[0];
    let content = store.load(&newest.info.snapshot_id).unwrap();
    assert_eq!(
        store.read_blob(content.files["notes/a.md"].blob).unwrap(),
        b"third, the last edit\n"
    );
}

/// The input of a snapshot directly in the store, with a blob cache as in a session.
fn store_input<'a>(root: &'a Path, cache: &'a BlobCache) -> SnapshotInput<'a> {
    SnapshotInput {
        root,
        kind: SnapshotKind::Milestone,
        name: Some("Store"),
        project_id: "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
        now: Timestamp::from_system_time(SystemTime::now()),
        hash_only_above: HASH_ONLY_ABOVE,
        warn_above: WARN_ABOVE,
        dedupe: false,
        links: LinkPolicy {
            root: root.to_path_buf(),
            ..LinkPolicy::default()
        },
        cache: Some(cache),
        replace: None,
    }
}

/// Step 8 never overwrites a file that the `before-restore` snapshot did not store. Here the file grew
/// above the limit for files with only a hash (in the application: 2 GiB). The restore moves it to the
/// trash first. Thus the restore keeps its content.
#[test]
fn a_restore_moves_a_file_with_only_a_hash_to_the_trash_before_the_write() {
    let project = common::Project::new();
    project.write("data/raw.bin", &[1u8; 500]);
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            hash_only_above: 1000,
            ..common::options()
        },
    );
    let session = common::open(&manager, &project.root);
    let old = session
        .take_snapshot(SnapshotKind::Milestone, Some("Old"))
        .unwrap();
    project.write("data/raw.bin", &[2u8; 2000]);
    let result = session.restore_snapshot(&old.snapshot.snapshot_id).unwrap();
    assert_eq!(
        fs::read(project.root.join("data/raw.bin")).unwrap(),
        [1u8; 500]
    );
    assert_eq!(result.moved_to_trash, ["data/raw.bin"]);
    assert_eq!(result.written_file_count, 1);
    let entries = session.list_trash().unwrap();
    let entry = entries
        .iter()
        .find(|entry| entry.original_path == "data/raw.bin")
        .expect("a trash entry for data/raw.bin");
    assert_eq!(entry.size, 2000);
    // The user gets the newer content back from the trash.
    fs::remove_file(project.root.join("data/raw.bin")).unwrap();
    session.restore_from_trash(&entry.entry_id).unwrap();
    assert_eq!(
        fs::read(project.root.join("data/raw.bin")).unwrap(),
        [2u8; 2000]
    );
    manager.close_all();
}

/// A file with only a hash in the `before-restore` snapshot, but with the content of the restored
/// snapshot, stays where it is. The restore does not move it to the trash and does not write it.
#[test]
fn a_restore_keeps_an_equal_file_with_only_a_hash() {
    let project = common::Project::new();
    project.write("data/same.bin", &[3u8; 900]);
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            hash_only_above: 1000,
            ..common::options()
        },
    );
    let session = common::open(&manager, &project.root);
    let old = session
        .take_snapshot(SnapshotKind::Milestone, Some("Old"))
        .unwrap();
    // The limit is 1000 bytes: the snapshot stored the file. Now the limit is lower in a new session, so
    // that the `before-restore` snapshot keeps only the hash of the same content.
    manager.close_all();
    let manager = common::manager_with(
        &project.app,
        Arc::new(SystemClock),
        SessionOptions {
            hash_only_above: 100,
            ..common::options()
        },
    );
    let session2 = common::open(&manager, &project.root);
    drop(session);
    project.write("notes/a.md", b"changed\n");
    let result = session2
        .restore_snapshot(&old.snapshot.snapshot_id)
        .unwrap();
    assert!(result.moved_to_trash.is_empty(), "{result:?}");
    assert_eq!(result.written_file_count, 1);
    assert_eq!(
        fs::read(project.root.join("data/same.bin")).unwrap(),
        [3u8; 900]
    );
    manager.close_all();
}

/// A file that the `before-restore` snapshot skipped, because it cannot read the file, also goes to
/// the trash before step 8 replaces it.
#[cfg(unix)]
#[test]
fn a_restore_moves_an_unread_file_to_the_trash() {
    use std::os::unix::fs::PermissionsExt;
    let project = common::Project::new();
    project.write("data/locked.txt", b"old\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let old = session
        .take_snapshot(SnapshotKind::Milestone, Some("Old"))
        .unwrap();
    let locked = project.root.join("data/locked.txt");
    fs::write(&locked, b"new text that no snapshot has\n").unwrap();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read(&locked).is_ok() {
        // The process runs as root and can read the file. CI on Linux and macOS runs as a normal user.
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o644)).unwrap();
        println!("NOTE: the process can read a file with the mode 000; this case runs only in CI");
        manager.close_all();
        return;
    }
    let result = session.restore_snapshot(&old.snapshot.snapshot_id).unwrap();
    assert_eq!(result.moved_to_trash, ["data/locked.txt"]);
    assert_eq!(fs::read(&locked).unwrap(), b"old\n");
    let entry = session.list_trash().unwrap().remove(0);
    let content = project
        .root
        .join(".panelscribe/trash")
        .join(&entry.entry_id)
        .join("content/locked.txt");
    fs::set_permissions(&content, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(
        fs::read(&content).unwrap(),
        b"new text that no snapshot has\n"
    );
    manager.close_all();
}

/// A symbolic link where the snapshot has a file goes to the trash. Step 8 does not replace it without
/// a copy.
#[cfg(unix)]
#[test]
fn a_restore_moves_a_link_at_a_file_path_to_the_trash() {
    let project = common::Project::new();
    project.write("notes/b.md", b"b\n");
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let old = session.take_snapshot(SnapshotKind::Auto, None).unwrap();
    let outside = project.dir.path().join("outside.md");
    fs::write(&outside, b"outside\n").unwrap();
    fs::remove_file(project.root.join("notes/b.md")).unwrap();
    std::os::unix::fs::symlink(&outside, project.root.join("notes/b.md")).unwrap();
    let result = session.restore_snapshot(&old.snapshot.snapshot_id).unwrap();
    assert_eq!(result.moved_to_trash, ["notes/b.md"]);
    let metadata = fs::symlink_metadata(project.root.join("notes/b.md")).unwrap();
    assert!(metadata.is_file());
    assert_eq!(fs::read(project.root.join("notes/b.md")).unwrap(), b"b\n");
    assert_eq!(fs::read(&outside).unwrap(), b"outside\n");
    manager.close_all();
}
