//! Stores what Krotrek sends. Sending the same thing twice changes nothing.

use serde::Serialize;
use sqlx::SqliteConnection;

use super::upload::{CatalogUpload, GameRef, Pictures, ProgressUpload};
use crate::{
    clock::now_ms,
    db::Db,
    error::{Error, Result},
};

#[derive(Debug, Default, Serialize)]
pub struct SessionCounts {
    pub inserted: usize,
    pub unchanged: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct Counts {
    pub inserted: usize,
    pub updated: usize,
    pub unchanged: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct ProgressStored {
    pub sessions: SessionCounts,
    pub achievements: Counts,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogStored {
    pub game: GameRef,
    pub provider: String,
    pub language: String,
    pub revision: i64,
    #[serde(flatten)]
    pub counts: Counts,
    pub missing_asset_hashes: Vec<String>,
}

async fn game_id(connection: &mut SqliteConnection, game: &GameRef, now: i64) -> Result<i64> {
    Ok(sqlx::query_scalar(
        "INSERT INTO activity_games(source, source_game_id, created_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(source, source_game_id) DO UPDATE SET source = excluded.source
         RETURNING id",
    )
    .bind(&game.source)
    .bind(&game.source_game_id)
    .bind(now)
    .fetch_one(connection)
    .await?)
}

/// Adds play sessions and unlocks. One conflict refuses the whole request.
pub async fn save_progress(db: &Db, upload: &ProgressUpload) -> Result<ProgressStored> {
    upload.check()?;
    let now = now_ms();
    let mut stored = ProgressStored::default();
    let mut tx = db.write().await?;
    if upload.sessions.is_empty() && upload.achievements.is_empty() {
        return Ok(stored);
    }
    let game = game_id(&mut tx, &upload.game, now).await?;
    for session in &upload.sessions {
        let id = session.session_id.to_string();
        let known: Option<(i64, i64, i64)> = sqlx::query_as(
            "SELECT game_id, duration_seconds, ended_at FROM play_sessions WHERE id = ?1",
        )
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await?;
        match known {
            None => {
                sqlx::query(
                    "INSERT INTO play_sessions(id, game_id, duration_seconds, ended_at, received_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )
                .bind(&id)
                .bind(game)
                .bind(session.duration_seconds)
                .bind(session.ended_at.0)
                .bind(now)
                .execute(&mut *tx)
                .await?;
                stored.sessions.inserted += 1;
            }
            Some(known) if known == (game, session.duration_seconds, session.ended_at.0) => {
                stored.sessions.unchanged += 1;
            }
            Some(_) => {
                return Err(Error::conflict(
                    "session_id_reuse",
                    format!("session {id} is already associated with different data"),
                ));
            }
        }
    }
    let durations: Vec<i64> =
        sqlx::query_scalar("SELECT duration_seconds FROM play_sessions WHERE game_id = ?1")
            .bind(game)
            .fetch_all(&mut *tx)
            .await?;
    if durations.into_iter().try_fold(0_i64, i64::checked_add).is_none() {
        return Err(Error::bad_request(
            "playtime_overflow",
            "total playtime would exceed the signed 64-bit limit",
        ));
    }

    for unlock in &upload.achievements {
        let sent = unlock.unlocked_at.map(|moment| moment.0);
        let known: Option<Option<i64>> = sqlx::query_scalar(
            "SELECT unlocked_at FROM unlocks WHERE game_id = ?1 AND achievement_key = ?2",
        )
        .bind(game)
        .bind(&unlock.achievement_key)
        .fetch_optional(&mut *tx)
        .await?;
        // The earliest known time is the real one; an unknown time never
        // replaces a known one.
        let next = match known {
            Some(Some(known)) => Some(sent.map_or(known, |sent| sent.min(known))),
            _ => sent,
        };
        match known {
            None => stored.achievements.inserted += 1,
            Some(known) if known == next => {
                stored.achievements.unchanged += 1;
                continue;
            }
            Some(_) => stored.achievements.updated += 1,
        }
        sqlx::query(
            "INSERT INTO unlocks(game_id, achievement_key, unlocked_at, first_seen_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(game_id, achievement_key) DO UPDATE SET unlocked_at = excluded.unlocked_at",
        )
        .bind(game)
        .bind(&unlock.achievement_key)
        .bind(next)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(stored)
}

#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
struct Definition {
    title: Option<String>,
    description: Option<String>,
    hidden: bool,
    rarity: Option<f64>,
    locked_asset_hash: Option<String>,
    locked_asset_mime_type: Option<String>,
    locked_asset_source_url: Option<String>,
    unlocked_asset_hash: Option<String>,
    unlocked_asset_mime_type: Option<String>,
    unlocked_asset_source_url: Option<String>,
    unlocked_asset_identifier: Option<String>,
}

/// Decides which revision a catalogue becomes, or refuses an older one.
fn revision(known: Option<&StoredCatalog>, fetched_at: i64, digest: &str) -> Result<i64> {
    let Some(known) = known else { return Ok(0) };
    if fetched_at < known.fetched_at {
        return Err(Error::conflict(
            "stale_catalog",
            "catalog revision is older than the stored revision",
        ));
    }
    let same = known.content_digest == digest;
    if fetched_at == known.fetched_at && !same {
        return Err(Error::conflict(
            "catalog_revision_conflict",
            "catalog revision already exists with different content",
        ));
    }
    Ok(known.revision + i64::from(!same))
}

#[derive(sqlx::FromRow)]
struct StoredCatalog {
    id: i64,
    revision: i64,
    content_digest: String,
    fetched_at: i64,
}

/// Stores what one provider says about a game's achievements.
pub async fn save_catalog(
    db: &Db,
    game: &GameRef,
    language: &str,
    upload: &CatalogUpload,
) -> Result<CatalogStored> {
    upload.check(game, language)?;
    let digest = upload.digest();
    let complete = upload.is_complete();
    let now = now_ms();
    let mut tx = db.write().await?;
    let game_id = game_id(&mut tx, game, now).await?;
    let known: Option<StoredCatalog> = sqlx::query_as(
        "SELECT id, revision, content_digest, fetched_at FROM catalogs
          WHERE game_id = ?1 AND language = ?2 AND provider = ?3",
    )
    .bind(game_id)
    .bind(language)
    .bind(&upload.provider)
    .fetch_optional(&mut *tx)
    .await?;
    let revision = revision(known.as_ref(), upload.fetched_at.0, &digest)?;
    let catalog: i64 = sqlx::query_scalar(
        "INSERT INTO catalogs(game_id, language, provider, fetched_at, complete, content_digest, revision)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(game_id, language, provider) DO UPDATE SET fetched_at = excluded.fetched_at,
             complete = MAX(complete, excluded.complete), content_digest = excluded.content_digest,
             revision = excluded.revision
         RETURNING id",
    )
    .bind(game_id)
    .bind(language)
    .bind(&upload.provider)
    .bind(upload.fetched_at.0)
    .bind(complete)
    .bind(&digest)
    .bind(revision)
    .fetch_one(&mut *tx)
    .await?;
    if complete && known.as_ref().is_some_and(|known| known.revision != revision) {
        // What a complete list leaves out no longer exists.
        debug_assert_eq!(known.map(|known| known.id), Some(catalog));
        sqlx::query("DELETE FROM achievement_definitions WHERE catalog_id = ?1")
            .bind(catalog)
            .execute(&mut *tx)
            .await?;
    }

    let mut counts = Counts::default();
    for definition in &upload.achievements {
        let known: Option<Definition> = sqlx::query_as(
            "SELECT title, description, hidden, rarity, locked_asset_hash, locked_asset_mime_type,
                    locked_asset_source_url, unlocked_asset_hash, unlocked_asset_mime_type,
                    unlocked_asset_source_url, unlocked_asset_identifier
               FROM achievement_definitions WHERE catalog_id = ?1 AND api_name = ?2",
        )
        .bind(catalog)
        .bind(&definition.api_name)
        .fetch_optional(&mut *tx)
        .await?;
        // A partial list only adds; it does not take back what it leaves out.
        let old = known.clone().filter(|_| !complete);
        let keep =
            |new: Option<String>, old: Option<&Option<String>>| new.or_else(|| old.cloned().flatten());
        let old = old.as_ref();
        let pictures: Pictures = definition.pictures();
        let next = Definition {
            title: keep(definition.title.clone(), old.map(|old| &old.title)),
            description: keep(definition.description.clone(), old.map(|old| &old.description)),
            hidden: definition.hidden.or(old.map(|old| old.hidden)).unwrap_or(false),
            rarity: definition.rarity.or(old.and_then(|old| old.rarity)),
            locked_asset_hash: keep(pictures.locked_hash, old.map(|old| &old.locked_asset_hash)),
            locked_asset_mime_type: keep(
                pictures.locked_mime,
                old.map(|old| &old.locked_asset_mime_type),
            ),
            locked_asset_source_url: keep(
                pictures.locked_url,
                old.map(|old| &old.locked_asset_source_url),
            ),
            unlocked_asset_hash: keep(pictures.unlocked_hash, old.map(|old| &old.unlocked_asset_hash)),
            unlocked_asset_mime_type: keep(
                pictures.unlocked_mime,
                old.map(|old| &old.unlocked_asset_mime_type),
            ),
            unlocked_asset_source_url: keep(
                pictures.unlocked_url,
                old.map(|old| &old.unlocked_asset_source_url),
            ),
            unlocked_asset_identifier: keep(
                pictures.unlocked_identifier,
                old.map(|old| &old.unlocked_asset_identifier),
            ),
        };
        match &known {
            None => counts.inserted += 1,
            Some(known) if *known == next => counts.unchanged += 1,
            Some(_) => counts.updated += 1,
        }
        // Written even when unchanged: the upload confirms that the picture
        // is still where it was.
        sqlx::query(
            "INSERT INTO achievement_definitions(catalog_id, api_name, title, description, hidden, rarity,
                 locked_asset_hash, locked_asset_mime_type, locked_asset_source_url, unlocked_asset_hash,
                 unlocked_asset_mime_type, unlocked_asset_source_url, unlocked_asset_identifier,
                 image_source_refreshed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT(catalog_id, api_name) DO UPDATE SET title = excluded.title,
                 description = excluded.description, hidden = excluded.hidden, rarity = excluded.rarity,
                 locked_asset_hash = excluded.locked_asset_hash,
                 locked_asset_mime_type = excluded.locked_asset_mime_type,
                 locked_asset_source_url = excluded.locked_asset_source_url,
                 unlocked_asset_hash = excluded.unlocked_asset_hash,
                 unlocked_asset_mime_type = excluded.unlocked_asset_mime_type,
                 unlocked_asset_source_url = excluded.unlocked_asset_source_url,
                 unlocked_asset_identifier = excluded.unlocked_asset_identifier,
                 image_source_refreshed_at = excluded.image_source_refreshed_at",
        )
        .bind(catalog)
        .bind(&definition.api_name)
        .bind(&next.title)
        .bind(&next.description)
        .bind(next.hidden)
        .bind(next.rarity)
        .bind(&next.locked_asset_hash)
        .bind(&next.locked_asset_mime_type)
        .bind(&next.locked_asset_source_url)
        .bind(&next.unlocked_asset_hash)
        .bind(&next.unlocked_asset_mime_type)
        .bind(&next.unlocked_asset_source_url)
        .bind(&next.unlocked_asset_identifier)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(CatalogStored {
        game: game.clone(),
        provider: upload.provider.clone(),
        language: language.to_owned(),
        revision,
        counts,
        missing_asset_hashes: Vec::new(),
    })
}

/// Every picture a catalogue refers to, with its size if it was uploaded.
pub async fn catalog_assets(
    db: &Db,
    game: &GameRef,
    language: &str,
    provider: &str,
) -> Result<Vec<(String, Option<i64>)>> {
    Ok(sqlx::query_as(
        "WITH wanted(catalog_id) AS (
             SELECT c.id FROM catalogs c JOIN activity_games g ON g.id = c.game_id
              WHERE g.source = ?1 AND g.source_game_id = ?2 AND c.language = ?3 AND c.provider = ?4),
         refs(hash) AS (
             SELECT locked_asset_hash FROM achievement_definitions JOIN wanted USING (catalog_id)
             UNION
             SELECT unlocked_asset_hash FROM achievement_definitions JOIN wanted USING (catalog_id))
         SELECT refs.hash, a.byte_len FROM refs LEFT JOIN assets a ON a.sha256 = refs.hash
          WHERE refs.hash IS NOT NULL ORDER BY refs.hash",
    )
    .bind(&game.source)
    .bind(&game.source_game_id)
    .bind(language)
    .bind(provider)
    .fetch_all(&db.read)
    .await?)
}
