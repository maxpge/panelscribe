//! Time for the project store.
//!
//! All rules of the store use [`Clock::now`]. No rule reads the system time directly.
//! Tests use [`ManualClock`] (`docs/M1-DESIGN.md`, Section 6.1).

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// A point in time: milliseconds after 1970-01-01T00:00:00Z (UTC).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Timestamp(i64);

impl Timestamp {
    /// Make a timestamp from milliseconds after the Unix epoch.
    pub const fn from_millis(ms: i64) -> Self {
        Timestamp(ms)
    }

    /// The milliseconds after the Unix epoch.
    pub const fn as_millis(self) -> i64 {
        self.0
    }

    /// Make a timestamp from a system time. A time before 1970 gives a negative value.
    pub fn from_system_time(time: SystemTime) -> Self {
        match time.duration_since(UNIX_EPOCH) {
            Ok(after) => Timestamp(i64::try_from(after.as_millis()).unwrap_or(i64::MAX)),
            Err(error) => Timestamp(-i64::try_from(error.duration().as_millis()).unwrap_or(0)),
        }
    }

    /// The ISO 8601 UTC text with milliseconds, for example `2026-12-14T09:30:00.123Z`.
    pub fn to_iso(self) -> String {
        self.format("%Y-%m-%dT%H:%M:%S%.3fZ")
    }

    /// The time part of an ID: `YYYYMMDD-HHMMSS-mmm` (`docs/FORMAT.md`, Section 12).
    pub fn to_id_prefix(self) -> String {
        self.format("%Y%m%d-%H%M%S-%3f")
    }

    /// Read an ISO 8601 UTC text. The text must end with `Z`. Return `None` for other texts.
    pub fn parse_iso(text: &str) -> Option<Self> {
        if !text.ends_with('Z') || text.len() > 40 {
            return None;
        }
        let parsed: jiff::Timestamp = text.parse().ok()?;
        Some(Timestamp(parsed.as_millisecond()))
    }

    /// This time plus a duration. The result saturates at the limits.
    pub fn plus(self, duration: Duration) -> Self {
        let ms = i64::try_from(duration.as_millis()).unwrap_or(i64::MAX);
        Timestamp(self.0.saturating_add(ms))
    }

    /// This time minus a duration. The result saturates at the limits.
    pub fn minus(self, duration: Duration) -> Self {
        let ms = i64::try_from(duration.as_millis()).unwrap_or(i64::MAX);
        Timestamp(self.0.saturating_sub(ms))
    }

    /// The time from `earlier` to `self`. A negative difference gives zero.
    pub fn since(self, earlier: Timestamp) -> Duration {
        let difference = self.0.saturating_sub(earlier.0);
        Duration::from_millis(u64::try_from(difference).unwrap_or(0))
    }

    fn format(self, pattern: &str) -> String {
        // jiff accepts years from -9999 to 9999. A value outside that range is a programming error.
        // Use the limit of the range in that case.
        let timestamp = jiff::Timestamp::from_millisecond(self.0).unwrap_or(if self.0 < 0 {
            jiff::Timestamp::MIN
        } else {
            jiff::Timestamp::MAX
        });
        timestamp.strftime(pattern).to_string()
    }
}

/// A new ID of the form `YYYYMMDD-HHMMSS-mmm-xxxxxxxx` (`docs/FORMAT.md`, Section 12).
/// The last part is 8 random lowercase hexadecimal digits. The text order of the IDs is the time order.
pub fn new_time_id(now: Timestamp) -> String {
    let random = crate::hash::to_hex(&uuid::Uuid::new_v4().as_bytes()[..4]);
    format!("{}-{random}", now.to_id_prefix())
}

/// True for an ID with the pattern `^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{8}$`.
/// Snapshot IDs, trash entry IDs and restore IDs use this pattern.
pub fn is_time_id(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 28
        && bytes.iter().enumerate().all(|(index, &byte)| match index {
            8 | 15 | 19 => byte == b'-',
            0..=18 => byte.is_ascii_digit(),
            _ => byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte),
        })
}

/// A source of the current time.
pub trait Clock: Send + Sync + std::fmt::Debug {
    /// The current time.
    fn now(&self) -> Timestamp;
}

/// The clock of the operating system.
#[derive(Debug, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Timestamp {
        Timestamp::from_system_time(SystemTime::now())
    }
}

/// A clock that changes only when a test sets it.
#[derive(Debug)]
pub struct ManualClock {
    time: Mutex<Timestamp>,
}

impl ManualClock {
    /// Make a clock with the given start time.
    pub fn new(start: Timestamp) -> Self {
        ManualClock {
            time: Mutex::new(start),
        }
    }

    /// Set the time. The time can go back.
    pub fn set(&self, time: Timestamp) {
        *self.lock() = time;
    }

    /// Move the time forward.
    pub fn advance(&self, by: Duration) {
        let mut time = self.lock();
        *time = time.plus(by);
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Timestamp> {
        self.time
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl Clock for ManualClock {
    fn now(&self) -> Timestamp {
        *self.lock()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: Timestamp = Timestamp::from_millis(1_797_240_600_123);

    #[test]
    fn iso_text_has_milliseconds_and_z() {
        assert_eq!(T.to_iso(), "2026-12-14T09:30:00.123Z");
        assert_eq!(
            Timestamp::from_millis(0).to_iso(),
            "1970-01-01T00:00:00.000Z"
        );
    }

    #[test]
    fn id_prefix_has_the_format_of_the_ids() {
        assert_eq!(T.to_id_prefix(), "20261214-093000-123");
    }

    #[test]
    fn iso_text_reads_back_to_the_same_time() {
        assert_eq!(Timestamp::parse_iso(&T.to_iso()), Some(T));
        assert_eq!(
            Timestamp::parse_iso("2026-12-14T09:30:00Z"),
            Some(Timestamp::from_millis(1_797_240_600_000))
        );
    }

    #[test]
    fn texts_that_are_not_utc_times_give_none() {
        for text in [
            "",
            "yesterday",
            "2026-12-14T09:30:00.123+01:00",
            "2026-12-14",
            "2026-13-14T09:30:00.000Z",
        ] {
            assert_eq!(Timestamp::parse_iso(text), None, "{text}");
        }
    }

    #[test]
    fn arithmetic_saturates_and_never_gives_a_negative_duration() {
        let later = T.plus(Duration::from_secs(60));
        assert_eq!(later.since(T), Duration::from_secs(60));
        assert_eq!(T.since(later), Duration::ZERO);
        assert_eq!(later.minus(Duration::from_secs(60)), T);
        assert_eq!(
            Timestamp::from_millis(i64::MAX).plus(Duration::from_secs(1)),
            Timestamp::from_millis(i64::MAX)
        );
    }

    #[test]
    fn manual_clock_moves_only_when_the_test_moves_it() {
        let clock = ManualClock::new(T);
        assert_eq!(clock.now(), T);
        clock.advance(Duration::from_millis(500));
        assert_eq!(clock.now(), Timestamp::from_millis(T.as_millis() + 500));
        clock.set(Timestamp::from_millis(5));
        assert_eq!(clock.now(), Timestamp::from_millis(5));
    }

    #[test]
    fn time_ids_have_the_documented_pattern() {
        let id = new_time_id(T);
        assert!(id.starts_with("20261214-093000-123-"), "{id}");
        assert!(is_time_id(&id), "{id}");
        assert_ne!(id, new_time_id(T));
        for text in [
            "",
            "../../x",
            "20261214-093000-123-A1B2C3D4",
            "20261214-093000-123-a1b2c3d",
            "20261214-093000-12x-a1b2c3d4",
            "20261214_093000-123-a1b2c3d4",
        ] {
            assert!(!is_time_id(text), "{text}");
        }
        assert!(is_time_id("20261214-093000-123-a1b2c3d4"));
    }

    #[test]
    fn system_clock_is_after_the_year_2020() {
        assert!(SystemClock.now().as_millis() > 1_577_836_800_000);
    }

    #[test]
    fn system_time_before_1970_gives_a_negative_value() {
        let before = UNIX_EPOCH - Duration::from_millis(1500);
        assert_eq!(Timestamp::from_system_time(before).as_millis(), -1500);
    }
}
