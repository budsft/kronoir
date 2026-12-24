//! Titles, reviews, opened timelines and settings of the old Kronoir.

use std::{collections::HashMap, path::Path};

use serde_json::Value;
use sqlx::SqliteConnection;

use super::{open, outdated, settings};
use crate::{
    clock::{SECOND, date_from_seconds, now_ms},
    domain::{
        media::{Category, Media, Status},
        settings::Settings,
    },
    error::Result,
    jobs::{JobId, run_soon},
    state::App,
    titles::{self, Title},
};

const PROGRAM: &str = "Kronoir";
/// Titles stored this way are refreshed as soon as anything looks at them.
const NEVER_REFRESHED: i64 = 0;

/// What was taken over from the old Kronoir.
#[derive(Debug, Default)]
pub struct Shelf {
    pub titles: usize,
    pub reviews: usize,
    pub periods: usize,
    /// Single values that were changed.
    pub settings: usize,
    /// What could not be taken over, in words.
    pub left_out: Vec<String>,
}

#[derive(sqlx::FromRow)]
struct Entry {
    media_type: String,
    external_id: i64,
    status: String,
    rating: f64,
    liked: Option<i64>,
    body: String,
    added_at: i64,
    updated_at: i64,
    status_started_at: Option<i64>,
    finished_at: Option<i64>,
    dropped_at: Option<i64>,
    reviewed_at: Option<i64>,
}

impl Entry {
    fn is_reviewed(&self) -> bool {
        self.rating > 0.0 || self.liked.is_some() || !self.body.trim().is_empty()
    }
}

#[derive(sqlx::FromRow)]
struct Item {
    media_type: String,
    external_id: i64,
    media_category: Option<String>,
    title: String,
    image_url: Option<String>,
    source_url: Option<String>,
    format: Option<String>,
    aired_at: Option<i64>,
    ended_at: Option<i64>,
    airing_status: Option<String>,
    broadcast_day: Option<String>,
    broadcast_time: Option<String>,
    broadcast_timezone: Option<String>,
    episodes: Option<i64>,
}

impl Item {
    fn into_title(self, media: Media) -> Title {
        let is_film = self.format.as_deref().is_some_and(|format| format.eq_ignore_ascii_case("movie"));
        let category = match (media, self.media_category.as_deref()) {
            (Media::Anime, _) if is_film => Category::AnimeMovie,
            (Media::Tv, Some("tv-documentary")) => Category::TvDocumentary,
            (Media::Tv, Some("tv-etc")) => Category::TvOther,
            _ => media.categories()[0],
        };
        Title {
            image_url: self.image_url,
            source_url: self.source_url,
            format: self.format,
            released_on: self.aired_at.and_then(date_from_seconds),
            ended_on: self.ended_at.and_then(date_from_seconds),
            airing_status: self.airing_status,
            broadcast_day: self.broadcast_day,
            broadcast_time: self.broadcast_time,
            broadcast_timezone: self.broadcast_timezone,
            episodes: self.episodes,
            ..Title::new(media, self.external_id, self.title, category)
        }
    }
}

#[derive(sqlx::FromRow)]
struct Game {
    external_id: i64,
    title: String,
    image_url: Option<String>,
    source_url: Option<String>,
    released_at: Option<i64>,
    storefronts: String,
    steam_app_id: Option<i64>,
    steam_app_ids: String,
}

impl Game {
    fn into_title(self) -> Title {
        let stores: Vec<String> = serde_json::from_str(&self.storefronts).unwrap_or_default();
        let category = stores.iter().find_map(|store| store.parse().ok()).unwrap_or(Category::Steam);
        let mut title = Title {
            image_url: self.image_url,
            source_url: self.source_url,
            released_on: self.released_at.and_then(date_from_seconds),
            steam_app_id: self.steam_app_id,
            ..Title::new(Media::Game, self.external_id, self.title, category)
        };
        title.meta.steam_app_ids = serde_json::from_str(&self.steam_app_ids).unwrap_or_default();
        title
    }
}

/// What the old database knew about its titles.
async fn known_titles(old: &mut SqliteConnection) -> Result<HashMap<(Media, i64), Title>> {
    let items: Vec<Item> = sqlx::query_as(
        "SELECT media_type, external_id, media_category, title, image_url, source_url, format, aired_at,
                ended_at, airing_status, broadcast_day, broadcast_time, broadcast_timezone, episodes
           FROM timeline_items ORDER BY id",
    )
    .fetch_all(&mut *old)
    .await
    .map_err(outdated(PROGRAM))?;
    let games: Vec<Game> = sqlx::query_as(
        "SELECT external_id, title, image_url, source_url, released_at, storefronts, steam_app_id, steam_app_ids
           FROM game_tracking_metadata",
    )
    .fetch_all(&mut *old)
    .await
    .map_err(outdated(PROGRAM))?;
    let items = items.into_iter().filter_map(|item| {
        let media: Media = item.media_type.parse().ok()?;
        Some(((media, item.external_id), item.into_title(media)))
    });
    let games = games.into_iter().map(|game| ((Media::Game, game.external_id), game.into_title()));
    Ok(items.chain(games).collect())
}

pub async fn kronoir(app: &App, path: &Path) -> Result<Shelf> {
    let tables = ["reviews", "timeline_items", "game_tracking_metadata", "app_settings"];
    let mut old = open(path, PROGRAM, &tables).await?;
    let mut shelf = Shelf::default();
    let entries: Vec<Entry> = sqlx::query_as(
        "SELECT media_type, external_id, status, rating, liked, body, added_at, updated_at,
                status_started_at, finished_at, dropped_at, reviewed_at
           FROM reviews ORDER BY id",
    )
    .fetch_all(&mut old)
    .await
    .map_err(outdated(PROGRAM))?;
    let mut known = known_titles(&mut old).await?;
    let stored: Vec<(String, String)> =
        sqlx::query_as("SELECT key, payload FROM app_settings").fetch_all(&mut old).await?;
    let document = |key: &str| -> Value {
        let payload = stored.iter().find(|(name, _)| name == key).map(|(_, payload)| payload);
        payload.and_then(|payload| serde_json::from_str(payload).ok()).unwrap_or(Value::Null)
    };
    let (own, global) = (document("shelf"), document("global"));

    let mut tx = app.db.write().await?;
    for entry in entries {
        let (Ok(media), Ok(status)) =
            (entry.media_type.parse::<Media>(), entry.status.parse::<Status>())
        else {
            shelf.left_out.push(format!(
                "{} {} with the status {:?}",
                entry.media_type, entry.external_id, entry.status
            ));
            continue;
        };
        // "Not started" is what every title without an entry is.
        if status == Status::Planned && !entry.is_reviewed() {
            continue;
        }
        let title = known.remove(&(media, entry.external_id)).unwrap_or_else(|| {
            let name = format!("{} {}", media.label(), entry.external_id);
            Title::new(media, entry.external_id, name, media.categories()[0])
        });
        let timeline_on = title.released_on.clone();
        if titles::find(&app.db, media, entry.external_id).await?.is_none() {
            titles::upsert(&mut tx, &[title], NEVER_REFRESHED).await?;
        }
        let milliseconds = |seconds: Option<i64>| seconds.map(|seconds| seconds * SECOND);
        let added = sqlx::query(
            "INSERT INTO library(media, external_id, status, timeline_on, added_at, started_at, finished_at,
                 dropped_at, liked, rating, impression, reviewed_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(media, external_id) DO NOTHING",
        )
        .bind(media)
        .bind(entry.external_id)
        .bind(status)
        .bind(timeline_on)
        .bind(entry.added_at * SECOND)
        .bind(milliseconds(entry.status_started_at))
        .bind(milliseconds(entry.finished_at))
        .bind(milliseconds(entry.dropped_at))
        .bind(entry.liked.map(|liked| liked != 0))
        .bind(entry.rating.clamp(0.0, 5.0))
        .bind(entry.body.trim())
        .bind(milliseconds(entry.reviewed_at))
        .bind(entry.updated_at * SECOND)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        if added > 0 {
            shelf.titles += 1;
            shelf.reviews += usize::from(entry.is_reviewed());
        }
    }
    for period in settings::periods(&own) {
        shelf.periods += sqlx::query(
            "INSERT INTO shelf_windows(media, year, period, added_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT DO NOTHING",
        )
        .bind(period.media)
        .bind(period.year)
        .bind(period.number)
        .bind(now_ms())
        .execute(&mut *tx)
        .await?
        .rows_affected() as usize;
    }
    tx.commit().await?;

    let (translated, not_translated) = settings::translate(&own, &global);
    shelf.left_out.extend(not_translated);
    let before = serde_json::to_value(app.settings.load().await?)?;
    let filled = settings::fill_in(
        before.clone(),
        &serde_json::to_value(Settings::default())?,
        &serde_json::to_value(translated)?,
    );
    let after = serde_json::to_value(app.settings.patch(&filled).await?)?;
    shelf.settings = settings::differences(&before, &after);
    let readers =
        [JobId::Anime, JobId::Shows, JobId::Movies, JobId::Games, JobId::Timelines, JobId::Scores];
    run_soon(&app.db, &readers).await?;
    Ok(shelf)
}
