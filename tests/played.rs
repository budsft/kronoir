//! Games that go into progress because Krotrek says they were played.

mod support;

use std::time::Duration;

use axum::http::{Method, StatusCode};
use kronoir::{auth::Scope, clock::now_ms, config::Endpoints};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use support::Client;
use uuid::Uuid;
use wiremock::{
    Mock, MockServer, Request, ResponseTemplate,
    matchers::{body_string_contains, path},
};

const DAY: i64 = 24 * 60 * 60 * 1000;
const HOUR: i64 = 60 * 60;

async fn client(server: &MockServer) -> Client {
    let uri = server.uri();
    let mut client = Client::start_with(|config| kronoir::config::Config {
        endpoints: Endpoints::local(&uri),
        igdb_client_id: Some("igdb-id".into()),
        igdb_client_secret: Some("igdb-secret".into()),
        ..config
    })
    .await;
    client.sign_up().await;
    client
        .app
        .tokens
        .adopt("krotrek", Scope::Ingest, &hex::encode(Sha256::digest("krotrek")))
        .await
        .unwrap();
    client
}

/// IGDB knows one game on Steam, 700. What is 900 at another store is not it.
async fn serve_igdb(server: &MockServer) {
    let answer = |body: Value| ResponseTemplate::new(200).set_body_json(body);
    Mock::given(path("/twitch/token"))
        .respond_with(answer(json!({ "access_token": "token", "expires_in": 5000 })))
        .mount(server)
        .await;
    let game = |id: i64, kind: &str, stores: Value| {
        json!({ "id": id, "name": format!("Game {id}"), "game_type": { "type": kind },
                "platforms": [{ "name": "PC" }], "external_games": stores })
    };
    let at = |store: &str, uid: &str| json!({ "external_game_source": { "name": store }, "uid": uid });
    Mock::given(path("/igdb/games"))
        .and(body_string_contains("external_games.uid = \"700\""))
        .respond_with(answer(json!([
            game(8, "Bundle", json!([at("Steam", "700")])),
            game(7, "Main Game", json!([at("Steam", "700")])),
        ])))
        .mount(server)
        .await;
    Mock::given(path("/igdb/games"))
        .and(body_string_contains("external_games.uid = \"900\""))
        .respond_with(answer(json!([game(9, "Main Game", json!([at("GOG", "900"), at("Steam", "5")]))])))
        .mount(server)
        .await;
}

async fn play(client: &mut Client, app_id: i64, ended_at: i64) {
    let body = json!({ "source": "steam", "sourceGameId": app_id.to_string(), "sessions": [
        { "sessionId": Uuid::new_v4(), "durationSeconds": HOUR, "endedAt": ended_at }] });
    let token = [("authorization", "Bearer krotrek")];
    let reply = client.send(Method::POST, "/api/v1/sync/progress", Some(body), &token).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.json);
}

async fn asked_about(server: &MockServer, app_id: i64) -> usize {
    let wanted = format!("uid = \"{app_id}\"");
    let about = |request: &&Request| String::from_utf8_lossy(&request.body).contains(&wanted);
    server.received_requests().await.unwrap().iter().filter(about).count()
}

/// Lets what runs in the background come to its end.
async fn settle() {
    tokio::time::sleep(Duration::from_millis(400)).await;
}

async fn status(client: &mut Client, id: i64) -> Value {
    let page = client.get(&format!("/api/titles/game/{id}")).await.json;
    json!([page["card"]["status"], page["entry"]["startedAt"]])
}

/// A game on Steam that is known already, with a status it was given a while ago.
async fn add_game(client: &Client, id: i64, app_id: i64, entry: Option<(&str, i64)>) {
    client.add_title("game", id, &format!("Game {id}"), "2026-10-07").await;
    let mut tx = client.app.db.write().await.unwrap();
    sqlx::query(
        "UPDATE titles SET steam_app_id = ?2, detail = '{}', detail_at = ?3 WHERE external_id = ?1",
    )
    .bind(id)
    .bind(app_id)
    .bind(now_ms())
    .execute(&mut *tx)
    .await
    .unwrap();
    if let Some((status, at)) = entry {
        sqlx::query(
            "INSERT INTO library(media, external_id, status, added_at, updated_at) VALUES ('game', ?1, ?2, ?3, ?3)",
        )
        .bind(id)
        .bind(status)
        .bind(at)
        .execute(&mut *tx)
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
}

#[tokio::test]
async fn a_game_nobody_has_opened_yet_is_found_and_started() {
    let server = MockServer::start().await;
    serve_igdb(&server).await;
    let mut client = client(&server).await;
    let now = now_ms();
    // Krotrek sends its history first, and that alone starts nothing.
    play(&mut client, 700, now - 400 * DAY).await;
    settle().await;
    assert_eq!(asked_about(&server, 700).await, 0);

    play(&mut client, 700, now - DAY).await;
    settle().await;
    let list = client.get("/api/progress/game?tab=current").await.json;
    let items = list["main"]["items"].as_array().unwrap();
    assert_eq!(items.len(), 1, "{list}");
    assert_eq!(
        (&items[0]["id"], &items[0]["activity"]["playtimeSeconds"]),
        (&json!(7), &json!(2 * HOUR))
    );
    // It was begun when it was first played.
    assert_eq!(status(&mut client, 7).await, json!(["watching", now - 400 * DAY - HOUR * 1000]));
    assert_eq!(client.get("/api/settings").await.json["shelves"]["game"]["enabled"], true);
}

#[tokio::test]
async fn an_app_that_is_no_game_is_asked_about_once() {
    let server = MockServer::start().await;
    serve_igdb(&server).await;
    let mut client = client(&server).await;
    for _ in 0..2 {
        play(&mut client, 900, now_ms() - DAY).await;
        settle().await;
    }
    assert_eq!(asked_about(&server, 900).await, 1);
    let list = client.get("/api/progress/game?tab=current").await.json;
    assert_eq!(list["main"]["items"], json!([]));
}

#[tokio::test]
async fn what_the_owner_decided_stands() {
    let server = MockServer::start().await;
    serve_igdb(&server).await;
    let mut client = client(&server).await;
    let now = now_ms();
    let games = [
        (1, None),
        // Skipped or put back before it was ever played.
        (2, Some(("skipped", now - 30 * DAY))),
        (3, Some(("planned", now - 30 * DAY))),
        // The same, but after it was played.
        (4, Some(("skipped", now - DAY / 2))),
        (5, Some(("planned", now - DAY / 2))),
        // On the shelf already, in some way.
        (6, Some(("stashed", now - 30 * DAY))),
        (7, Some(("finished", now - 30 * DAY))),
        (8, Some(("dropped", now - 30 * DAY))),
    ];
    for (id, entry) in games {
        add_game(&client, id, id * 10, entry).await;
    }
    for (id, _) in games {
        play(&mut client, id * 10, now - DAY).await;
    }
    settle().await;
    let mut statuses = Vec::new();
    for (id, _) in games {
        statuses.push(status(&mut client, id).await[0].as_str().unwrap().to_owned());
    }
    assert_eq!(
        statuses,
        ["watching", "watching", "watching", "skipped", "planned", "stashed", "finished", "dropped"]
    );

    // Taken out by hand, a game stays out when it is played again.
    let change = json!({ "from": "watching", "to": "planned" });
    client.put("/api/library/game/1/status", change).await;
    play(&mut client, 10, now_ms()).await;
    settle().await;
    assert_eq!(status(&mut client, 1).await[0], "planned");
}

#[tokio::test]
async fn nothing_is_started_when_it_is_switched_off_and_the_job_catches_up() {
    let server = MockServer::start().await;
    let mut client = client(&server).await;
    add_game(&client, 1, 10, None).await;
    let switch = |on: bool| json!({ "activity": { "startPlayed": on } });
    client.patch("/api/settings", switch(false)).await;
    play(&mut client, 10, now_ms() - DAY).await;
    settle().await;
    assert_eq!(status(&mut client, 1).await[0], "planned");

    client.patch("/api/settings", switch(true)).await;
    client.post("/api/jobs/games/run", json!({})).await;
    settle().await;
    assert_eq!(status(&mut client, 1).await[0], "watching");
    let runs = client.get("/api/jobs/games/runs").await.json;
    let summary = runs[0]["summary"].as_str().unwrap();
    assert!(summary.starts_with("1 game was started, because you played."), "{summary}");
}
