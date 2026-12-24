//! MS-DOS date and time fields, read and written as UTC (zip stores no time zone).

const DAY_MS: i64 = 86_400_000;
/// 1980-01-01.
const MIN_MS: i64 = 315_532_800_000;
/// 2107-12-31T23:59:58.
const MAX_MS: i64 = 4_354_819_198_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DosDateTime {
    pub time: u16,
    pub date: u16,
}

/// Days since 1970-01-01 of a day in the Gregorian calendar (Howard Hinnant's `days_from_civil`), for years from 0.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year / 400;
    let year_of_era = year % 400;
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year - 719_468
}

/// The reverse, for days from 1970.
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = days / 146_097;
    let day_of_era = days % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day_of_year - (153 * shifted + 2) / 5 + 1)
}

/// Values outside the calendar (month 0 or 15, day 0, second 62) roll over, as `Date.UTC` does it.
pub fn dos_to_ms(time: u16, date: u16) -> i64 {
    let (time, date) = (i64::from(time), i64::from(date));
    let months = (1980 + (date >> 9)) * 12 + ((date >> 5) & 0x0f) - 1;
    let days = days_from_civil(months / 12, months % 12 + 1, 1) + (date & 0x1f) - 1;
    let seconds = (time >> 11) * 3600 + ((time >> 5) & 0x3f) * 60 + (time & 0x1f) * 2;
    days * DAY_MS + seconds * 1000
}

/// Clamped to the DOS range 1980-01-01 to 2107-12-31; seconds are rounded down to even.
pub fn ms_to_dos(ms: i64) -> DosDateTime {
    let ms = ms.clamp(MIN_MS, MAX_MS);
    let (year, month, day) = civil_from_days(ms / DAY_MS);
    let seconds = ms % DAY_MS / 1000;
    let time = (seconds / 3600) << 11 | (seconds / 60 % 60) << 5 | (seconds % 60) >> 1;
    let date = (year - 1980) << 9 | month << 5 | day;
    // Both fit after the clamp.
    DosDateTime {
        time: u16::try_from(time).unwrap_or_default(),
        date: u16::try_from(date).unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_day_of_the_range_comes_back() {
        let mut ms = MIN_MS;
        while ms < MAX_MS {
            let dos = ms_to_dos(ms);
            assert_eq!(dos_to_ms(dos.time, dos.date), ms);
            ms += DAY_MS + 2000;
        }
        assert_eq!(ms_to_dos(i64::MIN), ms_to_dos(MIN_MS));
        assert_eq!(ms_to_dos(i64::MAX), ms_to_dos(MAX_MS));
    }

    #[test]
    fn values_outside_the_calendar_roll_over() {
        // Date.UTC(1980, -1, 0) and Date.UTC(2107, 14, 31, 31, 63, 62).
        assert_eq!(dos_to_ms(0, 0), 312_768_000_000);
        assert_eq!(dos_to_ms(u16::MAX, u16::MAX), 4_362_710_642_000);
    }
}
