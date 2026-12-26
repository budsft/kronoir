//! The days on which seasons start, as TheTVDB has them. TMDB's own dates stay
//! in the details of a show and are corrected when they are read.

use std::collections::{HashMap, HashSet};

use crate::{clock::now_ms, db::Db, error::Result, titles::id_list};

/// A show, by its id at TMDB, and the number of one of its seasons.
pub type SeasonKey = (i64, i64);

pub async fn stored(db: &Db, shows: &[i64]) -> Result<HashMap<SeasonKey, String>> {
    let rows: Vec<(i64, i64, String)> = sqlx::query_as(
        "SELECT show_id, season_number, released_on FROM season_premieres
          WHERE released_on IS NOT NULL AND show_id IN (SELECT value FROM json_each(?1))",
    )
    .bind(id_list(shows))
    .fetch_all(&db.read)
    .await?;
    Ok(rows.into_iter().map(|(show, season, released_on)| ((show, season), released_on)).collect())
}

/// Which seasons TheTVDB was asked about since an instant, whatever it said.
pub async fn asked_since(db: &Db, shows: &[i64], since: i64) -> Result<HashSet<SeasonKey>> {
    let rows: Vec<SeasonKey> = sqlx::query_as(
        "SELECT show_id, season_number FROM season_premieres
          WHERE fetched_at >= ?2 AND show_id IN (SELECT value FROM json_each(?1))",
    )
    .bind(id_list(shows))
    .bind(since)
    .fetch_all(&db.read)
    .await?;
    Ok(rows.into_iter().collect())
}

pub async fn store(db: &Db, (show, season): SeasonKey, released_on: Option<&str>) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query(
        "INSERT INTO season_premieres(show_id, season_number, released_on, fetched_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(show_id, season_number) DO UPDATE SET released_on = excluded.released_on,
             fetched_at = excluded.fetched_at",
    )
    .bind(show)
    .bind(season)
    .bind(released_on)
    .bind(now_ms())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}
