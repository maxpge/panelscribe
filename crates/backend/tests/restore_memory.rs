//! The memory of a restore of a large file (`docs/M1-DESIGN.md`, Section 5.3, step 8). A blob larger
//! than 64 MiB goes through a stream. Thus a file near the limit of 2 GiB does not need 2 GiB of memory.
//!
//! The test reads the peak of the resident memory (`VmHWM`) from `/proc/self/status`. Only Linux has
//! this file. The test is the only test in this program, so that no other test changes the peak. The
//! code of the stream is the same on macOS and Windows. CI runs the other restore tests there.

#[cfg(target_os = "linux")]
mod common;

#[cfg(target_os = "linux")]
#[test]
fn the_restore_of_a_large_file_does_not_read_the_file_into_memory() {
    use std::fs;
    use std::io::Write;

    use panelscribe_backend::test_support::SplitMix64;
    use panelscribe_backend::types::SnapshotKind;

    fn peak_mib() -> u64 {
        let status = fs::read_to_string("/proc/self/status").unwrap();
        let line = status
            .lines()
            .find(|line| line.starts_with("VmHWM:"))
            .unwrap();
        line.split_whitespace()
            .nth(1)
            .unwrap()
            .parse::<u64>()
            .unwrap()
            / 1024
    }

    const SIZE_MIB: u64 = 160;
    let project = common::Project::new();
    let path = project.root.join("data/raw.bin");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut random = SplitMix64::new(0x05ee_d160);
    let mut hasher = panelscribe_backend::hash::StreamHasher::default();
    {
        let mut file = fs::File::create(&path).unwrap();
        let mut block = vec![0u8; 1024 * 1024];
        for _ in 0..SIZE_MIB {
            for chunk in block.chunks_mut(8) {
                chunk.copy_from_slice(&random.next_u64().to_le_bytes());
            }
            hasher.update(&block);
            file.write_all(&block).unwrap();
        }
    }
    let (expected, _) = hasher.finish();
    let manager = common::manager(&project.app);
    let session = common::open(&manager, &project.root);
    let snapshot = session
        .take_snapshot(SnapshotKind::Milestone, Some("Large"))
        .unwrap();
    assert!(snapshot.skipped_files.is_empty());
    fs::write(&path, b"small now").unwrap();
    let before = peak_mib();
    session
        .restore_snapshot(&snapshot.snapshot.snapshot_id)
        .unwrap();
    let after = peak_mib();
    println!("peak of the resident memory: {before} MiB before the restore, {after} MiB after");
    let (restored, size) = panelscribe_backend::hash::hash_file(&path)
        .unwrap()
        .unwrap();
    assert_eq!(size, SIZE_MIB * 1024 * 1024);
    assert_eq!(restored, expected);
    // A read into memory needs the compressed object and the file: more than 2 x 160 MiB.
    assert!(
        after.saturating_sub(before) < 48,
        "the restore used {} MiB more memory",
        after - before
    );
    manager.close_all();
}
