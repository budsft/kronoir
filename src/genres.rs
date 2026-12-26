//! The genres of shows, as TheTVDB has them. They tell series from the rest.

use std::collections::HashSet;

use crate::{
    clock::{DAY, now_ms},
    db::Db,
    error::Result,
    titles::id_list,
};

/// Genres hardly ever change, but a new show may not have any yet.
const LIFETIME: i64 = 30 * DAY;
const LIFETIME_WITHOUT: i64 = DAY;

/// Which shows, by their id at TMDB, need not be asked about again yet.
pub async fn known(db: &Db, shows: &[i64]) -> Result<HashSet<i64>> {
    let now = now_ms();
    let rows: Vec<i64> = sqlx::query_scalar(
        "SELECT show_id FROM show_genres
          WHERE fetched_at >= CASE genres WHEN '[]' THEN ?3 ELSE ?2 END
            AND show_id IN (SELECT value FROM json_each(?1))",
    )
    .bind(id_list(shows))
    .bind(now - LIFETIME)
    .bind(now - LIFETIME_WITHOUT)
    .fetch_all(&db.read)
    .await?;
    Ok(rows.into_iter().collect())
}

pub async fn store(db: &Db, show: i64, genres: &[String]) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query(
        "INSERT INTO show_genres(show_id, genres, fetched_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(show_id) DO UPDATE SET genres = excluded.genres, fetched_at = excluded.fetched_at",
    )
    .bind(show)
    .bind(serde_json::to_string(genres)?)
    .bind(now_ms())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}
