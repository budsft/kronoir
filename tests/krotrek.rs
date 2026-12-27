//! The API Krotrek uses, held to the behaviour of Krollect 0.1.5: this is
//! Krollect's own test suite, run against Kronoir.

mod support;

use std::time::Duration;

use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use kronoir::{api, auth::Scope, config::Endpoints, state::AppState};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use uuid::Uuid;
use wiremock::{Mock, MockServer, ResponseTemplate, matchers::path};

struct Server {
    router: Router,
    app: AppState,
    _dir: tempfile::TempDir,
}

struct Answer {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    bytes: Vec<u8>,
    json: Value,
}

impl Server {
    async fn start() -> Self {
        Self::with(Endpoints::local("http://127.0.0.1:9")).await
    }

    async fn with(endpoints: Endpoints) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let config = kronoir::config::Config { endpoints, ..support::test_config(&dir) };
        let app = kronoir::state::App::new(config).await.unwrap();
        for (secret, scope) in
            [("ingest-token", Scope::Ingest), ("read-token", Scope::Read), ("admin-token", Scope::Admin)]
        {
            app.tokens.adopt(secret, scope, &hash(secret.as_bytes())).await.unwrap();
        }
        Self { router: api::router(app.clone()), app, _dir: dir }
    }

    async fn send(&self, request: Request<Body>) -> Answer {
        let response = self.router.clone().oneshot(request).await.unwrap();
        let (status, headers) = (response.status(), response.headers().clone());
        let bytes = response.into_body().collect().await.unwrap().to_bytes().to_vec();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        Answer { status, headers, bytes, json }
    }

    fn request(method: Method, path: &str, authorization: &str) -> axum::http::request::Builder {
        Request::builder()
            .method(method)
            .uri(path)
            .header(header::AUTHORIZATION, authorization)
            .header(header::CONTENT_TYPE, "application/json")
    }

    async fn upload(&self, method: Method, path: &str, body: &Value) -> Answer {
        self.send(
            Self::request(method, path, "Bearer ingest-token")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
    }

    async fn sync(&self, body: &Value) -> Answer {
        self.upload(Method::POST, "/api/v1/sync/progress", body).await
    }

    async fn catalog(&self, body: &Value) -> Answer {
        self.upload(Method::PUT, "/api/v1/games/steam/480/catalogs/english", body).await
    }

    async fn asset(&self, image: &[u8]) -> StatusCode {
        let request = Request::builder()
            .method(Method::PUT)
            .uri(format!("/api/v1/assets/{}", hash(image)))
            .header(header::AUTHORIZATION, "Bearer ingest-token")
            .header(header::CONTENT_TYPE, "image/png");
        self.send(request.body(Body::from(image.to_vec())).unwrap()).await.status
    }

    async fn read(&self, path: &str) -> Answer {
        self.send(Self::request(Method::GET, path, "Bearer read-token").body(Body::empty()).unwrap())
            .await
    }

    async fn lookup(&self, authorization: &str, body: Value) -> Answer {
        let request = Self::request(Method::POST, "/api/v1/games/summaries", authorization);
        self.send(request.body(Body::from(body.to_string())).unwrap()).await
    }
}

fn hash(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn progress(app: &str, sessions: Value, achievements: Value) -> Value {
    json!({ "source": "steam", "sourceGameId": app, "sessions": sessions, "achievements": achievements })
}

fn names(page: &Value) -> Vec<&str> {
    page["achievements"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["apiName"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn readiness_checks_database_and_asset_storage_without_authentication() {
    let server = Server::start().await;
    let ready = || Request::builder().uri("/health/ready").body(Body::empty()).unwrap();
    let answer = server.send(ready()).await;
    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(answer.json, json!({ "status": "ok", "database": "ok", "assets": "ok" }));
    let live = Request::builder().uri("/health/live").body(Body::empty()).unwrap();
    assert_eq!(server.send(live).await.json, json!({ "status": "ok" }));

    std::fs::remove_dir(server.app.assets.root()).unwrap();
    assert_eq!(server.send(ready()).await.status, StatusCode::INTERNAL_SERVER_ERROR);
    std::fs::create_dir(server.app.assets.root()).unwrap();
    assert_eq!(server.send(ready()).await.status, StatusCode::OK);
    server.app.db.read.close().await;
    assert_eq!(server.send(ready()).await.status, StatusCode::INTERNAL_SERVER_ERROR);
}

#[tokio::test]
async fn the_api_description_covers_the_contract() {
    let server = Server::start().await;
    let request = Request::builder().uri("/openapi.json").body(Body::empty()).unwrap();
    let document = server.send(request).await.json;
    let game = "/api/v1/games/{source}/{sourceGameId}";
    for path in [
        "/api/v1/sync/progress".to_owned(),
        format!("{game}/catalogs/{{language}}"),
        "/api/v1/assets/missing".to_owned(),
        "/api/v1/assets/{sha256}".to_owned(),
        "/api/v1/games".to_owned(),
        "/api/v1/games/summaries".to_owned(),
        game.to_owned(),
        format!("{game}/progress"),
        format!("{game}/sessions"),
        format!("{game}/achievements"),
        format!("{game}/achievement-image"),
    ] {
        assert!(document["paths"].get(&path).is_some(), "{path} is missing");
    }
    let unlocked = "/components/schemas/AchievementStatus/properties/unlocked/type";
    assert_eq!(document.pointer(unlocked).unwrap(), "boolean");
    assert_eq!(document["info"]["version"], env!("CARGO_PKG_VERSION"));
}

/// What Krotrek sends to test its connection.
#[tokio::test]
async fn krotreks_connection_test_succeeds() {
    let server = Server::start().await;
    let answer = server.upload(Method::POST, "/api/v1/assets/missing", &json!({ "hashes": [] })).await;
    assert_eq!((answer.status, answer.json), (StatusCode::OK, json!({ "missingAssetHashes": [] })));
}

#[tokio::test]
async fn batch_game_summaries_are_authenticated_validated_and_ordered() {
    let server = Server::start().await;
    for (app, seconds) in [("480", 30), ("620", 45)] {
        let session = json!([{ "sessionId": Uuid::new_v4(), "durationSeconds": seconds, "endedAt": "2026-09-19T00:00:00Z" }]);
        assert_eq!(server.sync(&progress(app, session, json!([]))).await.status, StatusCode::OK);
    }
    let game = |id: &str| json!({ "source": "steam", "sourceGameId": id });
    let wanted = json!({ "games": [game("620"), game("999"), game("480"), game("620")] });
    let answer = server.lookup("Bearer read-token", wanted.clone()).await;
    assert_eq!(answer.status, StatusCode::OK);
    let games = answer.json["games"].as_array().unwrap();
    assert_eq!(games.len(), 2);
    assert_eq!(
        (&games[0]["sourceGameId"], &games[0]["totalPlaytimeSeconds"]),
        (&json!("620"), &json!(45))
    );
    assert_eq!(
        (&games[1]["sourceGameId"], &games[1]["totalPlaytimeSeconds"]),
        (&json!("480"), &json!(30))
    );

    assert_eq!(server.lookup("Bearer ingest-token", wanted).await.status, StatusCode::FORBIDDEN);
    let many: Vec<_> = (1..=101).map(|id| game(&id.to_string())).collect();
    assert_eq!(
        server.lookup("Bearer read-token", json!({ "games": many })).await.status,
        StatusCode::BAD_REQUEST
    );
    let padded = json!({ "games": [game("0480")] });
    assert_eq!(server.lookup("Bearer read-token", padded).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn progress_is_idempotent_and_conflicts_roll_back() {
    let server = Server::start().await;
    let id = Uuid::new_v4();
    let session = |id: Uuid, seconds: i64, day: u8| json!({ "sessionId": id, "durationSeconds": seconds, "endedAt": format!("2026-09-{day}T00:00:00Z") });
    let first = progress(
        "480",
        json!([session(id, 30, 19)]),
        json!([{ "achievementKey": "A", "unlockedAt": "2026-09-18T00:00:00Z" }]),
    );
    let answer = server.sync(&first).await;
    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(
        (&answer.json["sessions"]["inserted"], &answer.json["achievements"]["inserted"]),
        (&json!(1), &json!(1))
    );
    let again = server.sync(&first).await.json;
    assert_eq!(
        (&again["sessions"]["unchanged"], &again["achievements"]["unchanged"]),
        (&json!(1), &json!(1))
    );

    let conflicting = progress(
        "480",
        json!([session(Uuid::new_v4(), 99, 20), session(id, 31, 19)]),
        json!([{ "achievementKey": "B", "unlockedAt": null }]),
    );
    assert_eq!(server.sync(&conflicting).await.status, StatusCode::CONFLICT);
    let games = server.read("/api/v1/games").await.json;
    assert_eq!(games["games"][0]["unlockedAchievementCount"], 1);
    assert_eq!(games["games"][0]["totalPlaytimeSeconds"], 30);
    let sessions = server.read("/api/v1/games/steam/480/sessions").await.json;
    assert_eq!(sessions["sessions"].as_array().unwrap().len(), 1);
    let elsewhere = progress("620", json!([session(id, 30, 19)]), json!([]));
    assert_eq!(server.sync(&elsewhere).await.status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn concurrent_duplicate_progress_is_serialized_without_busy_errors() {
    let server = std::sync::Arc::new(Server::start().await);
    let body = progress(
        "480",
        json!([{ "sessionId": Uuid::new_v4(), "durationSeconds": 17, "endedAt": "2026-09-19T14:00:00Z" }]),
        json!([{ "achievementKey": "CONCURRENT", "unlockedAt": null }]),
    );
    let mut uploads = tokio::task::JoinSet::new();
    for _ in 0..32 {
        let (server, body) = (server.clone(), body.clone());
        uploads.spawn(async move { server.sync(&body).await });
    }
    let (mut inserted, mut unchanged) = (0, 0);
    while let Some(answer) = uploads.join_next().await {
        let answer = answer.unwrap();
        assert_eq!(answer.status, StatusCode::OK);
        inserted += answer.json["sessions"]["inserted"].as_u64().unwrap();
        unchanged += answer.json["sessions"]["unchanged"].as_u64().unwrap();
    }
    assert_eq!((inserted, unchanged), (1, 31));
}

#[tokio::test]
async fn playtime_overflow_rejects_and_rolls_back_the_batch() {
    let server = Server::start().await;
    let session = |seconds: i64| json!({ "sessionId": Uuid::new_v4(), "durationSeconds": seconds, "endedAt": "2026-09-19T14:00:00Z" });
    let answer = server.sync(&progress("999", json!([session(i64::MAX), session(1)]), json!([]))).await;
    assert_eq!(answer.status, StatusCode::BAD_REQUEST);
    assert_eq!(answer.json["error"]["code"], "playtime_overflow");
    assert_eq!(server.read("/api/v1/games/steam/999").await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn catalog_negotiates_assets_and_asset_is_content_addressed() {
    let server = Server::start().await;
    let image = b"\x89PNG\r\n\x1a\nfixture";
    let hash = hash(image);
    let catalog = json!({
        "provider": "krotrek", "fetchedAt": "2026-09-19T00:00:00Z", "completeness": "complete",
        "achievements": [{ "apiName": "A", "displayName": "A", "lockedAssetSha256": hash, "lockedAssetMimeType": "image/png" }],
    });
    let answer = server.catalog(&catalog).await;
    assert_eq!((answer.status, &answer.json["missingAssetHashes"][0]), (StatusCode::OK, &json!(hash)));
    assert_eq!(server.asset(image).await, StatusCode::OK);

    let stored = server.read(&format!("/api/v1/assets/{hash}")).await;
    assert_eq!(stored.status, StatusCode::OK);
    assert_eq!(stored.headers["cache-control"], "private, max-age=31536000, immutable");
    assert_eq!(stored.headers["etag"], format!("\"{hash}\"").as_str());
    assert_eq!(stored.bytes, image);
    let unchanged = Server::request(Method::GET, &format!("/api/v1/assets/{hash}"), "Bearer read-token")
        .header(header::IF_NONE_MATCH, format!("\"{hash}\""));
    assert_eq!(
        server.send(unchanged.body(Body::empty()).unwrap()).await.status,
        StatusCode::NOT_MODIFIED
    );

    // A damaged file is asked for again and repaired.
    std::fs::write(server.app.assets.path_of(&hash), b"corrupt").unwrap();
    let answer =
        server.upload(Method::POST, "/api/v1/assets/missing", &json!({ "hashes": [hash] })).await;
    assert_eq!(answer.json["missingAssetHashes"][0], hash);
    assert_eq!(server.asset(image).await, StatusCode::OK);
    assert_eq!(std::fs::read(server.app.assets.path_of(&hash)).unwrap(), image);
}

#[tokio::test]
async fn unknown_time_unlocks_and_provider_catalogs_are_merged() {
    let server = Server::start().await;
    let unlock =
        progress("480", json!([]), json!([{ "achievementKey": "UNDEFINED", "unlockedAt": null }]));
    assert_eq!(server.sync(&unlock).await.status, StatusCode::OK);
    for (provider, day, completeness, achievements) in [
        ("official_steam", 19, "complete", json!([{ "apiName": "A", "displayName": "Official title" }])),
        ("local", 20, "partial", json!([{ "apiName": "B", "displayName": "Local only" }])),
        ("official_steam", 21, "partial", json!([{ "apiName": "A" }])),
    ] {
        let catalog = json!({ "provider": provider, "fetchedAt": format!("2026-09-{day}T00:00:00Z"),
                              "completeness": completeness, "achievements": achievements });
        assert_eq!(server.catalog(&catalog).await.status, StatusCode::OK);
    }
    let all = server.read("/api/v1/games/steam/480/progress?language=english").await.json;
    assert_eq!(names(&all), ["A", "B", "UNDEFINED"]);
    assert_eq!(all["achievements"][0]["title"], "Official title");
    assert_eq!(all["achievements"][2]["unlocked"], true);
    assert!(all["achievements"][2]["unlockedAt"].is_null());
}

#[tokio::test]
async fn url_only_catalogs_are_paginated_without_asset_uploads() {
    let server = Server::start().await;
    let url = "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/480/winner.jpg";
    let achievement = |name: &str, rarity: i64| json!({ "apiName": name, "rarityPercent": rarity, "unlockedAssetSourceUrl": url, "unlockedAssetIdentifier": "winner.jpg" });
    let catalog = |achievements: Value| json!({ "provider": "krotrek", "fetchedAt": "2026-09-21T00:00:00Z", "completeness": "complete", "achievements": achievements });
    let answer = server.catalog(&catalog(json!([achievement("A", 10), achievement("B", 2)]))).await;
    assert_eq!((answer.status, &answer.json["missingAssetHashes"]), (StatusCode::OK, &json!([])));
    let unlock = json!([{ "achievementKey": "A", "unlockedAt": "2026-09-21T01:00:00Z" }]);
    assert_eq!(server.sync(&progress("480", json!([]), unlock)).await.status, StatusCode::OK);

    let page = server.read("/api/v1/games/steam/480/achievements?state=unlocked&limit=48").await.json;
    assert_eq!(names(&page), ["A"]);
    assert_eq!(
        (&page["achievements"][0]["imageAvailable"], &page["nextCursor"]),
        (&json!(true), &Value::Null)
    );
    let page = server.read("/api/v1/games/steam/480/achievements?state=locked&limit=48").await.json;
    assert_eq!(names(&page), ["B"]);

    let foreign =
        json!([{ "apiName": "BAD", "unlockedAssetSourceUrl": "https://example.com/image.jpg" }]);
    assert_eq!(server.catalog(&catalog(foreign)).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn catalog_contract_requires_snapshot_fields_and_accepts_more_than_two_mebibytes() {
    let server = Server::start().await;
    let incomplete = json!({ "provider": "official_steam", "fetchedAt": "2026-09-19T00:00:00Z" });
    assert_eq!(server.catalog(&incomplete).await.status, StatusCode::BAD_REQUEST);
    let achievements: Vec<_> = (0..5_200)
        .map(|index| json!({ "apiName": format!("ACH_{index}"), "description": "x".repeat(400) }))
        .collect();
    let catalog = json!({ "provider": "official_steam", "fetchedAt": "2026-09-19T00:00:00Z",
                          "completeness": "complete", "achievements": achievements });
    let size = catalog.to_string().len();
    assert!(size > 2 * 1024 * 1024 && size < 4 * 1024 * 1024);
    assert_eq!(server.catalog(&catalog).await.status, StatusCode::OK);
}

#[tokio::test]
async fn catalog_revisions_only_move_forward() {
    let server = Server::start().await;
    let catalog = |day: u8, completeness: &str, achievements: Value| {
        json!({ "provider": "krotrek", "fetchedAt": format!("2026-09-{day:02}T00:00:00Z"),
                "completeness": completeness, "achievements": achievements })
    };
    let first =
        catalog(10, "complete", json!([{ "apiName": "A", "displayName": "Alpha" }, { "apiName": "B" }]));
    let stored = server.catalog(&first).await.json;
    assert_eq!((&stored["revision"], &stored["inserted"]), (&json!(0), &json!(2)));
    let same = server.catalog(&first).await.json;
    assert_eq!((&same["revision"], &same["unchanged"]), (&json!(0), &json!(2)));

    let changed = server.catalog(&catalog(10, "complete", json!([{ "apiName": "A" }]))).await;
    assert_eq!(changed.json["error"]["code"], "catalog_revision_conflict");
    let older = server.catalog(&catalog(9, "complete", json!([]))).await;
    assert_eq!(
        (older.status, &older.json["error"]["code"]),
        (StatusCode::CONFLICT, &json!("stale_catalog"))
    );

    // A partial list adds; a complete one replaces.
    let partial =
        server.catalog(&catalog(11, "partial", json!([{ "apiName": "A", "hidden": true }]))).await.json;
    assert_eq!((&partial["revision"], &partial["updated"]), (&json!(1), &json!(1)));
    let all = server.read("/api/v1/games/steam/480/progress").await.json;
    assert_eq!((names(&all).len(), &all["achievements"][0]["title"]), (2, &json!("Alpha")));
    let complete = server.catalog(&catalog(12, "complete", json!([{ "apiName": "C" }]))).await.json;
    assert_eq!((&complete["revision"], &complete["inserted"]), (&json!(2), &json!(1)));
    assert_eq!(names(&server.read("/api/v1/games/steam/480/progress").await.json), ["C"]);
}

#[tokio::test]
async fn protected_reads_and_malformed_json_are_structured() {
    let server = Server::start().await;
    let games = |authorization: &str| {
        Server::request(Method::GET, "/api/v1/games", authorization).body(Body::empty()).unwrap()
    };
    let anonymous = Request::builder().uri("/api/v1/games").body(Body::empty()).unwrap();
    let answer = server.send(anonymous).await;
    assert_eq!(
        (answer.status, &answer.json["error"]["code"]),
        (StatusCode::UNAUTHORIZED, &json!("unauthorized"))
    );
    for (authorization, expected) in [
        ("Basic abc", StatusCode::UNAUTHORIZED),
        ("Basic read-token", StatusCode::UNAUTHORIZED),
        ("Bearer", StatusCode::UNAUTHORIZED),
        ("Bearer ", StatusCode::UNAUTHORIZED),
        ("Bearer wrong-token", StatusCode::UNAUTHORIZED),
        ("Bearer ingest-token", StatusCode::FORBIDDEN),
        ("bearer read-token", StatusCode::OK),
        ("BEARER read-token", StatusCode::OK),
        ("Bearer admin-token", StatusCode::OK),
    ] {
        assert_eq!(server.send(games(authorization)).await.status, expected, "{authorization}");
    }
    let sync = |authorization: &str, body: String| {
        Server::request(Method::POST, "/api/v1/sync/progress", authorization)
            .body(Body::from(body))
            .unwrap()
    };
    let empty = progress("480", json!([]), json!([])).to_string();
    assert_eq!(
        server.send(sync("Bearer read-token", empty.clone())).await.status,
        StatusCode::FORBIDDEN
    );
    assert_eq!(server.send(sync("Bearer admin-token", empty)).await.status, StatusCode::OK);
    let answer = server.send(sync("Bearer ingest-token", "not-json".into())).await;
    assert_eq!(
        (answer.status, &answer.json["error"]["code"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_json"))
    );
}

#[tokio::test]
async fn catalog_upload_renegotiates_registered_assets_whose_bytes_are_gone() {
    let server = Server::start().await;
    let image = b"\x89PNG\r\n\x1a\npresence-fixture";
    let hash = hash(image);
    let catalog = json!({
        "provider": "krotrek", "fetchedAt": "2026-09-19T00:00:00Z", "completeness": "complete",
        "achievements": [{ "apiName": "A", "lockedAssetSha256": hash, "lockedAssetMimeType": "image/png" }],
    });
    assert_eq!(server.catalog(&catalog).await.status, StatusCode::OK);
    assert_eq!(server.asset(image).await, StatusCode::OK);
    assert_eq!(server.catalog(&catalog).await.json["missingAssetHashes"], json!([]));
    let file = server.app.assets.path_of(&hash);
    std::fs::write(&file, b"short").unwrap();
    assert_eq!(server.catalog(&catalog).await.json["missingAssetHashes"], json!([hash]));
    std::fs::remove_file(&file).unwrap();
    assert_eq!(server.catalog(&catalog).await.json["missingAssetHashes"], json!([hash]));
}

#[tokio::test]
async fn achievement_pages_use_stable_keyset_cursors() {
    let server = Server::start().await;
    let catalog = |day: u8, completeness: &str, names: &[(&str, f64)]| {
        let achievements: Vec<_> = names
            .iter()
            .map(|(name, rarity)| json!({ "apiName": name, "rarityPercent": rarity }))
            .collect();
        json!({ "provider": "krotrek", "fetchedAt": format!("2026-09-{day:02}T00:00:00Z"),
                "completeness": completeness, "achievements": achievements })
    };
    let four = [("A", 10.0), ("B", 20.0), ("C", 30.0), ("D", 40.0)];
    assert_eq!(server.catalog(&catalog(19, "complete", &four)).await.status, StatusCode::OK);
    let page = "/api/v1/games/steam/480/achievements?state=locked&limit=2";
    let first = server.read(page).await.json;
    assert_eq!(names(&first), ["A", "B"]);
    let cursor = first["nextCursor"].as_str().unwrap();

    // A new, rarer achievement sorts before the cursor. Counting would repeat
    // "B"; the cursor continues after it.
    assert_eq!(server.catalog(&catalog(20, "partial", &[("AA", 1.0)])).await.status, StatusCode::OK);
    let second = server.read(&format!("{page}&cursor={cursor}")).await.json;
    assert_eq!((names(&second), &second["nextCursor"]), (vec!["C", "D"], &Value::Null));
    // Counting cursors of older clients still work.
    assert_eq!(names(&server.read(&format!("{page}&cursor=a1-3")).await.json), ["C", "D"]);
    for invalid in ["garbage", "a2.u.5.41", "a2.l.zz.41", "a1-ff"] {
        let answer = server.read(&format!("{page}&cursor={invalid}")).await;
        assert_eq!(answer.status, StatusCode::BAD_REQUEST, "{invalid}");
        assert_eq!(answer.json["error"]["code"], "invalid_cursor");
    }
}

#[tokio::test]
async fn sessions_are_paged_from_the_latest() {
    let server = Server::start().await;
    let sessions: Vec<_> = (1..=5)
        .map(|day| json!({ "sessionId": Uuid::new_v4(), "durationSeconds": day, "endedAt": format!("2026-09-0{day}T00:00:00Z") }))
        .collect();
    server.sync(&progress("480", json!(sessions), json!([]))).await;
    let durations = |page: &Value| -> Vec<i64> {
        page["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|one| one["durationSeconds"].as_i64().unwrap())
            .collect()
    };
    let path = "/api/v1/games/steam/480/sessions?limit=3";
    let first = server.read(path).await.json;
    assert_eq!(durations(&first), [5, 4, 3]);
    let second =
        server.read(&format!("{path}&cursor={}", first["nextCursor"].as_str().unwrap())).await.json;
    assert_eq!((durations(&second), &second["nextCursor"]), (vec![2, 1], &Value::Null));
    assert_eq!(server.read(&format!("{path}&cursor=nope")).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        server.read("/api/v1/games/steam/480/sessions?limit=1001").await.status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn oversized_bodies_use_the_json_error_envelope() {
    let server = Server::start().await;
    let body = vec![0_u8; 600 * 1024];
    for declare_length in [true, false] {
        let mut request = Request::builder()
            .method(Method::PUT)
            .uri(format!("/api/v1/assets/{}", "a".repeat(64)))
            .header(header::AUTHORIZATION, "Bearer ingest-token")
            .header(header::CONTENT_TYPE, "image/png");
        if declare_length {
            request = request.header(header::CONTENT_LENGTH, body.len());
        }
        let answer = server.send(request.body(Body::from(body.clone())).unwrap()).await;
        assert_eq!(answer.status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(answer.json["error"]["code"], "payload_too_large");
    }
}

#[tokio::test]
async fn health_probes_bypass_the_shared_request_limit() {
    let server = std::sync::Arc::new(Server::start().await);
    // Every upload waits for the held writer while it uses one of the 256
    // places that all addresses share.
    let writer = server.app.db.write().await.unwrap();
    let body = progress("480", json!([]), json!([]));
    let blocked: Vec<_> = (0..256)
        .map(|_| {
            let (server, body) = (server.clone(), body.clone());
            tokio::spawn(async move { server.sync(&body).await.status })
        })
        .collect();
    tokio::time::sleep(Duration::from_millis(200)).await;
    let read = tokio::time::timeout(Duration::from_millis(200), server.read("/api/v1/games")).await;
    assert!(read.is_err(), "other addresses must share the limit");
    for probe in ["/health/live", "/health/ready", "/healthz"] {
        let request = Request::builder().uri(probe).body(Body::empty()).unwrap();
        let answer = tokio::time::timeout(Duration::from_secs(2), server.send(request)).await;
        assert_eq!(answer.expect("probes must not wait").status, StatusCode::OK, "{probe}");
    }
    drop(writer);
    for upload in blocked {
        assert_eq!(upload.await.unwrap(), StatusCode::OK);
    }
}

#[tokio::test]
async fn pre_epoch_timestamps_are_rejected_as_bad_requests() {
    let server = Server::start().await;
    let session = json!([{ "sessionId": Uuid::new_v4(), "durationSeconds": 1, "endedAt": "1969-12-31T23:59:59Z" }]);
    let answer = server.sync(&progress("480", session, json!([]))).await;
    assert_eq!(
        (answer.status, &answer.json["error"]["code"]),
        (StatusCode::BAD_REQUEST, &json!("invalid_json"))
    );
    assert!(answer.json["error"]["message"].as_str().unwrap().contains("non-negative"));
}

const PICTURE: &str = "/api/v1/games/steam/480/achievement-image?achievementKey=A";

#[tokio::test]
async fn a_moved_picture_is_found_again() {
    let steam = MockServer::start().await;
    let image = b"\x89PNG\r\n\x1a\npicture";
    // Steam's own list is empty, so Steam Hunters is asked. Once.
    Mock::given(path("/steam-api/IPlayerService/GetGameAchievements/v1/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "response": {} })))
        .expect(1)
        .mount(&steam)
        .await;
    Mock::given(path("/steam-hunters/api/apps/480/achievements"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({ "achievements": [{ "apiName": "A", "icon": "new.jpg" }] })),
        )
        .expect(1)
        .mount(&steam)
        .await;
    Mock::given(path("/steam-cdn/steamcommunity/public/images/apps/480/new.jpg"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(image.as_slice()))
        .mount(&steam)
        .await;

    let server = Server::with(Endpoints::local(&steam.uri())).await;
    let url = "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/480/old.jpg";
    let catalog = json!({
        "provider": "krotrek", "fetchedAt": "2026-09-19T00:00:00Z", "completeness": "complete",
        "achievements": [{ "apiName": "A", "unlockedAssetSourceUrl": url }, { "apiName": "NO PICTURE" }],
    });
    server.catalog(&catalog).await;
    for _ in 0..2 {
        let answer = server.read(PICTURE).await;
        assert_eq!((answer.status, answer.bytes.as_slice()), (StatusCode::OK, image.as_slice()));
        assert_eq!(answer.headers["content-type"], "image/png");
        assert_eq!(answer.headers["cache-control"], "private, max-age=86400");
        assert_eq!(answer.headers["x-content-type-options"], "nosniff");
    }
    // What the client uploaded is never changed.
    let stored: String = sqlx::query_scalar(
        "SELECT unlocked_asset_source_url FROM achievement_definitions WHERE api_name = 'A'",
    )
    .fetch_one(&server.app.db.read)
    .await
    .unwrap();
    assert_eq!(stored, url);
    // Looked up a moment ago, so this does not ask again.
    let missing = server.read(&PICTURE.replace("=A", "=NO%20PICTURE")).await;
    assert_eq!(
        (missing.status, &missing.json["error"]["code"]),
        (StatusCode::NOT_FOUND, &json!("achievement_image_not_found"))
    );
    assert_eq!(
        server.read(&PICTURE.replace("=A", "=UNKNOWN")).await.json["error"]["code"],
        "achievement_not_found"
    );
}

#[tokio::test]
async fn pictures_that_only_the_newer_folder_has_are_found() {
    let steam = MockServer::start().await;
    let image = b"\x89PNG\r\n\x1a\npicture";
    Mock::given(path("/steam-cdn/community_assets/images/apps/480/winner.jpg"))
        .respond_with(ResponseTemplate::new(200).set_body_bytes(image.as_slice()))
        .mount(&steam)
        .await;
    let server = Server::with(Endpoints::local(&steam.uri())).await;
    let newer = "https://shared.steamstatic.com/community_assets/images/apps/480/winner.jpg";
    let older =
        "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/480/winner.jpg";
    let catalog = json!({
        "provider": "krotrek", "fetchedAt": "2026-09-19T00:00:00Z", "completeness": "complete",
        "achievements": [
            { "apiName": "A", "unlockedAssetIdentifier": "winner.jpg" },
            { "apiName": "B", "unlockedAssetSourceUrl": newer },
            { "apiName": "C", "unlockedAssetSourceUrl": older },
        ],
    });
    assert_eq!(server.catalog(&catalog).await.status, StatusCode::OK);
    for key in ["=A", "=B", "=C"] {
        let answer = server.read(&PICTURE.replace("=A", key)).await;
        assert_eq!(
            (answer.status, answer.bytes.as_slice()),
            (StatusCode::OK, image.as_slice()),
            "{key}"
        );
    }
}

#[tokio::test]
async fn an_uploaded_picture_stands_in_when_steam_has_none() {
    let steam = MockServer::start().await;
    Mock::given(path("/steam-api/IPlayerService/GetGameAchievements/v1/"))
        .respond_with(ResponseTemplate::new(403))
        .expect(1)
        .mount(&steam)
        .await;
    let server = Server::with(Endpoints::local(&steam.uri())).await;
    let image = b"\x89PNG\r\n\x1a\nuploaded";
    let catalog = json!({
        "provider": "krotrek", "fetchedAt": "2026-09-19T00:00:00Z", "completeness": "complete",
        "achievements": [{ "apiName": "A", "unlockedAssetSha256": hash(image), "unlockedAssetMimeType": "image/png" }],
    });
    server.catalog(&catalog).await;
    assert_eq!(server.asset(image).await, StatusCode::OK);
    for _ in 0..2 {
        // The failed lookup is not repeated for the second request.
        assert_eq!(server.read(PICTURE).await.bytes, image);
    }
}
