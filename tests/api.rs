//! The web app's API, exercised through the real router.

mod support;

use axum::http::{Method, StatusCode};
use serde_json::json;
use support::Client;

#[tokio::test]
async fn setup_login_and_logout() {
    let mut client = Client::start().await;
    let page = client.get("/api/bootstrap").await;
    assert_eq!(page.json["account"]["state"], "setup");
    assert!(page.json["settings"].is_null());
    assert_eq!(client.get("/api/overview").await.status, StatusCode::UNAUTHORIZED);

    let wrong = json!({ "code": "NOPE-NOPE", "username": "vera", "password": "correct horse" });
    assert_eq!(client.post("/api/setup", wrong).await.status, StatusCode::FORBIDDEN);
    let weak = json!({ "code": support::SETUP_CODE, "username": "vera", "password": "short" });
    assert_eq!(client.post("/api/setup", weak).await.json["error"]["code"], "weak_password");

    client.sign_up().await;
    let page = client.get("/api/bootstrap").await;
    assert_eq!(page.json["account"]["username"], "vera");
    assert_eq!(page.json["settings"]["theme"], "system");

    assert_eq!(client.post("/api/logout", json!({})).await.status, StatusCode::NO_CONTENT);
    assert_eq!(client.get("/api/settings").await.status, StatusCode::UNAUTHORIZED);
    let page = client.get("/api/bootstrap").await;
    assert_eq!(page.json["account"]["state"], "signed-out");

    let bad = json!({ "username": "vera", "password": "wrong horse!" });
    assert_eq!(client.post("/api/login", bad).await.json["error"]["code"], "wrong_credentials");
    let good = json!({ "username": "vera", "password": support::PASSWORD });
    assert_eq!(client.post("/api/login", good).await.status, StatusCode::NO_CONTENT);
    assert_eq!(client.get("/api/settings").await.status, StatusCode::OK);
}

#[tokio::test]
async fn guessing_passwords_is_slowed_down() {
    let mut client = Client::signed_in().await;
    client.post("/api/logout", json!({})).await;
    let guess = || json!({ "username": "vera", "password": "wrong horse!" });
    for _ in 0..5 {
        assert_eq!(client.post("/api/login", guess()).await.status, StatusCode::BAD_REQUEST);
    }
    let blocked = client.post("/api/login", guess()).await;
    assert_eq!(blocked.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(blocked.headers.contains_key("retry-after"));
}

#[tokio::test]
async fn devices_can_be_listed_and_signed_out() {
    let mut laptop = Client::signed_in().await;
    let mut phone = laptop.another_device().await;
    let devices = laptop.get("/api/account/devices").await.json;
    assert_eq!(devices.as_array().unwrap().len(), 2);

    let other = devices.as_array().unwrap().iter().find(|device| device["current"] == false).unwrap();
    let path = format!("/api/account/devices/{}", other["id"]);
    assert_eq!(laptop.delete(&path).await.status, StatusCode::NO_CONTENT);
    assert_eq!(phone.get("/api/settings").await.status, StatusCode::UNAUTHORIZED);

    let mut tablet = laptop.another_device().await;
    let change = json!({ "current": support::PASSWORD, "new": "battery staple" });
    assert_eq!(laptop.post("/api/account/password", change).await.status, StatusCode::NO_CONTENT);
    assert_eq!(tablet.get("/api/settings").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(laptop.get("/api/settings").await.status, StatusCode::OK);
}

#[tokio::test]
async fn requests_from_other_sites_cannot_change_anything() {
    let mut client = Client::signed_in().await;
    let patch = json!({ "theme": "paper" });
    let forged = client
        .send(Method::PATCH, "/api/settings", Some(patch.clone()), &[("sec-fetch-site", "cross-site")])
        .await;
    assert_eq!(forged.status, StatusCode::FORBIDDEN);
    assert_eq!(client.get("/api/settings").await.json["theme"], "system");
    let own = client
        .send(Method::PATCH, "/api/settings", Some(patch), &[("sec-fetch-site", "same-origin")])
        .await;
    assert_eq!(own.json["theme"], "paper");
}

#[tokio::test]
async fn errors_are_json_and_responses_are_guarded() {
    let mut client = Client::signed_in().await;
    let unknown = client.get("/api/nothing").await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    assert_eq!(unknown.json["error"]["code"], "unknown_route");
    assert_eq!(unknown.headers["cache-control"], "no-store");
    let policy = unknown.headers["content-security-policy"].to_str().unwrap();
    assert!(policy.contains("default-src 'self'") && !policy.contains("script-src"));

    let malformed = client.raw(Method::PATCH, "/api/settings", "{").await;
    assert_eq!(malformed.json["error"]["code"], "invalid_json");
    let period = client.get("/api/timeline/anime/2026/9").await;
    assert_eq!(period.json["error"]["code"], "invalid_period");
}

#[tokio::test]
async fn titles_can_be_tracked_reviewed_and_found_again() {
    let mut client = Client::signed_in().await;
    client.add_title("anime", 21, "Slow Light", "2026-10-03").await;

    let start = json!({ "from": "planned", "to": "watching" });
    let entry = client.put("/api/library/anime/21/status", start.clone()).await;
    assert_eq!(entry.json["status"], "watching");
    let again = client.put("/api/library/anime/21/status", start).await;
    assert_eq!(again.json["error"]["code"], "status_changed");

    let progress = client.get("/api/progress/anime?tab=current").await.json;
    assert_eq!(progress["main"]["items"][0]["title"], "Slow Light");
    let review = json!({ "liked": true, "rating": 4.5, "impression": "Stayed with me." });
    let entry = client.put("/api/library/anime/21/review", review).await;
    assert_eq!(entry.json["review"]["rating"], 4.5);

    let finish = json!({ "from": "watching", "to": "finished" });
    client.put("/api/library/anime/21/status", finish).await;
    let journey = client.get("/api/journey/anime").await.json;
    assert_eq!(journey[0]["status"], "finished");
    let overview = client.get("/api/overview").await.json;
    assert_eq!(overview["shelves"][0]["counts"]["finished"], 1);

    let timeline = client.get("/api/timeline/anime/2026/4").await.json;
    assert_eq!(timeline["items"][0]["status"], "finished");
    assert!(timeline["syncedAt"].is_null());
}

#[tokio::test]
async fn a_search_puts_forward_what_is_followed_but_not_what_was_skipped() {
    let mut client = Client::signed_in().await;
    for (id, name) in [(1, "Harbour Lights"), (2, "Night Harbour"), (3, "Old Harbour")] {
        client.add_title("game", id, name, "2026-10-03").await;
    }
    // Only what is in the library or on a timeline is known.
    client.put("/api/library/game/1/status", json!({ "from": "planned", "to": "planned" })).await;
    client.post("/api/library/game/skip", json!({ "items": [{ "id": 2 }] })).await;
    client.put("/api/library/game/3/status", json!({ "from": "planned", "to": "watching" })).await;
    let found = client.get("/api/search?q=harbour").await.json;
    let ids: Vec<_> = found["items"].as_array().unwrap().iter().map(|item| &item["id"]).collect();
    assert_eq!(ids, [3, 1, 2]);
}

#[tokio::test]
async fn seasons_are_added_to_and_removed_from_a_shelf() {
    let mut client = Client::signed_in().await;
    for path in ["/api/timeline/anime/2026/4", "/api/timeline/anime/2026/3"] {
        assert_eq!(client.put(path, json!(null)).await.status, StatusCode::NO_CONTENT);
    }
    let added = client.get("/api/timeline/anime").await.json;
    assert_eq!(added, json!([{ "year": 2026, "period": 4 }, { "year": 2026, "period": 3 }]));
    let year = client.get("/api/timeline/anime/2026").await.json;
    assert_eq!(year["periods"][3]["added"], true);
    client.delete("/api/timeline/anime/2026/3").await;
    assert_eq!(client.get("/api/timeline/anime").await.json.as_array().unwrap().len(), 1);
    assert_eq!(client.get("/api/settings").await.json["shelves"]["anime"]["enabled"], true);
}
