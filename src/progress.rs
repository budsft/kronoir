//! The progress lists: what is current, stashed, upcoming and completed.

use std::cmp::Ordering;

use jiff::{Timestamp, tz::TimeZone};
use serde::Serialize;

use crate::{
    activity::{self, ActivitySummary},
    airing::Broadcast,
    covers,
    db::Db,
    domain::{
        media::{Media, Status, text_enum},
        settings::{DateField, Direction, Order, ProgressSettings},
    },
    error::Result,
    titles::{TITLE_COLUMNS, TitleRow},
};

text_enum! {
    Tab { Current = "current", Stash = "stash", Upcoming = "upcoming", Completed = "completed" }
}

text_enum! {
    /// Decides which date label a title shows.
    Group {
        Current = "current",
        Stash = "stash",
        Airing = "airing",
        Ended = "ended",
        Upcoming = "upcoming",
        Completed = "completed",
    }
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct ProgressItem {
    pub media: Media,
    pub id: i64,
    pub title: String,
    pub image_url: Option<String>,
    pub tint: Option<String>,
    pub status: Status,
    pub group: Group,
    pub added_at: i64,
    pub started_at: Option<i64>,
    /// When it was finished or dropped.
    pub completed_at: Option<i64>,
    pub released_on: Option<String>,
    pub ended_on: Option<String>,
    pub season_number: Option<i64>,
    pub airs_today: bool,
    pub next_airing_at: Option<i64>,
    pub activity: Option<ActivitySummary>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct ProgressList {
    pub items: Vec<ProgressItem>,
    /// Matching titles left out by the list's limit.
    pub hidden: usize,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct ProgressPage {
    /// Anime on the air, listed first on the current tab.
    pub airing: ProgressList,
    pub main: ProgressList,
}

#[derive(sqlx::FromRow)]
struct TrackedRow {
    status: Status,
    timeline_on: Option<String>,
    season_number: Option<i64>,
    added_at: i64,
    started_at: Option<i64>,
    finished_at: Option<i64>,
    dropped_at: Option<i64>,
    updated_at: i64,
    #[sqlx(flatten)]
    title: TitleRow,
}

/// "Now" for one viewer.
#[derive(Clone)]
pub struct Viewer {
    pub now: Timestamp,
    pub zone: TimeZone,
}

impl Viewer {
    pub fn new(zone: TimeZone) -> Self {
        Self { now: Timestamp::now(), zone }
    }

    pub fn today(&self) -> String {
        self.now.to_zoned_datetime(self.zone.clone()).date().to_string()
    }
}

fn group_of(
    media: Media,
    status: Status,
    title: &TitleRow,
    released_on: Option<&str>,
    today: &str,
) -> Group {
    match status {
        Status::Stashed => return Group::Stash,
        Status::Finished | Status::Dropped => return Group::Completed,
        _ => {}
    }
    if released_on.is_some_and(|date| date > today) {
        return Group::Upcoming;
    }
    // TMDB's last air date is the latest episode, not the end of a show, so
    // only anime can be told apart further.
    if media != Media::Anime {
        return Group::Current;
    }
    let airing = title.airing_status.as_deref().unwrap_or_default().to_ascii_lowercase();
    if airing.contains("not yet") {
        Group::Upcoming
    } else if airing.contains("airing") && !airing.contains("finished") {
        Group::Airing
    } else if airing.contains("finished") || title.ended_on.as_deref().is_some_and(|date| date <= today)
    {
        Group::Ended
    } else {
        Group::Current
    }
}

fn item(row: TrackedRow, viewer: &Viewer, today: &str) -> ProgressItem {
    let TrackedRow { status, title, .. } = row;
    // A show tracked from a later season's premiere is dated by that season.
    let released_on = row.timeline_on.filter(|_| title.media == Media::Tv).or(title.released_on.clone());
    let group = group_of(title.media, status, &title, released_on.as_deref(), today);
    let episode_today = title.media == Media::Tv
        && group == Group::Current
        && title.meta().next_on.as_deref() == Some(today);
    let airing = (group == Group::Airing)
        .then(|| {
            Broadcast::parse(
                title.broadcast_day.as_deref(),
                title.broadcast_time.as_deref(),
                title.broadcast_timezone.as_deref(),
            )
        })
        .flatten()
        .map(|slot| slot.airing(viewer.now, &viewer.zone));
    ProgressItem {
        media: title.media,
        id: title.external_id,
        title: title.title,
        image_url: title.image_url,
        tint: title.tint,
        status,
        group,
        added_at: row.added_at,
        started_at: row.started_at,
        completed_at: match status {
            Status::Finished => Some(row.finished_at.unwrap_or(row.updated_at)),
            Status::Dropped => Some(row.dropped_at.unwrap_or(row.updated_at)),
            _ => None,
        },
        released_on,
        ended_on: title.ended_on,
        season_number: row.season_number,
        airs_today: episode_today || airing.is_some_and(|airing| airing.today),
        next_airing_at: airing.and_then(|airing| airing.next_at),
        activity: None,
    }
}

/// Tracked titles with any of the given statuses, unsorted.
pub async fn tracked(
    db: &Db,
    media: Option<Media>,
    statuses: &[Status],
    viewer: &Viewer,
) -> Result<Vec<ProgressItem>> {
    let mut query = sqlx::QueryBuilder::<sqlx::Sqlite>::new(
        "SELECT l.status, l.timeline_on, l.season_number, l.added_at, l.started_at, l.finished_at,
                l.dropped_at, l.updated_at, ",
    );
    query.push(TITLE_COLUMNS).push(
        " FROM library l JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
          WHERE l.status IN (",
    );
    let mut list = query.separated(", ");
    for status in statuses {
        list.push_bind(*status);
    }
    query.push(")");
    if let Some(media) = media {
        query.push(" AND l.media = ").push_bind(media);
    }
    query.push(" ORDER BY l.updated_at DESC, l.external_id");
    let rows: Vec<TrackedRow> = query.build_query_as().fetch_all(&db.read).await?;

    let games: Vec<_> = rows
        .iter()
        .filter(|row| row.title.media == Media::Game)
        .map(|row| (row.title.external_id, row.title.steam_candidates()))
        .collect();
    let mut activity =
        if games.is_empty() { Default::default() } else { activity::attach(db, &games).await? };
    let ids: Vec<i64> = games.iter().map(|(id, _)| *id).collect();
    let mut covers = if ids.is_empty() { Default::default() } else { covers::shown(db, &ids).await? };
    let today = viewer.today();
    Ok(rows
        .into_iter()
        .map(|row| {
            let mut item = item(row, viewer, &today);
            if item.media == Media::Game {
                item.activity = activity.remove(&item.id);
                if let Some(cover) = covers.remove(&item.id) {
                    (item.image_url, item.tint) = (cover.image_url, cover.tint);
                }
            }
            item
        })
        .collect())
}

/// Sort keys in order of preference. Later ones break ties and stand in for
/// missing dates.
fn keys(item: &ProgressItem, field: DateField, now: i64) -> [Option<i64>; 3] {
    let day = |date: &Option<String>| {
        let date: jiff::civil::Date = date.as_deref()?.parse().ok()?;
        Some(date.to_zoned_datetime(TimeZone::UTC).ok()?.timestamp().as_millisecond())
    };
    let added = Some(item.added_at);
    let released = day(&item.released_on);
    match field {
        DateField::Released | DateField::Upcoming => [released, added, None],
        DateField::Ended | DateField::LastAired => [day(&item.ended_on), released, added],
        DateField::Airing => {
            [if item.airs_today { Some(now) } else { item.next_airing_at }, released, added]
        }
        DateField::LastPlayed => {
            [item.activity.as_ref().and_then(|activity| activity.last_played_at), released, added]
        }
        DateField::Completed => [item.completed_at, added, None],
        DateField::Added | DateField::Started => [added, None, None],
    }
}

/// Titles without the date always come last, whatever the direction.
fn sort(items: &mut [ProgressItem], order: &Order, now: i64) {
    items.sort_by(|left, right| {
        let pairs = keys(left, order.field, now).into_iter().zip(keys(right, order.field, now));
        for (left, right) in pairs {
            let ordering = match (left, right) {
                (Some(left), Some(right)) if order.direction == Direction::Ascending => left.cmp(&right),
                (Some(left), Some(right)) => right.cmp(&left),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => Ordering::Equal,
            };
            if ordering.is_ne() {
                return ordering;
            }
        }
        Ordering::Equal
    });
}

fn list(mut items: Vec<ProgressItem>, limit: u8) -> ProgressList {
    let hidden = items.len().saturating_sub(limit.into());
    items.truncate(limit.into());
    ProgressList { items, hidden }
}

/// Splits, sorts and limits tracked titles for one tab.
fn arrange(items: Vec<ProgressItem>, tab: Tab, settings: &ProgressSettings, now: i64) -> ProgressPage {
    let take = |groups: &[Group], order: &Order| {
        let mut chosen: Vec<_> =
            items.iter().filter(|item| groups.contains(&item.group)).cloned().collect();
        sort(&mut chosen, order, now);
        chosen
    };
    let (order, limits) = (&settings.order, &settings.limits);
    let main = match tab {
        Tab::Current => {
            // Ended titles can be finished any time, so they lead.
            let mut titles = take(&[Group::Ended], &order.current);
            titles.extend(take(&[Group::Current], &order.current));
            list(titles, limits.current)
        }
        Tab::Stash => list(take(&[Group::Stash], &order.stash), limits.stash),
        Tab::Upcoming => list(take(&[Group::Upcoming], &order.upcoming), limits.upcoming),
        Tab::Completed => list(take(&[Group::Completed], &order.completed), limits.completed),
    };
    let airing = match tab {
        Tab::Current => list(take(&[Group::Airing], &order.airing), limits.airing),
        _ => ProgressList { items: Vec::new(), hidden: 0 },
    };
    ProgressPage { airing, main }
}

pub async fn page(
    db: &Db,
    media: Media,
    tab: Tab,
    settings: &ProgressSettings,
    viewer: &Viewer,
) -> Result<ProgressPage> {
    let statuses: &[Status] = match tab {
        Tab::Current | Tab::Upcoming => &[Status::Watching],
        Tab::Stash => &[Status::Stashed],
        Tab::Completed => &[Status::Finished, Status::Dropped],
    };
    let items = tracked(db, Some(media), statuses, viewer).await?;
    Ok(arrange(items, tab, settings, viewer.now.as_millisecond()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::DAY;

    const NOW: &str = "2026-10-10T12:00:00Z";

    fn viewer() -> Viewer {
        Viewer { now: NOW.parse().unwrap(), zone: TimeZone::UTC }
    }

    fn title(media: Media) -> TitleRow {
        TitleRow {
            media,
            external_id: 1,
            title: "Title".into(),
            original_title: None,
            image_url: None,
            source_url: None,
            format: None,
            category: media.categories()[0],
            released_on: Some("2026-10-01".into()),
            ended_on: None,
            airing_status: None,
            broadcast_day: None,
            broadcast_time: None,
            broadcast_timezone: None,
            episodes: None,
            steam_app_id: None,
            meta: "{}".into(),
            tint: None,
        }
    }

    fn row(title: TitleRow, status: Status) -> TrackedRow {
        TrackedRow {
            status,
            timeline_on: None,
            season_number: None,
            added_at: 1_000,
            started_at: None,
            finished_at: None,
            dropped_at: None,
            updated_at: 5_000,
            title,
        }
    }

    fn group(title: TitleRow, status: Status) -> Group {
        item(row(title, status), &viewer(), "2026-10-10").group
    }

    #[test]
    fn titles_are_grouped_by_status_and_airing_state() {
        let anime = |airing: &str, ended: Option<&str>| TitleRow {
            airing_status: Some(airing.into()),
            ended_on: ended.map(Into::into),
            ..title(Media::Anime)
        };
        assert_eq!(group(anime("Currently Airing", None), Status::Watching), Group::Airing);
        assert_eq!(group(anime("Finished Airing", None), Status::Watching), Group::Ended);
        assert_eq!(group(anime("Not yet aired", None), Status::Watching), Group::Upcoming);
        assert_eq!(group(anime("", Some("2026-10-09")), Status::Watching), Group::Ended);
        assert_eq!(group(anime("", None), Status::Watching), Group::Current);
        assert_eq!(group(anime("Currently Airing", None), Status::Stashed), Group::Stash);
        assert_eq!(group(anime("Currently Airing", None), Status::Dropped), Group::Completed);

        let ended_show = TitleRow { ended_on: Some("2026-10-02".into()), ..title(Media::Tv) };
        assert_eq!(group(ended_show, Status::Watching), Group::Current);
        let future = TitleRow { released_on: Some("2026-10-11".into()), ..title(Media::Movie) };
        assert_eq!(group(future, Status::Watching), Group::Upcoming);
        let undated = TitleRow { released_on: None, ..title(Media::Game) };
        assert_eq!(group(undated, Status::Watching), Group::Current);
    }

    #[test]
    fn a_show_tracked_from_a_later_season_uses_that_premiere() {
        let show = TrackedRow {
            timeline_on: Some("2027-01-12".into()),
            season_number: Some(3),
            ..row(title(Media::Tv), Status::Watching)
        };
        let show = item(show, &viewer(), "2026-10-10");
        assert_eq!(show.released_on.as_deref(), Some("2027-01-12"));
        assert_eq!(show.group, Group::Upcoming);
        // Other media only ever have one release date.
        let film = TrackedRow {
            timeline_on: Some("2027-01-12".into()),
            ..row(title(Media::Movie), Status::Watching)
        };
        assert_eq!(item(film, &viewer(), "2026-10-10").released_on.as_deref(), Some("2026-10-01"));
    }

    fn entry(id: i64, group: Group) -> ProgressItem {
        let mut item = item(row(title(Media::Anime), Status::Watching), &viewer(), "2026-10-10");
        item.id = id;
        item.group = group;
        item.added_at = id * DAY;
        item
    }

    fn ids(list: &ProgressList) -> Vec<i64> {
        list.items.iter().map(|item| item.id).collect()
    }

    #[test]
    fn a_show_with_an_episode_today_is_on_the_air() {
        let show = |next: &str| TitleRow {
            meta: format!(r#"{{"nextOn":"{next}"}}"#),
            released_on: Some("2020-01-01".into()),
            ..title(Media::Tv)
        };
        let airs = |next, status| item(row(show(next), status), &viewer(), "2026-10-10").airs_today;
        assert!(airs("2026-10-10", Status::Watching));
        assert!(!airs("2026-10-11", Status::Watching));
        assert!(!airs("2026-10-10", Status::Stashed));
    }

    #[test]
    fn missing_dates_sort_last_in_both_directions() {
        let mut items = vec![entry(1, Group::Ended), entry(2, Group::Ended), entry(3, Group::Ended)];
        items[0].ended_on = Some("2026-09-01".into());
        items[2].ended_on = Some("2026-10-01".into());
        for (direction, expected) in
            [(Direction::Descending, [3, 1, 2]), (Direction::Ascending, [1, 3, 2])]
        {
            sort(&mut items, &Order { field: DateField::Ended, direction }, 0);
            let order: Vec<_> = items.iter().map(|item| item.id).collect();
            assert_eq!(order, expected);
        }
    }

    #[test]
    fn the_current_tab_separates_airing_and_applies_each_limit() {
        let mut settings = ProgressSettings::defaults(Media::Anime);
        settings.limits.airing = 1;
        settings.limits.current = 2;
        let mut late = entry(1, Group::Airing);
        late.next_airing_at = Some(9_000);
        let mut today = entry(2, Group::Airing);
        today.airs_today = true;
        let items = vec![
            late,
            today,
            entry(3, Group::Current),
            entry(4, Group::Ended),
            entry(5, Group::Ended),
            entry(6, Group::Upcoming),
        ];
        let page = arrange(items.clone(), Tab::Current, &settings, 5_000);
        assert_eq!((ids(&page.airing), page.airing.hidden), (vec![2], 1));
        assert_eq!((ids(&page.main), page.main.hidden), (vec![5, 4], 1));
        let page = arrange(items, Tab::Upcoming, &settings, 5_000);
        assert!(page.airing.items.is_empty());
        assert_eq!(ids(&page.main), [6]);
    }
}
