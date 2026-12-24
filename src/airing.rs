//! When a weekly broadcast is next on air.

use jiff::{
    Timestamp, ToSpan,
    civil::{Date, Time, Weekday},
    tz::TimeZone,
};

/// A provider's weekly slot, e.g. "Saturdays" at "23:00" in "Asia/Tokyo".
#[derive(Debug, Clone)]
pub struct Broadcast {
    weekday: Weekday,
    time: Option<Time>,
    zone: TimeZone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Airing {
    /// On air at some point during the viewer's day, even if that has passed.
    pub today: bool,
    pub next_at: Option<i64>,
}

fn weekday(name: &str) -> Option<Weekday> {
    let name = name.trim().to_ascii_lowercase();
    [
        ("monday", Weekday::Monday),
        ("tuesday", Weekday::Tuesday),
        ("wednesday", Weekday::Wednesday),
        ("thursday", Weekday::Thursday),
        ("friday", Weekday::Friday),
        ("saturday", Weekday::Saturday),
        ("sunday", Weekday::Sunday),
    ]
    .into_iter()
    // Providers write the plural, as in "Saturdays".
    .find(|(day, _)| name.starts_with(day))
    .map(|(_, weekday)| weekday)
}

impl Broadcast {
    pub fn parse(day: Option<&str>, time: Option<&str>, zone: Option<&str>) -> Option<Self> {
        let time = time.and_then(|value| {
            let (hour, minute) = value.split_once(':')?;
            Time::new(hour.trim().parse().ok()?, minute.trim().parse().ok()?, 0, 0).ok()
        });
        Some(Self { weekday: weekday(day?)?, time, zone: TimeZone::get(zone?).ok()? })
    }

    fn instant(&self, date: Date, time: Time) -> Option<Timestamp> {
        Some(self.zone.to_zoned_datetime(date.to_datetime(time)).ok()?.timestamp())
    }

    pub fn airing(&self, now: Timestamp, viewer: &TimeZone) -> Airing {
        let there = now.to_zoned_datetime(self.zone.clone()).date();
        let Some(time) = self.time else {
            return Airing { today: there.weekday() == self.weekday, next_at: None };
        };
        let here = now.to_zoned_datetime(viewer.clone()).date();
        // The slots around now, one week each way.
        let slots: Vec<Timestamp> = (-7..=8)
            .filter_map(|days: i64| there.checked_add(days.days()).ok())
            .filter(|date| date.weekday() == self.weekday)
            .filter_map(|date| self.instant(date, time))
            .collect();
        Airing {
            today: slots.iter().any(|slot| slot.to_zoned_datetime(viewer.clone()).date() == here),
            next_at: slots.iter().find(|slot| **slot > now).map(|slot| slot.as_millisecond()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    fn zone(name: &str) -> TimeZone {
        TimeZone::get(name).unwrap()
    }

    #[test]
    fn a_late_tokyo_slot_airs_on_the_viewers_own_day() {
        let slot = Broadcast::parse(Some("Sundays"), Some("01:30"), Some("Asia/Tokyo")).unwrap();
        // Saturday morning in New York; the show is on that same Saturday there.
        let airing = slot.airing(at("2026-10-03T12:00:00Z"), &zone("America/New_York"));
        assert!(airing.today);
        assert_eq!(airing.next_at, Some(at("2026-10-03T16:30:00Z").as_millisecond()));
        // In Tokyo it is still Saturday, and the show is tomorrow.
        assert!(!slot.airing(at("2026-10-03T12:00:00Z"), &zone("Asia/Tokyo")).today);
    }

    #[test]
    fn after_todays_slot_the_next_one_is_a_week_later() {
        let slot = Broadcast::parse(Some("Saturday"), Some("12:00"), Some("UTC")).unwrap();
        let airing = slot.airing(at("2026-10-03T12:00:00Z"), &TimeZone::UTC);
        assert!(airing.today);
        assert_eq!(airing.next_at, Some(at("2026-10-10T12:00:00Z").as_millisecond()));
    }

    #[test]
    fn daylight_saving_keeps_the_local_broadcast_time() {
        let slot = Broadcast::parse(Some("Sundays"), Some("20:00"), Some("Europe/London")).unwrap();
        // Clocks go back on 25 October 2026.
        let airing = slot.airing(at("2026-10-19T00:00:00Z"), &TimeZone::UTC);
        assert_eq!(airing.next_at, Some(at("2026-10-25T20:00:00Z").as_millisecond()));
    }

    #[test]
    fn incomplete_slots_are_handled() {
        let slot = Broadcast::parse(Some("Fridays"), None, Some("Asia/Tokyo")).unwrap();
        assert_eq!(
            slot.airing(at("2026-10-02T05:00:00Z"), &TimeZone::UTC),
            Airing { today: true, next_at: None }
        );
        assert!(Broadcast::parse(Some("Unknown"), Some("23:00"), Some("Asia/Tokyo")).is_none());
        assert!(Broadcast::parse(Some("Fridays"), Some("23:00"), Some("Nowhere")).is_none());
        assert!(Broadcast::parse(None, None, None).is_none());
    }
}
