//! The first page: what is happening today and the shape of the collection.

use serde::Serialize;

use crate::{
    clock::DAY,
    db::Db,
    domain::media::{Media, Status},
    error::Result,
    progress::{self, Group, ProgressItem, Viewer},
};

const IN_ROTATION: usize = 8;
const COMING_UP: usize = 6;

#[derive(Debug, Default, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct Counts {
    pub planned: i64,
    pub watching: i64,
    pub stashed: i64,
    pub finished: i64,
    pub skipped: i64,
    pub dropped: i64,
    pub total: i64,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct ShelfCounts {
    pub media: Media,
    pub counts: Counts,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    /// The viewer's date.
    pub today: String,
    /// Tracked titles that air or are released today.
    pub on_today: Vec<ProgressItem>,
    /// Started most recently, across every shelf.
    pub in_rotation: Vec<ProgressItem>,
    /// Tracked titles released in the next weeks, soonest first.
    pub coming_up: Vec<ProgressItem>,
    pub shelves: Vec<ShelfCounts>,
}

pub async fn counts(db: &Db) -> Result<Vec<ShelfCounts>> {
    let rows: Vec<(Media, Status, i64)> =
        sqlx::query_as("SELECT media, status, COUNT(*) FROM library GROUP BY media, status")
            .fetch_all(&db.read)
            .await?;
    Ok(Media::ALL
        .iter()
        .map(|media| {
            let mut counts = Counts::default();
            for (_, status, count) in rows.iter().filter(|(row, ..)| row == media) {
                counts.total += count;
                *match status {
                    Status::Planned => &mut counts.planned,
                    Status::Watching => &mut counts.watching,
                    Status::Stashed => &mut counts.stashed,
                    Status::Finished => &mut counts.finished,
                    Status::Skipped => &mut counts.skipped,
                    Status::Dropped => &mut counts.dropped,
                } = *count;
            }
            ShelfCounts { media: *media, counts }
        })
        .collect())
}

pub async fn overview(db: &Db, viewer: &Viewer) -> Result<Overview> {
    let today = viewer.today();
    let mut watching = progress::tracked(db, None, &[Status::Watching], viewer).await?;
    watching.sort_by_key(|item| std::cmp::Reverse(item.started_at.unwrap_or(item.added_at)));

    let on_today = watching
        .iter()
        .filter(|item| item.airs_today || item.released_on.as_ref() == Some(&today))
        .cloned()
        .collect();
    let in_rotation = watching
        .iter()
        .filter(|item| item.group != Group::Upcoming)
        .take(IN_ROTATION)
        .cloned()
        .collect();

    let horizon = Viewer {
        now: jiff::Timestamp::from_millisecond(viewer.now.as_millisecond() + 60 * DAY)
            .unwrap_or(viewer.now),
        zone: viewer.zone.clone(),
    }
    .today();
    let mut coming_up: Vec<_> = watching
        .into_iter()
        .filter(|item| item.released_on.as_ref().is_some_and(|date| *date > today && *date <= horizon))
        .collect();
    coming_up.sort_by(|left, right| left.released_on.cmp(&right.released_on));
    coming_up.truncate(COMING_UP);

    Ok(Overview { today, on_today, in_rotation, coming_up, shelves: counts(db).await? })
}
