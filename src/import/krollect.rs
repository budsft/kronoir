//! Play sessions, unlocks, achievements and their pictures from Krollect.

use std::path::Path;

use sqlx::{Connection, SqliteConnection};

use super::{is_closed, open, outdated, refused};
use crate::{
    auth::Scope,
    error::{Error, Result},
    state::App,
};

const PROGRAM: &str = "Krollect";

/// What was taken over from Krollect.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Activity {
    pub sessions: usize,
    pub unlocks: usize,
    pub achievements: usize,
    pub pictures: usize,
    /// Listed, but missing or damaged. Krotrek uploads them again.
    pub lost_pictures: usize,
    pub tokens: usize,
}

/// SHA-256 fingerprints of tokens that stay valid, by what they allow.
pub type Fingerprints = [(Scope, Vec<String>); 3];

/// Copies from the attached database `old`. Both number their games on their
/// own, so `moved` says which is which.
async fn copy(new: &mut SqliteConnection) -> Result<Activity, sqlx::Error> {
    let mut tx = new.begin_with("BEGIN IMMEDIATE").await?;
    let run = async |tx: &mut SqliteConnection, query: &'static str| {
        sqlx::query(query).execute(tx).await.map(|done| done.rows_affected() as usize)
    };
    run(
        &mut tx,
        "INSERT INTO activity_games(source, source_game_id, created_at)
         SELECT source, source_game_id, created_at FROM old.games WHERE true ON CONFLICT DO NOTHING",
    )
    .await?;
    run(
        &mut tx,
        "CREATE TEMP TABLE moved AS SELECT was.id AS old_id, game.id AS new_id FROM old.games was
           JOIN main.activity_games game ON game.source = was.source AND game.source_game_id = was.source_game_id",
    )
    .await?;
    let sessions = run(
        &mut tx,
        "INSERT INTO play_sessions(id, game_id, duration_seconds, ended_at, received_at)
         SELECT id, new_id, duration_seconds, ended_at, received_at
           FROM old.sessions JOIN moved ON old_id = game_id WHERE true ON CONFLICT DO NOTHING",
    )
    .await?;
    let unlocks = run(
        &mut tx,
        "INSERT INTO main.unlocks(game_id, achievement_key, unlocked_at, first_seen_at)
         SELECT new_id, achievement_key, unlocked_at, first_seen_at
           FROM old.unlocks JOIN moved ON old_id = game_id WHERE true ON CONFLICT DO NOTHING",
    )
    .await?;
    // A list Krotrek has sent here already is newer, so it stays as it is.
    run(
        &mut tx,
        "INSERT INTO main.catalogs(game_id, language, provider, fetched_at, complete, content_digest, revision)
         SELECT new_id, language, provider, fetched_at, complete, content_digest, revision
           FROM old.catalogs JOIN moved ON old_id = game_id WHERE true ON CONFLICT DO NOTHING",
    )
    .await?;
    let achievements = run(
        &mut tx,
        "INSERT INTO main.achievement_definitions(catalog_id, api_name, title, description, hidden, rarity,
             locked_asset_hash, locked_asset_mime_type, locked_asset_source_url, unlocked_asset_hash,
             unlocked_asset_mime_type, unlocked_asset_source_url, unlocked_asset_identifier,
             image_source_refreshed_at)
         SELECT list.id, d.api_name, d.title, d.description, d.hidden, d.rarity,
                d.locked_asset_hash, d.locked_asset_mime_type, d.locked_asset_source_url, d.unlocked_asset_hash,
                d.unlocked_asset_mime_type, d.unlocked_asset_source_url, d.unlocked_asset_identifier,
                d.image_source_refreshed_at
           FROM old.achievement_definitions d
           JOIN old.catalogs was ON was.id = d.catalog_id
           JOIN moved ON old_id = was.game_id
           JOIN main.catalogs list ON list.game_id = new_id AND list.language = was.language
                AND list.provider = was.provider AND list.content_digest = was.content_digest
          WHERE true ON CONFLICT DO NOTHING",
    )
    .await?;
    run(
        &mut tx,
        "INSERT INTO main.achievement_image_sources(game_id, language, api_name, identifier, source_url, refreshed_at)
         SELECT new_id, language, api_name, identifier, source_url, refreshed_at
           FROM old.achievement_image_sources JOIN moved ON old_id = game_id WHERE true ON CONFLICT DO NOTHING",
    )
    .await?;
    run(&mut tx, "DROP TABLE temp.moved").await?;
    tx.commit().await?;
    Ok(Activity { sessions, unlocks, achievements, ..Activity::default() })
}

/// Lends the old database to the new one while `copy` runs.
async fn copy_from(app: &App, path: &Path) -> Result<Activity> {
    let unreadable = |_| refused(path, "could not be read");
    let mut address = std::fs::canonicalize(path)
        .map_err(|_| ())
        .and_then(url::Url::from_file_path)
        .map_err(unreadable)?;
    address.set_query(Some(if is_closed(path) { "mode=ro&immutable=1" } else { "mode=ro" }));
    let mut new = app.db.writer().acquire().await?;
    sqlx::query("ATTACH DATABASE ?1 AS old").bind(address.as_str()).execute(&mut *new).await?;
    let copied = copy(&mut new).await;
    sqlx::query("DETACH DATABASE old").execute(&mut *new).await?;
    copied.map_err(outdated(PROGRAM))
}

/// Copies every picture whose content is what its name says.
async fn pictures(app: &App, old: &mut SqliteConnection, folder: &Path) -> Result<(usize, usize)> {
    let listed: Vec<(String, String)> =
        sqlx::query_as("SELECT sha256, mime_type FROM assets").fetch_all(old).await?;
    let (mut copied, mut lost) = (0, 0);
    for (hash, mime) in listed {
        let bytes = match hash.get(..2) {
            Some(group) => tokio::fs::read(folder.join(group).join(&hash)).await.ok(),
            None => None,
        };
        match bytes {
            Some(bytes) if app.assets.store(&hash, &mime, &bytes).await.is_ok() => copied += 1,
            _ => lost += 1,
        }
    }
    Ok((copied, lost))
}

/// Takes over a database of Krollect. `folder` holds its pictures.
pub async fn krollect(
    app: &App,
    path: &Path,
    folder: &Path,
    fingerprints: Fingerprints,
) -> Result<Activity> {
    let tables = ["games", "sessions", "unlocks", "catalogs", "assets"];
    let mut old = open(path, PROGRAM, &tables).await?;
    let mut activity = copy_from(app, path).await?;
    (activity.pictures, activity.lost_pictures) = pictures(app, &mut old, folder).await?;
    for (scope, fingerprints) in fingerprints {
        for fingerprint in fingerprints.iter().filter(|fingerprint| !fingerprint.trim().is_empty()) {
            match app.tokens.adopt("Krotrek, from Krollect", scope, fingerprint).await {
                Ok(_) => activity.tokens += 1,
                // Taken over by an earlier import.
                Err(Error::Conflict { .. }) => {}
                Err(error) => return Err(error),
            }
        }
    }
    Ok(activity)
}
