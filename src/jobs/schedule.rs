//! When a job runs.

use jiff::{Timestamp, ToSpan, civil, tz::TimeZone};
use serde::{Deserialize, Serialize};

use crate::{
    domain::media::text_enum,
    error::{Error, Result},
};

/// Shortest and longest interval, in minutes.
const INTERVAL: std::ops::RangeInclusive<u32> = 15..=7 * 24 * 60;

text_enum! {
    Weekday {
        Monday = "monday",
        Tuesday = "tuesday",
        Wednesday = "wednesday",
        Thursday = "thursday",
        Friday = "friday",
        Saturday = "saturday",
        Sunday = "sunday",
    }
}

/// Clock times are written "HH:MM" and mean the server's time zone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Schedule {
    Interval { minutes: u32 },
    Daily { at: String },
    Weekly { day: Weekday, at: String },
}

fn clock_time(text: &str) -> Option<civil::Time> {
    let (hour, minute) = text.split_once(':')?;
    if hour.len() != 2 || minute.len() != 2 {
        return None;
    }
    civil::Time::new(hour.parse().ok()?, minute.parse().ok()?, 0, 0).ok()
}

impl Schedule {
    pub fn hours(hours: u32) -> Self {
        Self::Interval { minutes: hours * 60 }
    }

    pub fn daily(at: &str) -> Self {
        Self::Daily { at: at.into() }
    }

    pub fn validate(&self) -> Result<()> {
        let valid = match self {
            Self::Interval { minutes } => INTERVAL.contains(minutes),
            Self::Daily { at } | Self::Weekly { at, .. } => clock_time(at).is_some(),
        };
        if valid {
            Ok(())
        } else {
            Err(Error::bad_request(
                "invalid_schedule",
                "a job runs every 15 minutes to 7 days, or at a time such as 04:30",
            ))
        }
    }

    /// The first run after an instant.
    pub fn next(&self, after: Timestamp, zone: &TimeZone) -> Timestamp {
        let (time, weekday) = match self {
            Self::Interval { minutes } => {
                return after.checked_add(i64::from(*minutes).minutes()).unwrap_or(Timestamp::MAX);
            }
            Self::Daily { at } => (clock_time(at), None),
            Self::Weekly { day, at } => (clock_time(at), Some(*day)),
        };
        let time = time.unwrap_or(civil::Time::midnight());
        let today = after.to_zoned_datetime(zone.clone()).date();
        (0..=8)
            .filter_map(|days: i64| today.checked_add(days.days()).ok())
            .filter(|date| weekday.is_none_or(|weekday| date.weekday() == weekday.into()))
            // A time that daylight saving skips moves to just after the gap.
            .filter_map(|date| zone.to_zoned_datetime(date.to_datetime(time)).ok())
            .map(|zoned| zoned.timestamp())
            .find(|run| *run > after)
            .unwrap_or(Timestamp::MAX)
    }
}

impl From<Weekday> for civil::Weekday {
    fn from(day: Weekday) -> Self {
        match day {
            Weekday::Monday => Self::Monday,
            Weekday::Tuesday => Self::Tuesday,
            Weekday::Wednesday => Self::Wednesday,
            Weekday::Thursday => Self::Thursday,
            Weekday::Friday => Self::Friday,
            Weekday::Saturday => Self::Saturday,
            Weekday::Sunday => Self::Sunday,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn next(schedule: &Schedule, after: &str, zone: &str) -> String {
        schedule.next(after.parse().unwrap(), &TimeZone::get(zone).unwrap()).to_string()
    }

    #[test]
    fn runs_follow_the_servers_clock() {
        let daily = Schedule::daily("04:30");
        assert_eq!(next(&daily, "2026-12-24T03:00:00Z", "UTC"), "2026-12-24T04:30:00Z");
        assert_eq!(next(&daily, "2026-12-24T04:30:00Z", "UTC"), "2026-12-25T04:30:00Z");
        assert_eq!(next(&daily, "2026-12-24T03:00:00Z", "Asia/Tokyo"), "2026-12-24T19:30:00Z");
        let weekly = Schedule::Weekly { day: Weekday::Sunday, at: "12:00".into() };
        assert_eq!(next(&weekly, "2026-12-24T03:00:00Z", "UTC"), "2026-12-27T12:00:00Z");
        assert_eq!(next(&weekly, "2026-12-27T12:00:00Z", "UTC"), "2027-01-03T12:00:00Z");
        assert_eq!(next(&Schedule::hours(6), "2026-12-24T03:10:00Z", "UTC"), "2026-12-24T09:10:00Z");
    }

    #[test]
    fn daylight_saving_neither_skips_nor_repeats_a_day() {
        let zone = "Europe/London";
        let daily = Schedule::daily("01:30");
        // 01:30 does not exist on 29 March 2026.
        assert_eq!(next(&daily, "2026-03-28T12:00:00Z", zone), "2026-03-29T01:30:00Z");
        // It exists twice on 25 October 2026 and is used once.
        assert_eq!(next(&daily, "2026-10-24T12:00:00Z", zone), "2026-10-25T00:30:00Z");
        assert_eq!(next(&daily, "2026-10-25T00:30:00Z", zone), "2026-10-26T01:30:00Z");
    }

    #[test]
    fn nonsense_is_refused() {
        for schedule in [
            Schedule::Interval { minutes: 5 },
            Schedule::Interval { minutes: 20_000 },
            Schedule::daily("4:30"),
            Schedule::daily("24:00"),
            Schedule::Weekly { day: Weekday::Friday, at: "noon".into() },
        ] {
            assert!(schedule.validate().is_err(), "{schedule:?}");
        }
        assert!(Schedule::daily("23:59").validate().is_ok());
        let read: Schedule =
            serde_json::from_str(r#"{"kind":"weekly","day":"friday","at":"04:30"}"#).unwrap();
        assert_eq!(read, Schedule::Weekly { day: Weekday::Friday, at: "04:30".into() });
    }
}
