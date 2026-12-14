//! The write-ahead recovery log (`docs/FORMAT.md`, Section 13.4, and `docs/M1-DESIGN.md`, Section 7.2).
//!
//! The log is a sequence of frames. Each frame has a CRC-32, so a reader finds the end of the
//! complete frames after a crash. The backend flushes each frame to the disk (`sync_data`).

use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic::atomic_write;
use crate::clock::Timestamp;
use crate::hash::{ContentHash, to_hex};
use crate::paths::is_missing;

/// The magic bytes at the start of each frame.
pub const FRAME_MAGIC: [u8; 4] = *b"PSRL";
/// The frame version.
pub const FRAME_VERSION: u8 = 1;
/// The size of the frame header.
const FRAME_HEADER: usize = 20;
/// The maximum length of the metadata.
pub const MAX_META_BYTES: usize = 65_536;
/// The maximum length of the data: 64 MiB.
pub const MAX_DATA_BYTES: usize = 64 * 1024 * 1024;
/// A log larger than this size gets a compaction after the next append.
pub const COMPACT_ABOVE_BYTES: u64 = 16 * 1024 * 1024;
/// The format version of the header record.
pub const LOG_FORMAT_VERSION: u32 = 1;

/// One complete frame.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame {
    /// The metadata (UTF-8 JSON).
    pub meta: Vec<u8>,
    /// The data (UTF-8 text).
    pub data: Vec<u8>,
}

/// Encode one frame.
pub fn encode_frame(meta: &[u8], data: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(FRAME_HEADER + meta.len() + data.len());
    bytes.extend_from_slice(&FRAME_MAGIC);
    bytes.push(FRAME_VERSION);
    bytes.extend_from_slice(&[0, 0, 0]);
    bytes.extend_from_slice(&u32::try_from(meta.len()).unwrap_or(u32::MAX).to_le_bytes());
    bytes.extend_from_slice(&u32::try_from(data.len()).unwrap_or(u32::MAX).to_le_bytes());
    let mut crc = crc32fast::Hasher::new();
    crc.update(&bytes[4..16]);
    crc.update(meta);
    crc.update(data);
    bytes.extend_from_slice(&crc.finalize().to_le_bytes());
    bytes.extend_from_slice(meta);
    bytes.extend_from_slice(data);
    bytes
}

/// Gives the complete frames and the length of the valid start of `bytes`.
///
/// The reader stops at the first frame that is not complete, has a bad header or has a bad CRC.
pub fn decode_frames(bytes: &[u8]) -> (Vec<Frame>, usize) {
    let mut frames = Vec::new();
    let mut offset = 0;
    while let Some((frame, length)) = decode_one(&bytes[offset..]) {
        frames.push(frame);
        offset += length;
    }
    (frames, offset)
}

fn decode_one(bytes: &[u8]) -> Option<(Frame, usize)> {
    let header = bytes.get(..FRAME_HEADER)?;
    if header[..4] != FRAME_MAGIC || header[4] != FRAME_VERSION || header[5..8] != [0, 0, 0] {
        return None;
    }
    let meta_length = u32::from_le_bytes(header[8..12].try_into().ok()?) as usize;
    let data_length = u32::from_le_bytes(header[12..16].try_into().ok()?) as usize;
    let crc = u32::from_le_bytes(header[16..20].try_into().ok()?);
    if !(1..=MAX_META_BYTES).contains(&meta_length) || data_length > MAX_DATA_BYTES {
        return None;
    }
    let end = FRAME_HEADER + meta_length + data_length;
    let body = bytes.get(FRAME_HEADER..end)?;
    let mut hasher = crc32fast::Hasher::new();
    hasher.update(&header[4..16]);
    hasher.update(body);
    if hasher.finalize() != crc {
        return None;
    }
    Some((
        Frame {
            meta: body[..meta_length].to_vec(),
            data: body[meta_length..].to_vec(),
        },
        end,
    ))
}

/// The metadata of one record.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Record {
    #[serde(rename_all = "camelCase")]
    Header {
        format_version: u32,
        project_id: String,
        created_at: String,
    },
    #[serde(rename_all = "camelCase")]
    Edit {
        id: String,
        root: String,
        path: String,
        time: String,
        base_hash: Option<ContentHash>,
        text_hash: ContentHash,
    },
    #[serde(rename_all = "camelCase")]
    Saved {
        root: String,
        path: String,
        time: String,
        hash: ContentHash,
    },
    #[serde(rename_all = "camelCase")]
    Discarded {
        root: String,
        path: String,
        time: String,
    },
}

/// An edit that the application did not save before it stopped.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingEdit {
    /// The edit ID: 16 lowercase hexadecimal digits.
    pub id: String,
    /// The relative path.
    pub path: String,
    /// ISO 8601 UTC time of the record.
    pub time: String,
    /// The hash of the file when the edit started.
    pub base_hash: Option<ContentHash>,
    /// The hash of the text.
    pub text_hash: ContentHash,
    /// The text.
    pub text: String,
    /// The hash of the file on the disk at open.
    pub disk_hash: Option<ContentHash>,
}

/// An edit record and its text, while the reader examines the log.
struct EditRecord {
    record: Record,
    text: Vec<u8>,
}

/// The open recovery log of one project root.
#[derive(Debug)]
pub struct RecoveryLog {
    path: PathBuf,
    file: Option<File>,
    project_id: String,
    root: String,
    /// The pending edits of this root: path to edit ID.
    pending: BTreeMap<String, String>,
    /// True if the log has pending edits of a different existing root.
    foreign: bool,
    /// True if a failed append left a part of a frame that the backend could not remove. The next
    /// append first writes the log again with only the complete frames.
    needs_repair: bool,
    /// Tests only: the next append writes this number of bytes and then fails. The bool is true if
    /// the removal of the partial frame also fails.
    #[cfg(test)]
    fail_next_append: Option<(usize, bool)>,
}

impl RecoveryLog {
    /// Read the log, find the pending edits of `root`, and write a compact log.
    ///
    /// `disk_hash` gives the hash of a file of this root (relative path), or `None` if it does not exist.
    /// `root_exists` answers for the root of a record. A record of a root that does not exist belongs
    /// to this root: possibly the user moved the project folder.
    pub fn open(
        path: &Path,
        project_id: &str,
        root: &str,
        disk_hash: &dyn Fn(&str) -> Option<ContentHash>,
        root_exists: &dyn Fn(&str) -> bool,
        now: Timestamp,
    ) -> io::Result<(RecoveryLog, Vec<PendingEdit>)> {
        let bytes = read_log(path)?;
        let unresolved = unresolved_edits(&bytes);

        let mut own: BTreeMap<String, (PendingEdit, EditRecord)> = BTreeMap::new();
        let mut foreign: Vec<EditRecord> = Vec::new();
        for edit in unresolved {
            let Record::Edit {
                id,
                root: edit_root,
                path: edit_path,
                time,
                base_hash,
                text_hash,
            } = &edit.record
            else {
                continue;
            };
            if edit_root != root && root_exists(edit_root) {
                foreign.push(edit);
                continue;
            }
            let disk = disk_hash(edit_path);
            if disk.as_ref() == Some(text_hash) {
                continue;
            }
            let Ok(text) = String::from_utf8(edit.text.clone()) else {
                continue;
            };
            let pending = PendingEdit {
                id: id.clone(),
                path: edit_path.clone(),
                time: time.clone(),
                base_hash: base_hash.clone(),
                text_hash: text_hash.clone(),
                text,
                disk_hash: disk,
            };
            // The record now belongs to this root.
            let record = Record::Edit {
                id: id.clone(),
                root: root.to_owned(),
                path: edit_path.clone(),
                time: time.clone(),
                base_hash: base_hash.clone(),
                text_hash: text_hash.clone(),
            };
            let replace = own
                .get(edit_path)
                .is_none_or(|(previous, _)| previous.time <= pending.time);
            if replace {
                own.insert(
                    edit_path.clone(),
                    (
                        pending,
                        EditRecord {
                            record,
                            text: edit.text,
                        },
                    ),
                );
            }
        }

        let mut log = RecoveryLog {
            path: path.to_path_buf(),
            file: None,
            project_id: project_id.to_owned(),
            root: root.to_owned(),
            pending: own
                .iter()
                .map(|(path, (edit, _))| (path.clone(), edit.id.clone()))
                .collect(),
            foreign: !foreign.is_empty(),
            needs_repair: false,
            #[cfg(test)]
            fail_next_append: None,
        };
        let records: Vec<&EditRecord> = own
            .values()
            .map(|(_, record)| record)
            .chain(foreign.iter())
            .collect();
        log.write_compact(&records, now)?;
        let edits = own.into_values().map(|(edit, _)| edit).collect();
        Ok((log, edits))
    }

    /// The path of the log file.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The pending edits of this root: path to edit ID.
    pub fn pending(&self) -> &BTreeMap<String, String> {
        &self.pending
    }

    /// Append an edit record with the full text. Return the new edit ID.
    pub fn append_edit(
        &mut self,
        path: &str,
        text: &str,
        base: Option<&ContentHash>,
        now: Timestamp,
    ) -> io::Result<String> {
        let id = new_edit_id();
        let record = Record::Edit {
            id: id.clone(),
            root: self.root.clone(),
            path: path.to_owned(),
            time: now.to_iso(),
            base_hash: base.cloned(),
            text_hash: ContentHash::of_bytes(text.as_bytes()),
        };
        self.append(&record, text.as_bytes())?;
        self.pending.insert(path.to_owned(), id.clone());
        self.compact_if_large(now)?;
        Ok(id)
    }

    /// Append a `saved` record. The edits of the path are not pending after it.
    pub fn append_saved(
        &mut self,
        path: &str,
        hash: &ContentHash,
        now: Timestamp,
    ) -> io::Result<()> {
        let record = Record::Saved {
            root: self.root.clone(),
            path: path.to_owned(),
            time: now.to_iso(),
            hash: hash.clone(),
        };
        self.append(&record, b"")?;
        self.after_resolve(path, now)
    }

    /// Append a `discarded` record. The edits of the path are not pending after it.
    pub fn append_discarded(&mut self, path: &str, now: Timestamp) -> io::Result<()> {
        let record = Record::Discarded {
            root: self.root.clone(),
            path: path.to_owned(),
            time: now.to_iso(),
        };
        self.append(&record, b"")?;
        self.after_resolve(path, now)
    }

    fn after_resolve(&mut self, path: &str, now: Timestamp) -> io::Result<()> {
        let had_pending = self.pending.remove(path).is_some();
        if self.pending.is_empty() && (had_pending || self.file_length()? > 4096) {
            // No edit of this root is pending. Write a log with only the header (and the
            // pending edits of a different root).
            self.compact(now)
        } else {
            self.compact_if_large(now)
        }
    }

    fn append(&mut self, record: &Record, data: &[u8]) -> io::Result<()> {
        let meta = serde_json::to_vec(record).map_err(io::Error::other)?;
        if meta.len() > MAX_META_BYTES || data.len() > MAX_DATA_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the record is too large for the recovery log",
            ));
        }
        let frame = encode_frame(&meta, data);
        if self.needs_repair {
            self.repair()?;
        }
        #[cfg(test)]
        let failure = self.fail_next_append.take();
        #[cfg(not(test))]
        let failure: Option<(usize, bool)> = None;
        let file = self.append_handle()?;
        let before = file.metadata()?.len();
        // One write for each frame. A stop of the process during the write leaves an incomplete frame
        // at the end. The reader ignores it, and the next open writes a new log.
        let result = match failure {
            None => file.write_all(&frame).and_then(|()| file.sync_data()),
            Some((count, _)) => file
                .write_all(&frame[..count.min(frame.len())])
                .and_then(|()| Err(io::Error::new(io::ErrorKind::StorageFull, "test failure"))),
        };
        if let Err(error) = result {
            // A write that failed part of the way (a full disk, an input or output error) leaves an
            // incomplete frame. The reader stops at it. Thus remove it now, else the reader would not
            // see the frames of the next appends. If the removal fails, the next append repairs the
            // log first.
            self.file = None;
            let cut_fails = failure.is_some_and(|(_, cut_fails)| cut_fails);
            let cut = if cut_fails {
                Err(io::Error::other("test failure"))
            } else {
                OpenOptions::new()
                    .write(true)
                    .open(&self.path)
                    .and_then(|file| {
                        file.set_len(before)?;
                        file.sync_data()
                    })
            };
            if cut.is_err() {
                self.needs_repair = true;
            }
            return Err(error);
        }
        Ok(())
    }

    /// Write the log again with only its complete frames. These are the frames before the first frame
    /// that is not complete.
    fn repair(&mut self) -> io::Result<()> {
        self.file = None;
        let bytes = read_log(&self.path)?;
        let (_, valid) = decode_frames(&bytes);
        if valid < bytes.len() {
            atomic_write(&self.path, &bytes[..valid])?;
        }
        self.needs_repair = false;
        Ok(())
    }

    fn append_handle(&mut self) -> io::Result<&mut File> {
        if self.file.is_none() {
            let file = OpenOptions::new().append(true).open(&self.path)?;
            self.file = Some(file);
        }
        self.file
            .as_mut()
            .ok_or_else(|| io::Error::other("the recovery log has no handle"))
    }

    fn file_length(&mut self) -> io::Result<u64> {
        Ok(self.append_handle()?.metadata()?.len())
    }

    fn compact_if_large(&mut self, now: Timestamp) -> io::Result<()> {
        if self.file_length()? > COMPACT_ABOVE_BYTES {
            self.compact(now)?;
        }
        Ok(())
    }

    /// Write a new log with the header and the pending edits only.
    fn compact(&mut self, now: Timestamp) -> io::Result<()> {
        if self.pending.is_empty() && !self.foreign {
            return self.write_compact(&[], now);
        }
        // Close the handle first. On Unix, an old handle would write to the removed file.
        self.file = None;
        let bytes = read_log(&self.path)?;
        let unresolved = unresolved_edits(&bytes);
        let records: Vec<&EditRecord> = unresolved.iter().collect();
        self.write_compact(&records, now)
    }

    fn write_compact(&mut self, edits: &[&EditRecord], now: Timestamp) -> io::Result<()> {
        // Close the append handle before the rename. Open the new file after it.
        self.file = None;
        let header = Record::Header {
            format_version: LOG_FORMAT_VERSION,
            project_id: self.project_id.clone(),
            created_at: now.to_iso(),
        };
        let mut bytes = encode_frame(&serde_json::to_vec(&header).map_err(io::Error::other)?, b"");
        for edit in edits {
            let meta = serde_json::to_vec(&edit.record).map_err(io::Error::other)?;
            bytes.extend_from_slice(&encode_frame(&meta, &edit.text));
        }
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        atomic_write(&self.path, &bytes)?;
        self.append_handle()?;
        Ok(())
    }
}

/// Read the full log. A missing file gives no bytes.
fn read_log(path: &Path) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    match File::open(path) {
        Ok(mut file) => {
            file.read_to_end(&mut bytes)?;
        }
        Err(error) if is_missing(&error) => {}
        Err(error) => return Err(error),
    }
    Ok(bytes)
}

/// The edit records with no later `saved` or `discarded` record for the same root and path,
/// in the order of the log. Only the newest edit of each root and path stays.
fn unresolved_edits(bytes: &[u8]) -> Vec<EditRecord> {
    let (frames, _) = decode_frames(bytes);
    let mut latest: BTreeMap<(String, String), (usize, EditRecord)> = BTreeMap::new();
    for (position, frame) in frames.into_iter().enumerate() {
        let Ok(record) = serde_json::from_slice::<Record>(&frame.meta) else {
            continue;
        };
        match &record {
            Record::Edit { root, path, .. } => {
                let key = (root.clone(), path.clone());
                latest.insert(
                    key,
                    (
                        position,
                        EditRecord {
                            record,
                            text: frame.data,
                        },
                    ),
                );
            }
            Record::Saved { root, path, .. } | Record::Discarded { root, path, .. } => {
                latest.remove(&(root.clone(), path.clone()));
            }
            Record::Header { .. } => {}
        }
    }
    let mut edits: Vec<(usize, EditRecord)> = latest.into_values().collect();
    edits.sort_by_key(|(position, _)| *position);
    edits.into_iter().map(|(_, edit)| edit).collect()
}

/// A new edit ID: 16 random lowercase hexadecimal digits.
pub fn new_edit_id() -> String {
    to_hex(&uuid::Uuid::new_v4().as_bytes()[..8])
}

/// True for an edit ID: 16 lowercase hexadecimal digits.
pub fn is_edit_id(text: &str) -> bool {
    text.len() == 16
        && text
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    const ID: &str = "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b";
    const ROOT: &str = "/home/ada/paper";
    const NOW: Timestamp = Timestamp::from_millis(1_797_240_600_000);

    fn no_disk(_: &str) -> Option<ContentHash> {
        None
    }

    fn all_exist(_: &str) -> bool {
        true
    }

    fn open(path: &Path) -> (RecoveryLog, Vec<PendingEdit>) {
        RecoveryLog::open(path, ID, ROOT, &no_disk, &all_exist, NOW).unwrap()
    }

    fn frames_of(path: &Path) -> Vec<serde_json::Value> {
        let bytes = std::fs::read(path).unwrap();
        let (frames, valid) = decode_frames(&bytes);
        assert_eq!(valid, bytes.len());
        frames
            .iter()
            .map(|frame| serde_json::from_slice(&frame.meta).unwrap())
            .collect()
    }

    #[test]
    fn frame_layout_agrees_with_the_format() {
        let frame = encode_frame(b"{}", b"abc");
        assert_eq!(&frame[..4], b"PSRL");
        assert_eq!(frame[4], 1);
        assert_eq!(&frame[5..8], &[0, 0, 0]);
        assert_eq!(u32::from_le_bytes(frame[8..12].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(frame[12..16].try_into().unwrap()), 3);
        let mut crc = crc32fast::Hasher::new();
        crc.update(&frame[4..16]);
        crc.update(b"{}abc");
        assert_eq!(
            u32::from_le_bytes(frame[16..20].try_into().unwrap()),
            crc.finalize()
        );
        assert_eq!(&frame[20..], b"{}abc");
    }

    /// R2: cut the log at each byte of the last frame. The reader gives all earlier frames.
    #[test]
    fn cut_log_gives_all_complete_frames() {
        let mut bytes = encode_frame(b"{\"a\":1}", b"");
        bytes.extend(encode_frame(b"{\"b\":2}", b"text one"));
        let complete = bytes.len();
        bytes.extend(encode_frame(b"{\"c\":3}", "text two \u{e9}".as_bytes()));
        for cut in complete..bytes.len() {
            let (frames, valid) = decode_frames(&bytes[..cut]);
            assert_eq!(frames.len(), 2, "cut at {cut}");
            assert_eq!(valid, complete, "cut at {cut}");
        }
        assert_eq!(decode_frames(&bytes).0.len(), 3);
    }

    /// A write that fails part of the way (a full disk) leaves no partial frame. The frames of later
    /// appends stay visible to the reader.
    #[test]
    fn a_failed_append_leaves_no_partial_frame() {
        for cut_fails in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("recovery.log");
            let (mut log, _) = open(&path);
            log.append_edit("a.md", "old text of a", None, NOW).unwrap();
            let length = std::fs::metadata(&path).unwrap().len();
            log.fail_next_append = Some((30, cut_fails));
            assert!(log.append_edit("b.md", "lost text", None, NOW).is_err());
            if !cut_fails {
                assert_eq!(std::fs::metadata(&path).unwrap().len(), length);
            }
            log.append_edit("a.md", "new text of a", None, NOW).unwrap();
            log.append_edit("c.md", "text of c", None, NOW).unwrap();
            assert_eq!(frames_of(&path).len(), 4, "cut fails: {cut_fails}");
            drop(log);
            let (_, edits) = open(&path);
            let found: Vec<(String, String)> = edits
                .iter()
                .map(|edit| (edit.path.clone(), edit.text.clone()))
                .collect();
            assert_eq!(
                found,
                [
                    ("a.md".to_owned(), "new text of a".to_owned()),
                    ("c.md".to_owned(), "text of c".to_owned())
                ],
                "cut fails: {cut_fails}"
            );
        }
    }

    #[test]
    fn bad_crc_stops_the_reader() {
        let mut bytes = encode_frame(b"{\"a\":1}", b"");
        let second = bytes.len();
        bytes.extend(encode_frame(b"{\"b\":2}", b"data"));
        bytes.extend(encode_frame(b"{\"c\":3}", b""));
        let last = bytes.len() - 1;
        // Change one byte of the data of the second frame.
        bytes[second + 20 + 7] ^= 0x01;
        let (frames, valid) = decode_frames(&bytes);
        assert_eq!(frames.len(), 1);
        assert_eq!(valid, second);
        assert!(last > valid);
    }

    #[test]
    fn bad_header_values_stop_the_reader() {
        let good = encode_frame(b"{}", b"");
        for (index, value) in [(0, b'X'), (4, 2), (5, 1), (8, 0)] {
            let mut bytes = good.clone();
            bytes[index] = value;
            if index == 8 {
                bytes[8..12].copy_from_slice(&0u32.to_le_bytes());
            }
            assert_eq!(decode_frames(&bytes), (Vec::new(), 0), "byte {index}");
        }
    }

    /// R3: saved, discarded, hash equal to the disk, a different root, a root that does not exist.
    #[test]
    fn pending_edits_follow_the_rules() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let other = "/home/ada/copy";
        let moved = "/old/place";
        let record = |kind: &str, root: &str, file: &str, text: &str| {
            let meta = match kind {
                "edit" => serde_json::json!({
                    "type": "edit", "id": new_edit_id(), "root": root, "path": file,
                    "time": "2026-12-14T09:00:00.000Z", "baseHash": null,
                    "textHash": ContentHash::of_bytes(text.as_bytes()),
                }),
                "saved" => serde_json::json!({
                    "type": "saved", "root": root, "path": file,
                    "time": "2026-12-14T09:00:01.000Z", "hash": ContentHash::of_bytes(b"x"),
                }),
                _ => serde_json::json!({
                    "type": "discarded", "root": root, "path": file,
                    "time": "2026-12-14T09:00:01.000Z",
                }),
            };
            encode_frame(&serde_json::to_vec(&meta).unwrap(), text.as_bytes())
        };
        let mut bytes = Vec::new();
        bytes.extend(record("edit", ROOT, "saved.md", "a"));
        bytes.extend(record("saved", ROOT, "saved.md", ""));
        bytes.extend(record("edit", ROOT, "discarded.md", "b"));
        bytes.extend(record("discarded", ROOT, "discarded.md", ""));
        bytes.extend(record("edit", ROOT, "same.md", "on disk"));
        bytes.extend(record("edit", ROOT, "pending.md", "old"));
        bytes.extend(record("edit", ROOT, "pending.md", "new"));
        bytes.extend(record("edit", other, "other.md", "c"));
        bytes.extend(record("edit", moved, "moved.md", "d"));
        bytes.extend(record("saved", other, "pending.md", ""));
        // Garbage after the frames: an incomplete frame.
        bytes.extend(&record("edit", ROOT, "cut.md", "e")[..30]);
        std::fs::write(&path, &bytes).unwrap();

        let disk: HashMap<&str, ContentHash> =
            [("same.md", ContentHash::of_bytes(b"on disk"))].into();
        let disk_hash = |file: &str| disk.get(file).cloned();
        let exists = |root: &str| root != moved;
        let (log, edits) = RecoveryLog::open(&path, ID, ROOT, &disk_hash, &exists, NOW).unwrap();
        let mut found: Vec<(String, String)> = edits
            .iter()
            .map(|edit| (edit.path.clone(), edit.text.clone()))
            .collect();
        found.sort();
        assert_eq!(
            found,
            [
                ("moved.md".to_owned(), "d".to_owned()),
                ("pending.md".to_owned(), "new".to_owned())
            ]
        );
        assert_eq!(log.pending().len(), 2);

        // The compact log keeps only the pending edits: the header, two own edits, one edit of the other root.
        let metas = frames_of(&path);
        assert_eq!(metas.len(), 4);
        assert_eq!(metas[0]["type"], "header");
        assert_eq!(metas[0]["projectId"], ID);
        let roots: Vec<&str> = metas[1..]
            .iter()
            .map(|meta| meta["root"].as_str().unwrap())
            .collect();
        assert_eq!(roots.iter().filter(|root| **root == ROOT).count(), 2);
        assert_eq!(roots.iter().filter(|root| **root == other).count(), 1);
    }

    #[test]
    fn missing_log_gives_a_log_with_only_the_header() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("projects/x/recovery.log");
        let (_log, edits) = open(&path);
        assert!(edits.is_empty());
        let metas = frames_of(&path);
        assert_eq!(metas.len(), 1);
        assert_eq!(metas[0]["formatVersion"], 1);
        assert_eq!(metas[0]["createdAt"], "2026-12-14T09:30:00.000Z");
    }

    #[test]
    fn edit_then_save_leaves_a_log_with_only_the_header() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let (mut log, _) = open(&path);
        let id = log.append_edit("a.md", "text", None, NOW).unwrap();
        assert!(is_edit_id(&id));
        assert_eq!(frames_of(&path).len(), 2);
        log.append_saved("a.md", &ContentHash::of_bytes(b"text"), NOW)
            .unwrap();
        assert_eq!(frames_of(&path).len(), 1);
        assert!(log.pending().is_empty());
    }

    #[test]
    fn edit_that_the_application_did_not_save_is_pending_at_the_next_open() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let (mut log, _) = open(&path);
        let base = ContentHash::of_bytes(b"old");
        let id = log
            .append_edit("a.md", "new text", Some(&base), NOW)
            .unwrap();
        log.append_edit("b.md", "b text", None, NOW).unwrap();
        log.append_discarded("b.md", NOW).unwrap();
        drop(log);
        let (_, edits) = open(&path);
        assert_eq!(edits.len(), 1);
        assert_eq!(edits[0].id, id);
        assert_eq!(edits[0].text, "new text");
        assert_eq!(edits[0].base_hash, Some(base));
    }

    /// The append handle writes to the new file after a compaction.
    #[test]
    fn append_after_compaction_goes_to_the_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let (mut log, _) = open(&path);
        log.append_edit("a.md", "one", None, NOW).unwrap();
        log.append_edit("b.md", "two", None, NOW).unwrap();
        // The save of a.md does not empty the map. A forced compaction re-reads the log.
        log.append_saved("a.md", &ContentHash::of_bytes(b"one"), NOW)
            .unwrap();
        log.compact(NOW).unwrap();
        assert_eq!(frames_of(&path).len(), 2);
        log.append_edit("c.md", "three", None, NOW).unwrap();
        let metas = frames_of(&path);
        assert_eq!(metas.len(), 3);
        assert_eq!(metas[2]["path"], "c.md");
    }

    #[test]
    fn large_log_gets_a_compaction() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let (mut log, _) = open(&path);
        let text = "x".repeat(5 * 1024 * 1024);
        for _ in 0..4 {
            log.append_edit("a.md", &text, None, NOW).unwrap();
        }
        let length = std::fs::metadata(&path).unwrap().len();
        assert!(length < 12 * 1024 * 1024, "length {length}");
        let metas = frames_of(&path);
        assert_eq!(metas.last().unwrap()["path"], "a.md");
    }

    #[test]
    fn edit_with_a_text_that_is_too_large_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let (mut log, _) = open(&path);
        let text = "x".repeat(MAX_DATA_BYTES + 1);
        assert!(log.append_edit("a.md", &text, None, NOW).is_err());
        assert_eq!(frames_of(&path).len(), 1);
    }

    #[test]
    fn compaction_keeps_the_pending_edits_of_a_different_root() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.log");
        let calls = RefCell::new(0);
        {
            let (mut log, _) =
                RecoveryLog::open(&path, ID, "/other", &no_disk, &all_exist, NOW).unwrap();
            log.append_edit("x.md", "other text", None, NOW).unwrap();
        }
        let disk = |_: &str| {
            *calls.borrow_mut() += 1;
            None
        };
        let (mut log, edits) = RecoveryLog::open(&path, ID, ROOT, &disk, &all_exist, NOW).unwrap();
        assert!(edits.is_empty());
        assert_eq!(*calls.borrow(), 0);
        log.append_edit("a.md", "mine", None, NOW).unwrap();
        log.append_saved("a.md", &ContentHash::of_bytes(b"mine"), NOW)
            .unwrap();
        let metas = frames_of(&path);
        assert_eq!(metas.len(), 2);
        assert_eq!(metas[1]["root"], "/other");
    }

    #[test]
    fn edit_ids_have_16_hexadecimal_digits() {
        assert!(is_edit_id("5c2a9e01f3b74d6a"));
        assert!(!is_edit_id("5C2A9E01F3B74D6A"));
        assert!(!is_edit_id("../../x"));
        assert!(!is_edit_id(""));
    }
}
