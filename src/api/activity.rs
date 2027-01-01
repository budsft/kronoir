//! Play activity for the web app.

use axum::{
    Json,
    extract::{Path, Query, State},
    response::Response,
};
use serde::{Deserialize, Serialize};

use super::extract::Zone;
use crate::{
    activity::{
        self, ActivitySummary,
        read::{self, Achievement, Lock, Order},
        upload::GameRef,
    },
    auth::Owner,
    error::{Error, Result},
    state::AppState,
};

const PAGE: usize = 48;

/// How many locked achievements come along, enough to fill the case in the dialog
/// of a game that has just begun.
const NEXT: usize = 16;

/// Play time on one of the viewer's calendar days.
#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct PlayDay {
    date: String,
    seconds: i64,
    /// Sessions that touched this day.
    sessions: i64,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct GameActivity {
    summary: ActivitySummary,
    sessions: usize,
    /// Days with play time, oldest first.
    days: Vec<PlayDay>,
    /// How many players have each unlocked achievement, in percent.
    rarities: Vec<Option<f64>>,
    /// Locked achievements that the most players have, and hidden ones last.
    next: Vec<AchievementCard>,
}

/// Shares every session out over the days it touched.
fn play_days(spans: &[(i64, i64)], zone: &jiff::tz::TimeZone) -> Vec<PlayDay> {
    let mut days: Vec<PlayDay> = Vec::new();
    let mut add = |date: String, millis: i64| {
        // Overlapping sessions of two devices can step back a day.
        let day = match days.iter_mut().rev().take(3).position(|day| day.date == date) {
            Some(back) => {
                let index = days.len() - 1 - back;
                &mut days[index]
            }
            None => {
                days.push(PlayDay { date, seconds: 0, sessions: 0 });
                days.last_mut().expect("just added")
            }
        };
        day.seconds += millis;
        day.sessions += 1;
    };
    for (start, end) in spans {
        let mut from = *start;
        loop {
            let Ok(instant) = jiff::Timestamp::from_millisecond(from) else { break };
            let date = instant.to_zoned_datetime(zone.clone()).date();
            let midnight = date
                .tomorrow()
                .and_then(|next| next.to_zoned_datetime(zone.clone()))
                .map_or(i64::MAX, |next| next.timestamp().as_millisecond());
            let until = midnight.min(*end);
            add(date.to_string(), until - from);
            if until >= *end {
                break;
            }
            from = until;
        }
    }
    for day in &mut days {
        day.seconds /= 1000;
    }
    days.sort_by(|left, right| left.date.cmp(&right.date));
    days
}

pub async fn activity(
    State(app): State<AppState>,
    _owner: Owner,
    Zone(zone): Zone,
    Path(app_id): Path<i64>,
) -> Result<Json<GameActivity>> {
    let summary = activity::summaries(&app.db, &[app_id])
        .await?
        .remove(&app_id)
        .ok_or_else(|| Error::not_found("no_activity", "this game has no play activity"))?;
    let game = GameRef::steam(app_id);
    let spans = read::session_spans(&app.db, &game).await?;
    let language = read::language(&app.db, &game).await?;
    let achievements = read::overview(&app.db, &game, &language, NEXT).await?;
    Ok(Json(GameActivity {
        summary,
        sessions: spans.len(),
        days: play_days(&spans, &zone),
        rarities: achievements.rarities,
        next: achievements.next.into_iter().map(Into::into).collect(),
    }))
}

/// An achievement as it may be shown: a hidden one keeps its secret until it
/// is unlocked.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct AchievementCard {
    key: String,
    title: Option<String>,
    description: Option<String>,
    secret: bool,
    rarity: Option<f64>,
    unlocked: bool,
    unlocked_at: Option<i64>,
    has_image: bool,
}

impl From<Achievement> for AchievementCard {
    fn from(achievement: Achievement) -> Self {
        let secret = achievement.hidden && !achievement.unlocked;
        Self {
            title: achievement.title.filter(|_| !secret),
            description: achievement.description.filter(|_| !secret),
            secret,
            rarity: achievement.rarity,
            unlocked: achievement.unlocked,
            unlocked_at: achievement.unlocked_at,
            has_image: achievement.image_available && !secret,
            key: achievement.api_name,
        }
    }
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct AchievementPage {
    items: Vec<AchievementCard>,
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct AchievementQuery {
    state: Lock,
    cursor: Option<String>,
}

pub async fn achievements(
    State(app): State<AppState>,
    _owner: Owner,
    Path(app_id): Path<i64>,
    Query(query): Query<AchievementQuery>,
) -> Result<Json<AchievementPage>> {
    let game = GameRef::steam(app_id);
    let language = read::language(&app.db, &game).await?;
    let cursor = query.cursor.as_deref();
    let order = match query.state {
        Lock::Unlocked => Order::Latest,
        Lock::Locked => Order::Easiest,
    };
    let page = read::achievement_page(&app.db, &game, &language, order, PAGE, cursor).await?;
    Ok(Json(AchievementPage {
        items: page.achievements.into_iter().map(Into::into).collect(),
        next_cursor: page.next_cursor,
    }))
}

#[derive(Deserialize)]
pub struct ImageQuery {
    key: String,
}

pub async fn achievement_image(
    State(app): State<AppState>,
    _owner: Owner,
    Path(app_id): Path<i64>,
    Query(query): Query<ImageQuery>,
) -> Result<Response> {
    let game = GameRef::steam(app_id);
    let language = read::language(&app.db, &game).await?;
    Ok(super::v1::picture(app.images.picture(&game, &language, &query.key).await?))
}

#[cfg(test)]
mod tests {
    use jiff::tz::TimeZone;

    use super::*;

    fn at(text: &str) -> i64 {
        text.parse::<jiff::Timestamp>().unwrap().as_millisecond()
    }

    #[test]
    fn a_session_over_midnight_counts_on_both_days() {
        let spans = [
            (at("2026-10-01T22:30:00Z"), at("2026-10-02T00:30:00Z")),
            (at("2026-10-02T10:00:00Z"), at("2026-10-02T11:00:00Z")),
            // Started and ended in the same second.
            (at("2026-10-05T12:00:00Z"), at("2026-10-05T12:00:00Z")),
        ];
        let read = |zone: &str| {
            play_days(&spans, &TimeZone::get(zone).unwrap())
                .into_iter()
                .map(|day| (day.date, day.seconds, day.sessions))
                .collect::<Vec<_>>()
        };
        let day = |date: &str, seconds, sessions| (date.to_owned(), seconds, sessions);
        assert_eq!(
            read("UTC"),
            [day("2026-10-01", 5400, 1), day("2026-10-02", 1800 + 3600, 2), day("2026-10-05", 0, 1)]
        );
        // In Tokyo all of it was on the next day.
        assert_eq!(read("Asia/Tokyo")[0], day("2026-10-02", 7200 + 3600, 2));
    }
}
