//! Which cover of SteamGridDB a tracked game shows instead of IGDB's.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::{
    clock::now_ms,
    db::Db,
    domain::media::Media,
    error::Result,
    providers::steamgriddb::Picture,
    titles::{TitleCard, id_list},
};

/// Where the web app finds the copy of a picture.
fn address(picture_id: i64) -> String {
    format!("/api/covers/pictures/{picture_id}")
}

/// A cover together with its colour.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Cover {
    pub image_url: Option<String>,
    pub tint: Option<String>,
}

/// One of the covers to choose from.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct CoverChoice {
    pub id: i64,
    pub thumb: String,
    pub author: Option<String>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct CoverChoices {
    /// IGDB's own cover.
    pub original: Option<String>,
    /// Best first.
    pub pictures: Vec<CoverChoice>,
    /// The picture that is shown. `None` is IGDB's.
    pub current: Option<i64>,
    /// Whether the owner chose it, or it is just the best.
    pub chosen: bool,
}

/// A game whose cover can be chosen: it is tracked and on Steam.
#[derive(Debug, sqlx::FromRow)]
pub struct Game {
    pub steam_app_id: i64,
    pub original: Option<String>,
    pub picture_id: Option<i64>,
    pub chosen: bool,
}

pub async fn game(db: &Db, id: i64) -> Result<Option<Game>> {
    Ok(sqlx::query_as(
        "SELECT t.steam_app_id, t.image_url AS original, c.picture_id, COALESCE(c.chosen, 0) AS chosen
           FROM library l JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
           LEFT JOIN game_covers c ON c.game_id = l.external_id
          WHERE l.media = 'game' AND l.external_id = ?1 AND l.status <> 'skipped'
            AND t.steam_app_id IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(&db.read)
    .await?)
}

/// The covers that take the place of IGDB's among the given games.
pub async fn shown(db: &Db, ids: &[i64]) -> Result<HashMap<i64, Cover>> {
    let rows: Vec<(i64, i64, Option<String>)> = sqlx::query_as(
        "SELECT c.game_id, c.picture_id, c.tint FROM game_covers c
           JOIN library l ON l.media = 'game' AND l.external_id = c.game_id
          WHERE c.picture_id IS NOT NULL AND l.status <> 'skipped'
            AND c.game_id IN (SELECT value FROM json_each(?1))",
    )
    .bind(id_list(ids))
    .fetch_all(&db.read)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, picture_id, tint)| (id, Cover { image_url: Some(address(picture_id)), tint }))
        .collect())
}

/// Gives the games among some cards the covers they show.
pub async fn dress(db: &Db, cards: impl IntoIterator<Item = &mut TitleCard>) -> Result<()> {
    let games: Vec<&mut TitleCard> =
        cards.into_iter().filter(|card| card.media == Media::Game).collect();
    if games.is_empty() {
        return Ok(());
    }
    let ids: Vec<i64> = games.iter().map(|card| card.id).collect();
    let mut covers = shown(db, &ids).await?;
    for card in games {
        if let Some(cover) = covers.remove(&card.id) {
            (card.image_url, card.tint) = (cover.image_url, cover.tint);
        }
    }
    Ok(())
}

/// A tracked game to look for a cover for.
#[derive(Debug, sqlx::FromRow)]
pub struct Due {
    pub game_id: i64,
    pub steam_app_id: i64,
    pub title: String,
    pub picture_id: Option<i64>,
}

/// The tracked games that were not looked up since an instant, or as another
/// app. What the owner chose stays.
pub(crate) async fn due(db: &Db, since: i64) -> Result<Vec<Due>> {
    Ok(sqlx::query_as(
        "SELECT l.external_id AS game_id, t.steam_app_id, t.title, c.picture_id
           FROM library l JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
           LEFT JOIN game_covers c ON c.game_id = l.external_id
          WHERE l.media = 'game' AND l.status <> 'skipped' AND t.steam_app_id IS NOT NULL
            AND (c.game_id IS NULL
                 OR (c.chosen = 0 AND (c.fetched_at < ?1 OR c.steam_app_id <> t.steam_app_id)))
          ORDER BY c.fetched_at, l.updated_at DESC",
    )
    .bind(since)
    .fetch_all(&db.read)
    .await?)
}

/// What was found for a game, or what its owner decided.
pub(crate) struct Found<'a> {
    pub game_id: i64,
    pub steam_app_id: i64,
    pub picture: Option<&'a Picture>,
    pub tint: Option<String>,
    pub chosen: bool,
}

/// Stores a cover. Only the owner can replace what the owner chose, also if that
/// happened while a refresh was on its way.
pub(crate) async fn store(db: &Db, found: Found<'_>, by_owner: bool) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query(
        "INSERT INTO game_covers(game_id, steam_app_id, picture_id, file, tint, chosen, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(game_id) DO UPDATE SET steam_app_id = excluded.steam_app_id,
             picture_id = excluded.picture_id, file = excluded.file, tint = excluded.tint,
             chosen = excluded.chosen, fetched_at = excluded.fetched_at
          WHERE ?8 OR game_covers.chosen = 0",
    )
    .bind(found.game_id)
    .bind(found.steam_app_id)
    .bind(found.picture.map(|picture| picture.id))
    .bind(found.picture.map(|picture| &picture.file))
    .bind(found.tint)
    .bind(found.chosen)
    .bind(now_ms())
    .bind(by_owner)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// A picture that a game uses, and its name on its host. The number is the stored
/// one, because a file is named after it and the other comes from outside.
pub(crate) async fn stored(db: &Db, picture_id: i64) -> Result<Option<(i64, String)>> {
    Ok(sqlx::query_as("SELECT picture_id, file FROM game_covers WHERE picture_id = ?1")
        .bind(picture_id)
        .fetch_optional(&db.read)
        .await?)
}

/// Every picture that a game uses.
pub(crate) async fn used(db: &Db) -> Result<HashSet<i64>> {
    let used: Vec<i64> =
        sqlx::query_scalar("SELECT picture_id FROM game_covers WHERE picture_id IS NOT NULL")
            .fetch_all(&db.read)
            .await?;
    Ok(used.into_iter().collect())
}
