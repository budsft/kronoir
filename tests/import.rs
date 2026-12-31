//! Taking over the databases of the old Kronoir and of Krollect.

mod support;

use std::path::Path;

use axum::http::{Method, StatusCode};
use kronoir::{
    auth::Scope,
    import::{self, Activity},
};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};
use support::Client;

async fn database(path: &Path, script: &str) {
    let options = SqliteConnectOptions::new().filename(path).create_if_missing(true);
    let mut database = SqliteConnection::connect_with(&options).await.unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(script.to_owned())).execute(&mut database).await.unwrap();
    database.close().await.unwrap();
}

/// The tables of the last Kronoir written in TypeScript. Times are seconds.
const KRONOIR: &str = r#"
CREATE TABLE reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, media_type TEXT NOT NULL DEFAULT 'anime',
    external_id INTEGER NOT NULL, rating REAL NOT NULL, liked INTEGER, review_title TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'planned', reviewed_at INTEGER, finished_at INTEGER,
    dropped_at INTEGER, status_started_at INTEGER, added_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE timeline_items (id INTEGER PRIMARY KEY AUTOINCREMENT, media_type TEXT NOT NULL DEFAULT 'anime',
    media_category TEXT, external_id INTEGER NOT NULL, title TEXT NOT NULL, image_url TEXT, aired_at INTEGER,
    ended_at INTEGER, airing_status TEXT, broadcast_day TEXT, broadcast_time TEXT, broadcast_timezone TEXT,
    format TEXT, episodes INTEGER, source_url TEXT, created_at INTEGER NOT NULL);
CREATE TABLE game_tracking_metadata (external_id INTEGER PRIMARY KEY, title TEXT NOT NULL, image_url TEXT,
    released_at INTEGER, source_url TEXT, storefronts TEXT NOT NULL, steam_app_id INTEGER,
    steam_app_ids TEXT NOT NULL, captured_at INTEGER NOT NULL);
CREATE TABLE app_settings (key TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);

INSERT INTO reviews(media_type, external_id, rating, liked, body, status, reviewed_at, finished_at, status_started_at, added_at, updated_at) VALUES
    ('anime', 1, 0, NULL, '', 'watching', NULL, NULL, 1795000200, 1795000100, 1795000200),
    ('anime', 2, 4.5, 1, ' Quiet and strange. ', 'finished', 1796000500, 1796000400, 1795000200, 1795000100, 1796000500),
    ('tv', 3, 0, NULL, '', 'stashed', NULL, NULL, 1795000200, 1795000100, 1795000200),
    ('game', 4, 0, NULL, '', 'watching', NULL, NULL, 1795000200, 1795000100, 1795000200),
    ('movie', 5, 0, 0, '', 'dropped', 1796000500, NULL, NULL, 1795000100, 1796000500),
    -- Not started and never reviewed: the same as no entry at all.
    ('game', 6, 0, NULL, '', 'planned', NULL, NULL, NULL, 1795000100, 1795000200),
    ('book', 7, 0, NULL, '', 'watching', NULL, NULL, NULL, 1795000100, 1795000200);
INSERT INTO timeline_items(media_type, media_category, external_id, title, image_url, aired_at, ended_at, airing_status, broadcast_day, broadcast_time, broadcast_timezone, format, episodes, source_url, created_at) VALUES
    ('anime', NULL, 1, 'Weekly', 'https://cdn.example/1.jpg', 1790812800, NULL, 'Currently Airing', 'Thursdays', '21:30', 'Asia/Tokyo', 'TV', 12, 'https://myanimelist.net/anime/1', 1),
    ('anime', NULL, 2, 'The Film', NULL, 1790812800, 1790812800, 'Finished Airing', NULL, NULL, NULL, 'Movie', 1, NULL, 1),
    ('tv', 'tv-documentary', 3, 'Deep Water', NULL, 1790812800, NULL, NULL, NULL, NULL, NULL, 'TV', NULL, NULL, 1);
INSERT INTO game_tracking_metadata VALUES (4, 'Harbour', NULL, 1791504000, 'https://www.igdb.com/games/harbour', '["nintendo"]', NULL, '[]', 1);
INSERT INTO app_settings VALUES
    ('shelf', '{"enabledMedia":["anime","tv"],"steamReviewFilter":true,"steamReviewMinimum":300,
        "addedTimelineYears":[{"mediaType":"anime","year":2026,"seasons":["Fall"],"months":[]},{"mediaType":"tv","year":2026,"seasons":[],"months":[11,12]}]}', 1),
    ('global', '{"theme":"plum-light","ratingLogos":{"imdb":{"kind":"url","url":"/local.svg","circularBackground":true}},"customArtworkAcknowledged":true}', 1);
"#;

#[tokio::test]
async fn the_old_kronoir_is_taken_over_once() {
    let mut client = Client::signed_in().await;
    client.patch("/api/settings", json!({ "timeline": { "steamMinimum": 50 } })).await;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("kronoir.db");
    database(&path, KRONOIR).await;

    let shelf = import::kronoir(&client.app, &path).await.unwrap();
    assert_eq!((shelf.titles, shelf.reviews, shelf.periods), (5, 2, 3));
    // A book, and a picture that only the old server had.
    assert_eq!(shelf.left_out.len(), 2, "{:?}", shelf.left_out);

    let current = client.get("/api/progress/anime?tab=current").await.json;
    let weekly = &current["airing"]["items"][0];
    assert_eq!(
        (weekly["title"].as_str(), weekly["releasedOn"].as_str()),
        (Some("Weekly"), Some("2026-10-01"))
    );
    assert_eq!(weekly["startedAt"], 1_795_000_200_000_i64);
    assert!(weekly["nextAiringAt"].is_i64());
    let film = client.get("/api/titles/anime/2").await.json;
    assert_eq!(film["card"]["category"], "anime-movie");
    let review = &film["entry"]["review"];
    assert_eq!((review["rating"].as_f64(), review["liked"].as_bool()), (Some(4.5), Some(true)));
    assert_eq!(review["impression"], "Quiet and strange.");
    let stash = client.get("/api/progress/tv?tab=stash").await.json;
    assert_eq!(stash["main"]["items"][0]["title"], "Deep Water");
    let harbour = client.get("/api/titles/game/4").await.json;
    assert_eq!(harbour["card"]["category"], "nintendo");
    // Without a name until its provider is asked.
    let dropped = client.get("/api/progress/movie?tab=completed").await.json;
    assert_eq!(dropped["main"]["items"][0]["title"], "Movies 5");

    let settings = client.get("/api/settings").await.json;
    assert_eq!(settings["theme"], "paper");
    assert_eq!(settings["shelves"]["tv"]["enabled"], true);
    assert_eq!(settings["timeline"]["steamMinimumEnabled"], true);
    // What was set here stays.
    assert_eq!(settings["timeline"]["steamMinimum"], 50);
    let added = client.get("/api/timeline/tv").await.json;
    assert_eq!(added, json!([{ "year": 2026, "period": 12 }, { "year": 2026, "period": 11 }]));
    // Whatever was only known in part is read as soon as the scheduler starts.
    let jobs = client.get("/api/jobs").await.json;
    let anime = jobs["jobs"].as_array().unwrap().iter().find(|job| job["id"] == "anime").unwrap();
    assert!(anime["nextRunAt"].as_i64().unwrap() <= kronoir::clock::now_ms());

    // What changed since is left alone by a second import.
    client.put("/api/library/anime/1/status", json!({ "from": "watching", "to": "finished" })).await;
    client.patch("/api/settings", json!({ "theme": "noir" })).await;
    let again = import::kronoir(&client.app, &path).await.unwrap();
    assert_eq!((again.titles, again.periods, again.settings), (0, 0, 0));
    assert_eq!(client.get("/api/titles/anime/1").await.json["card"]["status"], "finished");
    assert_eq!(client.get("/api/settings").await.json["theme"], "noir");
}

/// The tables of Krollect. Times are milliseconds.
const KROLLECT: &str = r#"
CREATE TABLE games (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, source_game_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, UNIQUE (source, source_game_id));
CREATE TABLE sessions (id TEXT PRIMARY KEY NOT NULL, game_id INTEGER NOT NULL, duration_seconds INTEGER NOT NULL,
    ended_at INTEGER NOT NULL, received_at INTEGER NOT NULL);
CREATE TABLE unlocks (game_id INTEGER NOT NULL, achievement_key TEXT NOT NULL, unlocked_at INTEGER,
    first_seen_at INTEGER NOT NULL, PRIMARY KEY (game_id, achievement_key));
CREATE TABLE catalogs (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, language TEXT NOT NULL,
    provider TEXT NOT NULL, fetched_at INTEGER NOT NULL, complete INTEGER NOT NULL, content_digest TEXT NOT NULL,
    revision INTEGER NOT NULL, UNIQUE (game_id, language, provider));
CREATE TABLE achievement_definitions (catalog_id INTEGER NOT NULL, api_name TEXT NOT NULL, title TEXT,
    description TEXT, hidden INTEGER NOT NULL DEFAULT 0, rarity REAL, locked_asset_hash TEXT,
    locked_asset_mime_type TEXT, unlocked_asset_hash TEXT, unlocked_asset_mime_type TEXT,
    locked_asset_source_url TEXT, unlocked_asset_source_url TEXT, unlocked_asset_identifier TEXT,
    image_source_refreshed_at INTEGER, PRIMARY KEY (catalog_id, api_name));
CREATE TABLE achievement_image_sources (game_id INTEGER NOT NULL, language TEXT NOT NULL, api_name TEXT NOT NULL,
    identifier TEXT, source_url TEXT, refreshed_at INTEGER NOT NULL, PRIMARY KEY (game_id, language, api_name));
CREATE TABLE assets (sha256 TEXT PRIMARY KEY NOT NULL, mime_type TEXT NOT NULL, byte_len INTEGER NOT NULL,
    created_at INTEGER NOT NULL);

INSERT INTO games VALUES (7, 'steam', '620', 1795500002000), (9, 'steam', '440', 1795500002000);
INSERT INTO sessions VALUES
    ('00000000-0000-4000-8000-000000000001', 7, 3600, 1795500003000, 1795500004000),
    ('00000000-0000-4000-8000-000000000002', 9, 60, 1795500003000, 1795500004000);
INSERT INTO unlocks VALUES (7, 'ACH.ONE', 1795500001000, 1795500002000);
INSERT INTO catalogs VALUES (3, 7, 'english', 'official_steam', 1795500002000, 1, 'digest', 2);
INSERT INTO achievement_definitions(catalog_id, api_name, title, hidden, rarity) VALUES
    (3, 'ACH.ONE', 'First', 0, 41.5), (3, 'ACH.TWO', 'Second', 1, 3.2);
INSERT INTO achievement_image_sources VALUES (7, 'english', 'ACH.ONE', 'a.jpg', 'https://example.com/a.jpg', 1);
"#;

#[tokio::test]
async fn krollect_is_taken_over_with_pictures_and_tokens() {
    let mut client = Client::signed_in().await;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("krollect.db");
    let picture = [b"\x89PNG\r\n\x1a\n".as_slice(), b"picture"].concat();
    let hash = hex::encode(Sha256::digest(&picture));
    let lost = "0".repeat(64);
    let assets = format!(
        "INSERT INTO assets VALUES ('{hash}', 'image/png', {}, 1), ('{lost}', 'image/png', 10, 1);",
        picture.len()
    );
    database(&path, &format!("{KROLLECT}{assets}")).await;
    let folder = dir.path().join("assets");
    std::fs::create_dir_all(folder.join(&hash[..2])).unwrap();
    std::fs::write(folder.join(&hash[..2]).join(&hash), &picture).unwrap();

    // Krotrek may have sent something here already, under other ids.
    sqlx::query("INSERT INTO activity_games(source, source_game_id, created_at) VALUES ('steam', '999', 1), ('steam', '620', 1)")
        .execute(client.app.db.writer())
        .await
        .unwrap();
    let fingerprint = hex::encode(Sha256::digest(b"krotrek-token"));
    let tokens = || {
        [
            (Scope::Ingest, vec![fingerprint.clone(), String::new()]),
            (Scope::Read, vec![]),
            (Scope::Admin, vec![]),
        ]
    };
    let first = import::krollect(&client.app, &path, &folder, tokens()).await.unwrap();
    let expected =
        Activity { sessions: 2, unlocks: 1, achievements: 2, pictures: 1, lost_pictures: 1, tokens: 1 };
    assert_eq!(first, expected);

    let activity = client.get("/api/activity/620").await.json;
    assert_eq!(activity["summary"]["playtimeSeconds"], 3600);
    // Only what is unlocked is counted, and nothing is said about a hidden one.
    assert_eq!(activity["rarities"], json!([41.5]));
    assert_eq!(
        (&activity["next"][0]["key"], &activity["next"][0]["title"]),
        (&json!("ACH.TWO"), &json!(null))
    );
    let unlocked = client.get("/api/activity/620/achievements?state=unlocked").await.json;
    assert_eq!(unlocked["items"][0]["title"], "First");
    // The token Krotrek already has is accepted.
    let bearer = [("authorization", "Bearer krotrek-token")];
    let missing = json!({ "hashes": [hash, lost] });
    let asked = client.send(Method::POST, "/api/v1/assets/missing", Some(missing), &bearer).await;
    assert_eq!((asked.status, &asked.json["missingAssetHashes"]), (StatusCode::OK, &json!([lost])));

    let again = import::krollect(&client.app, &path, &folder, tokens()).await.unwrap();
    assert_eq!(again, Activity { pictures: 1, lost_pictures: 1, ..Activity::default() });
}

#[tokio::test]
async fn other_files_are_refused_and_left_alone() {
    let client = Client::start().await;
    let dir = tempfile::tempdir().unwrap();
    let message = async |path: &Path| match import::kronoir(&client.app, path).await {
        Err(error) => error.to_string(),
        Ok(shelf) => panic!("{shelf:?}"),
    };
    assert!(message(&dir.path().join("none.db")).await.ends_with("does not exist"));
    assert!(!dir.path().join("none.db").exists());
    let text = dir.path().join("notes.txt");
    std::fs::write(&text, "not a database, but long enough to look at").unwrap();
    assert!(message(&text).await.contains("as a database"));
    let other = dir.path().join("krollect.db");
    database(&other, KROLLECT).await;
    assert!(message(&other).await.ends_with("is not a database of Kronoir"));
    let older = dir.path().join("older.db");
    let (tables, _) = KRONOIR.split_once("INSERT").unwrap();
    database(&older, &tables.replace("dropped_at INTEGER,", "")).await;
    assert!(message(&older).await.contains("start the last version of Kronoir once"));
}
