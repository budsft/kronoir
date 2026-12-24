//! Small answers that are worth keeping for a while.

use serde::{Serialize, de::DeserializeOwned};

use crate::{clock::now_ms, db::Db, error::Result};

pub async fn get<T: DeserializeOwned>(db: &Db, key: &str) -> Result<Option<T>> {
    let stored: Option<String> =
        sqlx::query_scalar("SELECT value FROM provider_cache WHERE key = ?1 AND expires_at > ?2")
            .bind(key)
            .bind(now_ms())
            .fetch_optional(&db.read)
            .await?;
    // A value from an older version is fetched again instead of failing.
    Ok(stored.and_then(|stored| serde_json::from_str(&stored).ok()))
}

pub async fn put<T: Serialize>(db: &Db, key: &str, value: &T, lifetime: i64) -> Result<()> {
    let now = now_ms();
    let mut tx = db.write().await?;
    sqlx::query(
        "INSERT INTO provider_cache(key, value, fetched_at, expires_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at,
             expires_at = excluded.expires_at",
    )
    .bind(key)
    .bind(serde_json::to_string(value)?)
    .bind(now)
    .bind(now + lifetime)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}
