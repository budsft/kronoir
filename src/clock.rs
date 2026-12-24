//! Time helpers. Instants are Unix milliseconds; calendar dates are ISO
//! `YYYY-MM-DD` strings, which compare correctly as text.

use jiff::{Timestamp, civil::Date, tz::TimeZone};

pub const SECOND: i64 = 1_000;
pub const MINUTE: i64 = 60 * SECOND;
pub const HOUR: i64 = 60 * MINUTE;
pub const DAY: i64 = 24 * HOUR;

pub fn now_ms() -> i64 {
    Timestamp::now().as_millisecond()
}

/// Today's date in the given zone.
pub fn today(zone: &TimeZone) -> Date {
    Timestamp::now().to_zoned_datetime(zone.clone()).date()
}

/// The date part of an ISO date or datetime, if it is a real calendar date.
pub fn iso_date(value: &str) -> Option<String> {
    let date: Date = value.get(..10)?.parse().ok()?;
    Some(date.to_string())
}

/// A provider's Unix timestamp in seconds as a UTC date.
pub fn date_from_seconds(seconds: i64) -> Option<String> {
    let instant = Timestamp::from_second(seconds).ok()?;
    Some(instant.to_zoned_datetime(TimeZone::UTC).date().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_dates_are_validated_and_truncated() {
        assert_eq!(iso_date("2026-10-03T00:00:00+00:00").as_deref(), Some("2026-10-03"));
        assert_eq!(iso_date("2026-10-03").as_deref(), Some("2026-10-03"));
        for invalid in ["", "2026", "2026-02-30", "not-a-date", "2026-13-01"] {
            assert_eq!(iso_date(invalid), None, "{invalid}");
        }
        assert_eq!(date_from_seconds(0).as_deref(), Some("1970-01-01"));
    }
}
