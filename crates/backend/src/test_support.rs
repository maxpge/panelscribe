//! Shared values of the process tests and the helper program (`docs/M1-DESIGN.md`, Section 7.3).
//! The application does not use this module.

/// The size of one content of `write-loop`: 1 MiB.
pub const CONTENT_SIZE: usize = 1024 * 1024;

/// Content k of `write-loop`: the line `version k`, then filler bytes that depend on k.
///
/// The filler has lines of 63 letters. The letter at position i is `a` + (i + k) mod 26. The pattern
/// repeats each 832 bytes (the least common multiple of 26 and 64), so the function copies one block.
pub fn write_loop_content(k: u64) -> String {
    let header = format!("version {k}\n");
    let block: Vec<u8> = (0..832u64)
        .map(|index| {
            if index % 64 == 63 {
                b'\n'
            } else {
                b'a' + ((index + k) % 26) as u8
            }
        })
        .collect();
    let filler_size = CONTENT_SIZE - header.len();
    let mut bytes = Vec::with_capacity(CONTENT_SIZE);
    bytes.extend_from_slice(header.as_bytes());
    while bytes.len() < CONTENT_SIZE {
        let room = filler_size - (bytes.len() - header.len());
        bytes.extend_from_slice(&block[..room.min(block.len())]);
    }
    String::from_utf8(bytes).unwrap_or_default()
}

/// The number k of a content of `write-loop`, if the text is exactly content k.
pub fn write_loop_version(text: &str) -> Option<u64> {
    let first = text.lines().next()?;
    let k = first.strip_prefix("version ")?.parse::<u64>().ok()?;
    (text == write_loop_content(k)).then_some(k)
}

/// A small deterministic random number source (SplitMix64) for tests with a printed seed.
#[derive(Clone, Debug)]
pub struct SplitMix64(u64);

impl SplitMix64 {
    /// A source with a seed.
    pub fn new(seed: u64) -> Self {
        SplitMix64(seed)
    }

    /// The next number.
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// A number from `low` to `high` (both included).
    pub fn range(&mut self, low: u64, high: u64) -> u64 {
        low + self.next_u64() % (high - low + 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contents_have_the_size_and_the_version() {
        let text = write_loop_content(7);
        assert_eq!(text.len(), CONTENT_SIZE);
        assert_eq!(write_loop_version(&text), Some(7));
        assert_ne!(write_loop_content(8)[20..], text[20..]);
        let mut mixed = text.clone();
        mixed.replace_range(1000..1001, "#");
        assert_eq!(write_loop_version(&mixed), None);
    }

    #[test]
    fn the_random_source_is_stable() {
        let mut a = SplitMix64::new(1);
        let mut b = SplitMix64::new(1);
        for _ in 0..10 {
            let value = a.range(5, 80);
            assert!((5..=80).contains(&value));
            assert_eq!(value, b.range(5, 80));
        }
    }
}
