//! Provider metadata for titles, kept apart from what the owner did with them.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite, SqliteConnection};

use crate::{
    activity::ActivitySummary,
    db::Db,
    details::Detail,
    domain::media::{Category, Media, Origin, Status},
    error::Result,
    steam_reviews::SteamSummary,
};

/// Fields only some media have. Missing ones are left out of the stored JSON,
/// so a sparse listing never erases what a detailed one knew.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Meta {
    /// Community score out of 10.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub votes: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub synopsis: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub genres: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub themes: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub demographics: Vec<String>,
    /// MyAnimeList's audience rating, e.g. "R - 17+ (violence & profanity)".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audience: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<Origin>,
    /// Studio, network, director or developer. `None` until a provider said.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credits: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub platforms: Vec<String>,
    /// Every Steam app a game may be, best match first.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub steam_app_ids: Vec<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imdb_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tvdb_id: Option<i64>,
    /// When a show's next episode airs, if that is known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_on: Option<String>,
}

impl Meta {
    /// Both IMDb and TheTVDB have the show, and it is on a channel. TMDB alone
    /// also has clips, single broadcasts and private projects. Votes would not
    /// tell them from a series that has yet to start, because it has none.
    pub fn is_established(&self) -> bool {
        self.imdb_id.is_some()
            && self.tvdb_id.is_some()
            && self.credits.as_ref().is_some_and(|channels| !channels.is_empty())
    }
}

/// A title as a provider described it.
#[derive(Debug, Clone, PartialEq)]
pub struct Title {
    pub media: Media,
    pub external_id: i64,
    pub title: String,
    pub original_title: Option<String>,
    pub image_url: Option<String>,
    pub source_url: Option<String>,
    pub format: Option<String>,
    pub category: Category,
    pub released_on: Option<String>,
    pub ended_on: Option<String>,
    pub airing_status: Option<String>,
    pub broadcast_day: Option<String>,
    pub broadcast_time: Option<String>,
    pub broadcast_timezone: Option<String>,
    pub episodes: Option<i64>,
    pub steam_app_id: Option<i64>,
    pub meta: Meta,
}

impl Title {
    pub fn new(media: Media, external_id: i64, title: impl Into<String>, category: Category) -> Self {
        Self {
            media,
            external_id,
            title: title.into(),
            category,
            original_title: None,
            image_url: None,
            source_url: None,
            format: None,
            released_on: None,
            ended_on: None,
            airing_status: None,
            broadcast_day: None,
            broadcast_time: None,
            broadcast_timezone: None,
            episodes: None,
            steam_app_id: None,
            meta: Meta::default(),
        }
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct TitleRow {
    pub media: Media,
    pub external_id: i64,
    pub title: String,
    pub original_title: Option<String>,
    pub image_url: Option<String>,
    pub source_url: Option<String>,
    pub format: Option<String>,
    pub category: Category,
    pub released_on: Option<String>,
    pub ended_on: Option<String>,
    pub airing_status: Option<String>,
    pub broadcast_day: Option<String>,
    pub broadcast_time: Option<String>,
    pub broadcast_timezone: Option<String>,
    pub episodes: Option<i64>,
    pub steam_app_id: Option<i64>,
    pub meta: String,
    pub tint: Option<String>,
}

impl From<TitleRow> for Title {
    fn from(row: TitleRow) -> Self {
        Self {
            meta: row.meta(),
            media: row.media,
            external_id: row.external_id,
            title: row.title,
            original_title: row.original_title,
            image_url: row.image_url,
            source_url: row.source_url,
            format: row.format,
            category: row.category,
            released_on: row.released_on,
            ended_on: row.ended_on,
            airing_status: row.airing_status,
            broadcast_day: row.broadcast_day,
            broadcast_time: row.broadcast_time,
            broadcast_timezone: row.broadcast_timezone,
            episodes: row.episodes,
            steam_app_id: row.steam_app_id,
        }
    }
}

pub const TITLE_COLUMNS: &str = "t.media, t.external_id, t.title, t.original_title, t.image_url, \
    t.source_url, t.format, t.category, t.released_on, t.ended_on, t.airing_status, \
    t.broadcast_day, t.broadcast_time, t.broadcast_timezone, t.episodes, t.steam_app_id, \
    t.meta, t.tint";

impl TitleRow {
    pub fn meta(&self) -> Meta {
        serde_json::from_str(&self.meta).unwrap_or_default()
    }

    /// Steam apps to look up activity and reviews for, best match first.
    pub fn steam_candidates(&self) -> Vec<i64> {
        let mut ids: Vec<i64> = self.steam_app_id.into_iter().collect();
        for id in self.meta().steam_app_ids {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        ids
    }
}

/// A title as the timeline, search and title pages show it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct TitleCard {
    pub media: Media,
    pub id: i64,
    pub title: String,
    pub original_title: Option<String>,
    pub image_url: Option<String>,
    pub source_url: Option<String>,
    pub format: Option<String>,
    pub category: Category,
    /// ISO date. On a TV timeline this is the season premiere.
    pub released_on: Option<String>,
    pub season_number: Option<i64>,
    pub ended_on: Option<String>,
    pub airing_status: Option<String>,
    pub episodes: Option<i64>,
    pub score: Option<f64>,
    pub votes: Option<i64>,
    pub synopsis: Option<String>,
    pub genres: Vec<String>,
    pub themes: Vec<String>,
    pub demographics: Vec<String>,
    pub audience: Option<String>,
    pub origin: Option<Origin>,
    pub credits: Vec<String>,
    pub platforms: Vec<String>,
    pub steam: Option<SteamSummary>,
    pub activity: Option<ActivitySummary>,
    pub tint: Option<String>,
    pub status: Status,
}

impl TitleCard {
    pub fn new(row: TitleRow, status: Status) -> Self {
        let meta = row.meta();
        Self {
            media: row.media,
            id: row.external_id,
            title: row.title,
            original_title: row.original_title,
            image_url: row.image_url,
            source_url: row.source_url,
            format: row.format,
            category: row.category,
            released_on: row.released_on,
            season_number: None,
            ended_on: row.ended_on,
            airing_status: row.airing_status,
            episodes: row.episodes,
            score: meta.score,
            votes: meta.votes,
            synopsis: meta.synopsis,
            genres: meta.genres,
            themes: meta.themes,
            demographics: meta.demographics,
            audience: meta.audience,
            origin: meta.origin,
            credits: meta.credits.unwrap_or_default(),
            platforms: meta.platforms,
            steam: None,
            activity: None,
            tint: row.tint,
            status,
        }
    }
}

/// Adds or refreshes titles. Empty fields keep what was known before.
pub async fn upsert(connection: &mut SqliteConnection, titles: &[Title], now: i64) -> Result<()> {
    for title in titles {
        sqlx::query(
            "INSERT INTO titles(media, external_id, title, original_title, image_url, source_url, format,
                 category, released_on, ended_on, airing_status, broadcast_day, broadcast_time,
                 broadcast_timezone, episodes, steam_app_id, meta, refreshed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
             ON CONFLICT(media, external_id) DO UPDATE SET
                 title = excluded.title,
                 original_title = COALESCE(excluded.original_title, original_title),
                 image_url = COALESCE(excluded.image_url, image_url),
                 source_url = COALESCE(excluded.source_url, source_url),
                 format = COALESCE(excluded.format, format),
                 category = excluded.category,
                 released_on = COALESCE(excluded.released_on, released_on),
                 ended_on = COALESCE(excluded.ended_on, ended_on),
                 airing_status = COALESCE(excluded.airing_status, airing_status),
                 broadcast_day = COALESCE(excluded.broadcast_day, broadcast_day),
                 broadcast_time = COALESCE(excluded.broadcast_time, broadcast_time),
                 broadcast_timezone = COALESCE(excluded.broadcast_timezone, broadcast_timezone),
                 episodes = COALESCE(excluded.episodes, episodes),
                 steam_app_id = COALESCE(excluded.steam_app_id, steam_app_id),
                 meta = json_patch(meta, excluded.meta),
                 refreshed_at = excluded.refreshed_at",
        )
        .bind(title.media)
        .bind(title.external_id)
        .bind(&title.title)
        .bind(&title.original_title)
        .bind(&title.image_url)
        .bind(&title.source_url)
        .bind(&title.format)
        .bind(title.category)
        .bind(&title.released_on)
        .bind(&title.ended_on)
        .bind(&title.airing_status)
        .bind(&title.broadcast_day)
        .bind(&title.broadcast_time)
        .bind(&title.broadcast_timezone)
        .bind(title.episodes)
        .bind(title.steam_app_id)
        .bind(serde_json::to_string(&title.meta)?)
        .bind(now)
        .execute(&mut *connection)
        .await?;
    }
    Ok(())
}

pub async fn find(db: &Db, media: Media, id: i64) -> Result<Option<TitleRow>> {
    let query =
        format!("SELECT {TITLE_COLUMNS} FROM titles t WHERE t.media = ?1 AND t.external_id = ?2");
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(query)).bind(media).bind(id).fetch_optional(&db.read).await?)
}

/// The game that is an app on Steam. One in the library goes first, and then the
/// one that has it as its best match.
pub async fn of_steam_app(db: &Db, app_id: i64) -> Result<Option<i64>> {
    Ok(sqlx::query_scalar(
        "SELECT t.external_id FROM titles t
           LEFT JOIN library l ON l.media = t.media AND l.external_id = t.external_id
          WHERE t.media = 'game' AND (t.steam_app_id = ?1
                OR ?1 IN (SELECT value FROM json_each(t.meta, '$.steamAppIds')))
          ORDER BY COALESCE(l.status, 'planned') IN ('planned', 'skipped'), t.steam_app_id IS NOT ?1,
                   t.external_id
          LIMIT 1",
    )
    .bind(app_id)
    .fetch_optional(&db.read)
    .await?)
}

/// Ids as one JSON parameter, for `IN (SELECT value FROM json_each(?))`.
pub(crate) fn id_list(ids: &[i64]) -> String {
    serde_json::to_string(ids).unwrap_or_else(|_| "[]".into())
}

pub async fn store_detail(
    connection: &mut SqliteConnection,
    media: Media,
    id: i64,
    detail: &Detail,
    now: i64,
) -> Result<()> {
    sqlx::query("UPDATE titles SET detail = ?3, detail_at = ?4 WHERE media = ?1 AND external_id = ?2")
        .bind(media)
        .bind(id)
        .bind(serde_json::to_string(detail)?)
        .bind(now)
        .execute(connection)
        .await?;
    Ok(())
}

/// Stored titles together with their details; titles without any are absent.
pub async fn details(db: &Db, media: Media, ids: &[i64]) -> Result<Vec<(Title, Detail)>> {
    let query = format!(
        "SELECT {TITLE_COLUMNS} FROM titles t WHERE t.media = ?1 AND t.detail IS NOT NULL
            AND t.external_id IN (SELECT value FROM json_each(?2))"
    );
    let rows: Vec<TitleRow> = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(media)
        .bind(id_list(ids))
        .fetch_all(&db.read)
        .await?;
    let stored: HashMap<i64, String> = sqlx::query_as(
        "SELECT external_id, detail FROM titles WHERE media = ?1 AND detail IS NOT NULL
            AND external_id IN (SELECT value FROM json_each(?2))",
    )
    .bind(media)
    .bind(id_list(ids))
    .fetch_all(&db.read)
    .await?
    .into_iter()
    .collect();
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let detail = serde_json::from_str(stored.get(&row.external_id)?).ok()?;
            Some((Title::from(row), detail))
        })
        .collect())
}

/// Which of the titles have details newer than an instant.
pub async fn detailed_since(db: &Db, media: Media, ids: &[i64], since: i64) -> Result<HashSet<i64>> {
    let known: Vec<i64> = sqlx::query_scalar(
        "SELECT external_id FROM titles WHERE media = ?1 AND detail_at >= ?3
            AND external_id IN (SELECT value FROM json_each(?2))",
    )
    .bind(media)
    .bind(id_list(ids))
    .bind(since)
    .fetch_all(&db.read)
    .await?;
    Ok(known.into_iter().collect())
}

/// What a refresh of a title may change that matters to its followers.
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct AiringState {
    external_id: i64,
    released_on: Option<String>,
    ended_on: Option<String>,
    airing_status: Option<String>,
    episodes: Option<i64>,
}

pub async fn airing_state(db: &Db, media: Media, ids: &[i64]) -> Result<HashMap<i64, AiringState>> {
    let states: Vec<AiringState> = sqlx::query_as(
        "SELECT external_id, released_on, ended_on, airing_status, episodes FROM titles
          WHERE media = ?1 AND external_id IN (SELECT value FROM json_each(?2))",
    )
    .bind(media)
    .bind(id_list(ids))
    .fetch_all(&db.read)
    .await?;
    Ok(states.into_iter().map(|state| (state.external_id, state)).collect())
}

/// Notes that a provider was asked about these titles, whatever it said.
pub async fn mark_refreshed(
    connection: &mut SqliteConnection,
    media: Media,
    ids: &[i64],
    now: i64,
) -> Result<()> {
    sqlx::query(
        "UPDATE titles SET refreshed_at = ?1
          WHERE media = ?2 AND external_id IN (SELECT value FROM json_each(?3))",
    )
    .bind(now)
    .bind(media)
    .bind(id_list(ids))
    .execute(connection)
    .await?;
    Ok(())
}

/// Titles whose cover colour is unknown or belongs to an older cover.
pub async fn untinted(db: &Db, media: Media, ids: &[i64]) -> Result<Vec<(i64, String)>> {
    Ok(sqlx::query_as(
        "SELECT external_id, image_url FROM titles
          WHERE media = ?1 AND image_url IS NOT NULL AND tint_source IS NOT image_url
            AND external_id IN (SELECT value FROM json_each(?2))",
    )
    .bind(media)
    .bind(id_list(ids))
    .fetch_all(&db.read)
    .await?)
}

/// The Steam apps whose reviews are worth counting for the given games. One
/// count of a skipped game is enough to tell whether it is little known.
pub async fn steam_apps_to_count(db: &Db, ids: &[i64]) -> Result<Vec<i64>> {
    Ok(sqlx::query_scalar(
        "SELECT DISTINCT t.steam_app_id FROM titles t
           LEFT JOIN library l ON l.media = t.media AND l.external_id = t.external_id
          WHERE t.media = 'game' AND t.steam_app_id IS NOT NULL
            AND t.external_id IN (SELECT value FROM json_each(?1))
            AND (l.status IS NOT 'skipped' OR t.steam_app_id NOT IN (SELECT steam_app_id FROM steam_reviews))",
    )
    .bind(id_list(ids))
    .fetch_all(&db.read)
    .await?)
}

/// Puts the apps that turned out to be the game itself first.
pub async fn set_steam_apps(db: &Db, id: i64, app_ids: &[i64]) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query(
        "UPDATE titles SET steam_app_id = ?2, meta = json_set(meta, '$.steamAppIds', json(?3))
          WHERE media = 'game' AND external_id = ?1",
    )
    .bind(id)
    .bind(app_ids.first())
    .bind(id_list(app_ids))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Statuses of the given titles. Titles that are not in the library are absent.
pub async fn statuses(db: &Db, media: Media, ids: &[i64]) -> Result<HashMap<i64, Status>> {
    let mut found = HashMap::with_capacity(ids.len());
    for chunk in ids.chunks(500) {
        let mut query =
            QueryBuilder::<Sqlite>::new("SELECT external_id, status FROM library WHERE media = ");
        query.push_bind(media).push(" AND external_id IN (");
        let mut list = query.separated(", ");
        for id in chunk {
            list.push_bind(*id);
        }
        query.push(")");
        let rows: Vec<(i64, Status)> = query.build_query_as().fetch_all(&db.read).await?;
        found.extend(rows);
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sparse_updates_keep_known_details() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("test.db")).await.unwrap();
        let mut detailed = Title::new(Media::Tv, 7, "The Quiet Hour", Category::TvSeries);
        detailed.ended_on = Some("2026-11-02".into());
        detailed.meta.credits = Some(vec!["Northlight".into()]);
        detailed.meta.score = Some(7.1);
        let mut sparse = Title::new(Media::Tv, 7, "The Quiet Hour (2026)", Category::TvSeries);
        sparse.meta.score = Some(7.4);

        let mut tx = db.write().await.unwrap();
        upsert(&mut tx, &[detailed], 1).await.unwrap();
        upsert(&mut tx, &[sparse], 2).await.unwrap();
        tx.commit().await.unwrap();

        let row = find(&db, Media::Tv, 7).await.unwrap().unwrap();
        assert_eq!(row.title, "The Quiet Hour (2026)");
        assert_eq!(row.ended_on.as_deref(), Some("2026-11-02"));
        assert_eq!(row.meta().score, Some(7.4));
        assert_eq!(row.meta().credits, Some(vec!["Northlight".to_owned()]));
        assert!(find(&db, Media::Movie, 7).await.unwrap().is_none());
    }
}
