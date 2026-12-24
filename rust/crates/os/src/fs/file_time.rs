//! Counterpart of `packages/adapters-node/src/vfs/file-time.ts`.

use std::io::{self, ErrorKind};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const NANOS_PER_SECOND: i128 = 1_000_000_000;
const NANOS_PER_MS: i128 = 1_000_000;

/// A time of a file in nanoseconds since 1970, before it negative. Never a floating point number: that
/// would round a time just below a millisecond up to it, and the item would seem changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct FileTime {
    nanos: i128,
}

impl FileTime {
    pub fn from_nanos(nanos: i128) -> Self {
        Self { nanos }
    }

    pub fn from_ms(ms: i64) -> Self {
        Self::from_nanos(i128::from(ms) * NANOS_PER_MS)
    }

    #[cfg(target_os = "linux")]
    pub(super) fn from_parts(seconds: i64, nanos: u32) -> Self {
        Self::from_nanos(i128::from(seconds) * NANOS_PER_SECOND + i128::from(nanos))
    }

    pub fn nanos(self) -> i128 {
        self.nanos
    }

    /// Whole milliseconds, rounded down also before 1970: the only way from a file to `mtime_ms`.
    pub fn floor_ms(self) -> i64 {
        let ms = self.nanos.div_euclid(NANOS_PER_MS);
        i64::try_from(ms).unwrap_or(if ms < 0 { i64::MIN } else { i64::MAX })
    }

    /// Fails for a time the system cannot represent.
    pub(super) fn to_system(self) -> io::Result<SystemTime> {
        let distance = self.nanos.unsigned_abs();
        let per_second = NANOS_PER_SECOND.unsigned_abs();
        let seconds = u64::try_from(distance / per_second);
        let nanos = u32::try_from(distance % per_second);
        let time = match (seconds, nanos) {
            (Ok(seconds), Ok(nanos)) if self.nanos < 0 => {
                UNIX_EPOCH.checked_sub(Duration::new(seconds, nanos))
            }
            (Ok(seconds), Ok(nanos)) => UNIX_EPOCH.checked_add(Duration::new(seconds, nanos)),
            _ => None,
        };
        time.ok_or_else(|| io::Error::from(ErrorKind::InvalidInput))
    }
}

#[cfg(test)]
mod tests {
    use super::FileTime;

    #[test]
    fn rounds_down_to_the_millisecond_also_before_1970() {
        let floor = |nanos| FileTime::from_nanos(nanos).floor_ms();
        assert_eq!(floor(1_999_999), 1);
        assert_eq!(floor(2_000_000), 2);
        assert_eq!(floor(-1), -1);
        assert_eq!(floor(-1_000_000), -1);
        assert_eq!(floor(-1_000_001), -2);
        // As a double this one reads as the next millisecond.
        assert_eq!(floor(1_700_000_000_122_999_999), 1_700_000_000_122);
    }

    #[test]
    fn a_time_in_milliseconds_reads_back_as_it_was() {
        for ms in [0, 1, -1, 1_700_000_000_123, -86_400_001] {
            assert_eq!(FileTime::from_ms(ms).floor_ms(), ms);
        }
    }
}
