//! Everything a title page shows beyond the card.

use serde::{Deserialize, Serialize};

use crate::{
    activity,
    clock::now_ms,
    covers,
    db::Db,
    domain::media::{Media, Status, premiere_date},
    error::{Error, Result},
    library::{Library, LibraryEntry},
    premieres,
    steam_reviews::{self, SteamExact},
    titles::{self, TitleCard},
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Trailer {
    pub title: String,
    pub youtube_id: String,
    pub kind: Option<String>,
}

/// How MyAnimeList members have the title on their lists.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Audience {
    pub watching: i64,
    pub completed: i64,
    pub on_hold: i64,
    pub dropped: i64,
    pub planned: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Season {
    pub number: i64,
    pub released_on: String,
}

/// Provider facts that only the title page needs. Fields that do not apply to
/// a medium stay empty.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(default, rename_all = "camelCase")]
pub struct Detail {
    pub tagline: Option<String>,
    pub story: Option<String>,
    pub background: Option<String>,
    pub trailers: Vec<Trailer>,
    /// Other names of the title, best known first.
    pub also_known_as: Vec<String>,

    pub studios: Vec<String>,
    pub producers: Vec<String>,
    pub networks: Vec<String>,
    pub creators: Vec<String>,
    pub directors: Vec<String>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,

    /// What it was adapted from, such as "Manga".
    pub source: Option<String>,
    pub broadcast: Option<String>,
    pub runtime_minutes: Option<i64>,
    pub certification: Option<String>,
    pub collection: Option<String>,
    pub countries: Vec<String>,
    pub languages: Vec<String>,
    pub budget: Option<i64>,
    pub revenue: Option<i64>,
    pub season_count: Option<i64>,
    pub seasons: Vec<Season>,

    pub rank: Option<i64>,
    pub popularity_rank: Option<i64>,
    pub members: Option<i64>,
    pub favorites: Option<i64>,
    pub audience: Option<Audience>,

    pub game_modes: Vec<String>,
    pub perspectives: Vec<String>,
}

/// A score from outside the title's own provider.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct ExternalRating {
    pub source: crate::domain::settings::RatingSource,
    /// As the source writes it, such as "8.1" or "94".
    pub value: String,
    /// What the value is out of: 10 or 100.
    pub scale: i64,
    pub votes: Option<i64>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct TitlePage {
    pub card: TitleCard,
    pub detail: Option<Detail>,
    pub detail_at: Option<i64>,
    /// Newer details are being fetched; an event follows when they arrive.
    pub refreshing: bool,
    pub entry: Option<LibraryEntry>,
    pub external_ratings: Vec<ExternalRating>,
    pub steam_exact: Option<SteamExact>,
    pub imdb_id: Option<String>,
    /// The show at TheTVDB, if that is where dates of its seasons come from.
    pub tvdb_id: Option<i64>,
    /// The owner can choose another cover.
    pub cover_choices: bool,
}

/// Reads a title page from what is stored. `None` if the title is unknown.
pub async fn stored(db: &Db, library: &Library, media: Media, id: i64) -> Result<Option<TitlePage>> {
    let Some(row) = titles::find(db, media, id).await? else { return Ok(None) };
    let (detail, detail_at): (Option<String>, Option<i64>) =
        sqlx::query_as("SELECT detail, detail_at FROM titles WHERE media = ?1 AND external_id = ?2")
            .bind(media)
            .bind(id)
            .fetch_one(&db.read)
            .await?;
    let entry = library.entry(media, id).await?;
    let candidates = row.steam_candidates();
    let meta = row.meta();
    let imdb_id = meta.imdb_id;
    // A document from an older version is refetched instead of failing.
    let mut detail: Option<Detail> = detail.and_then(|stored| serde_json::from_str(&stored).ok());
    let mut tvdb_id = None;
    let mut card = TitleCard::new(row, entry.as_ref().map_or(Status::Planned, |entry| entry.status));
    if media == Media::Tv
        && let Some(detail) = &mut detail
    {
        let premieres = premieres::stored(db, &[id]).await?;
        tvdb_id = meta.tvdb_id.filter(|_| !premieres.is_empty());
        for season in &mut detail.seasons {
            let exact = premieres.get(&(id, season.number)).map(String::as_str);
            let released_on = premiere_date(&season.released_on, exact);
            // A show starts with its first season.
            if season.number == 1 && card.released_on.as_ref() == Some(&season.released_on) {
                card.released_on = Some(released_on.clone());
            }
            season.released_on = released_on;
        }
    }
    let mut steam_exact = None;
    if media == Media::Game {
        if let Some(app_id) = candidates.first() {
            card.steam = steam_reviews::summaries(db, &[*app_id]).await?.remove(app_id);
            steam_exact = steam_reviews::exact(db, *app_id).await?;
        }
        card.activity = activity::attach(db, &[(id, candidates)]).await?.remove(&id);
        covers::dress(db, [&mut card]).await?;
    }
    Ok(Some(TitlePage {
        card,
        detail,
        detail_at,
        refreshing: false,
        entry,
        external_ratings: match &imdb_id {
            Some(imdb_id) => external_ratings(db, imdb_id).await?,
            None => Vec::new(),
        },
        steam_exact,
        imdb_id,
        tvdb_id,
        cover_choices: false,
    }))
}

pub async fn external_ratings(db: &Db, imdb_id: &str) -> Result<Vec<ExternalRating>> {
    let stored: Option<String> =
        sqlx::query_scalar("SELECT ratings FROM external_ratings WHERE imdb_id = ?1")
            .bind(imdb_id)
            .fetch_optional(&db.read)
            .await?;
    Ok(stored.and_then(|stored| serde_json::from_str(&stored).ok()).unwrap_or_default())
}

pub(crate) async fn ratings_at(db: &Db, imdb_id: &str) -> Result<Option<i64>> {
    Ok(sqlx::query_scalar("SELECT fetched_at FROM external_ratings WHERE imdb_id = ?1")
        .bind(imdb_id)
        .fetch_optional(&db.read)
        .await?)
}

pub(crate) async fn store_ratings(db: &Db, imdb_id: &str, ratings: &[ExternalRating]) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query(
        "INSERT INTO external_ratings(imdb_id, ratings, fetched_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(imdb_id) DO UPDATE SET ratings = excluded.ratings, fetched_at = excluded.fetched_at",
    )
    .bind(imdb_id)
    .bind(serde_json::to_string(ratings)?)
    .bind(now_ms())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

pub fn unknown_title() -> Error {
    Error::not_found("unknown_title", "that title could not be found")
}
