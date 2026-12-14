//! Content hashes (SHA-256) and Git blob IDs (SHA-1) of files.

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// The size of one read block.
const BLOCK: usize = 1024 * 1024;

/// The SHA-256 hash of the bytes of a file: 64 lowercase hexadecimal digits.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ContentHash(String);

impl ContentHash {
    /// The hash of the bytes.
    pub fn of_bytes(bytes: &[u8]) -> Self {
        ContentHash(to_hex(&Sha256::digest(bytes)))
    }

    /// Read a hash text. Return `None` if the text is not 64 lowercase hexadecimal digits.
    pub fn parse(text: &str) -> Option<Self> {
        let valid = text.len() == 64
            && text
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
        valid.then(|| ContentHash(text.to_owned()))
    }

    /// The hash text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for ContentHash {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// A SHA-256 hasher that reads a stream in blocks.
#[derive(Debug, Default)]
pub struct StreamHasher {
    inner: Sha256,
    size: u64,
}

impl StreamHasher {
    /// Add bytes.
    pub fn update(&mut self, bytes: &[u8]) {
        self.inner.update(bytes);
        self.size += bytes.len() as u64;
    }

    /// The hash and the number of bytes.
    pub fn finish(self) -> (ContentHash, u64) {
        (ContentHash(to_hex(&self.inner.finalize())), self.size)
    }
}

/// The hash and the size of a file. `Ok(None)` if the file does not exist. Reads in blocks of 1 MiB.
pub fn hash_file(path: &Path) -> io::Result<Option<(ContentHash, u64)>> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if crate::paths::is_missing(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    hash_reader(&mut file).map(Some)
}

/// The hash and the size of all bytes of a reader.
pub fn hash_reader(reader: &mut dyn Read) -> io::Result<(ContentHash, u64)> {
    let mut hasher = StreamHasher::default();
    let mut buffer = vec![0u8; BLOCK];
    loop {
        let count = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        hasher.update(&buffer[..count]);
    }
    Ok(hasher.finish())
}

/// The Git blob ID (SHA-1) of bytes.
pub fn git_blob_id(bytes: &[u8]) -> io::Result<gix::ObjectId> {
    gix::objs::compute_hash(gix::hash::Kind::Sha1, gix::objs::Kind::Blob, bytes)
        .map_err(io::Error::other)
}

/// The Git blob ID (SHA-1) of a file. The function reads the file in blocks.
///
/// The ID is the SHA-1 hash of `blob <size>\0` and the bytes. If the file changes during the read,
/// the function gives an error with the kind `InvalidData`.
pub fn git_blob_id_of_file(path: &Path) -> io::Result<gix::ObjectId> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut hasher = gix::hash::hasher(gix::hash::Kind::Sha1);
    hasher.update(format!("blob {size}\0").as_bytes());
    let mut buffer = vec![0u8; BLOCK];
    let mut total = 0u64;
    loop {
        let count = match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        total += count as u64;
        hasher.update(&buffer[..count]);
    }
    if total != size {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "the file changed during the read",
        ));
    }
    hasher.try_finalize().map_err(io::Error::other)
}

/// Lowercase hexadecimal digits of bytes.
pub fn to_hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut text = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        text.push(DIGITS[usize::from(byte >> 4)] as char);
        text.push(DIGITS[usize::from(byte & 0x0f)] as char);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_of_known_bytes() {
        assert_eq!(
            ContentHash::of_bytes(b"test").as_str(),
            "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
        );
        assert_eq!(
            ContentHash::of_bytes(b"").as_str(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn parse_accepts_only_64_lowercase_digits() {
        let text = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
        assert_eq!(ContentHash::parse(text).unwrap().as_str(), text);
        assert!(ContentHash::parse(&text.to_uppercase()).is_none());
        assert!(ContentHash::parse(&text[1..]).is_none());
        assert!(ContentHash::parse("").is_none());
        assert!(ContentHash::parse(&format!("{}g", &text[1..])).is_none());
    }

    #[test]
    fn hash_file_agrees_with_hash_of_bytes_and_gives_none_for_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.bin");
        let bytes: Vec<u8> = (0..3 * BLOCK + 17).map(|n| (n % 251) as u8).collect();
        std::fs::write(&path, &bytes).unwrap();
        let (hash, size) = hash_file(&path).unwrap().unwrap();
        assert_eq!(hash, ContentHash::of_bytes(&bytes));
        assert_eq!(size, bytes.len() as u64);
        assert!(hash_file(&dir.path().join("missing")).unwrap().is_none());
    }

    #[test]
    fn git_blob_id_of_a_file_agrees_with_git() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("growth.md");
        std::fs::write(&path, b"# Growth\n").unwrap();
        // The value of "printf '# Growth\n' | git hash-object --stdin".
        let expected = git_blob_id(b"# Growth\n").unwrap();
        assert_eq!(git_blob_id_of_file(&path).unwrap(), expected);
        let empty = dir.path().join("empty");
        std::fs::write(&empty, b"").unwrap();
        assert_eq!(
            git_blob_id_of_file(&empty).unwrap().to_string(),
            "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
        );
    }

    #[test]
    fn hex_digits_are_lowercase() {
        assert_eq!(to_hex(&[0x00, 0xab, 0xff]), "00abff");
    }
}
