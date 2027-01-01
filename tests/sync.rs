//! Timelines, titles and jobs against fake providers.

mod support;

use std::time::Duration;

use axum::http::StatusCode;
use kronoir::config::Endpoints;
use serde_json::{Value, json};
use support::{Client, Reply};
use wiremock::{
    Mock, MockServer, Request, ResponseTemplate,
    matchers::{header, method, path, path_regex, query_param},
};

async fn client(server: &MockServer) -> Client {
    client_with(server, None).await
}

async fn client_with(server: &MockServer, tvdb_api_key: Option<&str>) -> Client {
    let uri = server.uri();
    let mut client = Client::start_with(|config| kronoir::config::Config {
        endpoints: Endpoints::local(&uri),
        tmdb_access_token: Some("tmdb-token".into()),
        igdb_client_id: Some("igdb-id".into()),
        igdb_client_secret: Some("igdb-secret".into()),
        omdb_api_key: Some("omdb-key".into()),
        tvdb_api_key: tvdb_api_key.map(Into::into),
        steamgriddb_api_key: Some("grid-key".into()),
        ..config
    })
    .await;
    client.sign_up().await;
    client
}

/// Asks again until the answer is as expected, as a browser does after events.
async fn eventually(client: &mut Client, path: &str, ready: impl Fn(&Value) -> bool) -> Reply {
    for _ in 0..200 {
        let reply = client.get(path).await;
        if ready(&reply.json) {
            return reply;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let last = client.get(path).await;
    panic!("{path} never got there: {}", last.json);
}

fn ids(page: &Value) -> Vec<i64> {
    page["items"].as_array().unwrap().iter().map(|item| item["id"].as_i64().unwrap()).collect()
}

fn settled(page: &Value) -> bool {
    page["syncing"] == false
}

fn anime(id: i64, date: &str) -> Value {
    json!({ "mal_id": id, "title": format!("Anime {id}"), "type": "TV", "status": "Currently Airing",
            "aired": { "from": format!("{date}T00:00:00+00:00") }, "studios": [{ "name": "Studio" }] })
}

fn season(items: Vec<Value>, more: bool) -> Value {
    json!({ "data": items, "pagination": { "has_next_page": more } })
}

const FALL: &str = "/tenrai/seasons/2026/fall";

#[tokio::test]
async fn a_season_is_read_page_by_page_and_unchanged_pages_are_reused() {
    let server = MockServer::start().await;
    let page = |number: &'static str| Mock::given(path(FALL)).and(query_param("page", number));
    // The first round has two pages; the second page fails at first.
    page("1")
        .and(|request: &Request| !request.headers.contains_key("if-none-match"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"one\"")
                .set_body_json(season(vec![anime(1, "2026-10-01"), anime(9, "2019-01-01")], true)),
        )
        .expect(1)
        .mount(&server)
        .await;
    page("2").respond_with(ResponseTemplate::new(403)).up_to_n_times(1).expect(1).mount(&server).await;
    page("2")
        .respond_with(
            ResponseTemplate::new(200).set_body_json(season(vec![anime(2, "2026-10-03")], false)),
        )
        .up_to_n_times(1)
        .expect(1)
        .mount(&server)
        .await;

    let mut client = client(&server).await;
    let timeline = "/api/timeline/anime/2026/4";
    let first = client.get(timeline).await;
    assert_eq!((first.json["syncing"].as_bool(), first.json["syncedAt"].as_i64()), (Some(true), None));
    let failed = eventually(&mut client, timeline, settled).await.json;
    // What arrived before the failure is shown, together with the reason.
    assert_eq!(ids(&failed), [1]);
    assert_eq!(failed["error"], "Tenrai refused the request (status 403)");
    assert!(failed["syncedAt"].is_null());

    // Trying again continues with the second page.
    assert_eq!(
        client.post(&format!("{timeline}/refresh"), json!({})).await.status,
        StatusCode::ACCEPTED
    );
    let page_two =
        eventually(&mut client, timeline, |page| page["syncedAt"].is_i64() && settled(page)).await.json;
    assert_eq!((ids(&page_two), &page_two["error"]), (vec![1, 2], &Value::Null));

    // Later the first page is unchanged and the second lost its anime.
    page("1")
        .and(header("if-none-match", "\"one\""))
        .respond_with(ResponseTemplate::new(304))
        .expect(1)
        .mount(&server)
        .await;
    page("2")
        .respond_with(
            ResponseTemplate::new(200).set_body_json(season(vec![anime(3, "2026-10-09")], false)),
        )
        .expect(1)
        .mount(&server)
        .await;
    client.post(&format!("{timeline}/refresh"), json!({})).await;
    let third =
        eventually(&mut client, timeline, |page| ids(page) == [1, 3] && settled(page)).await.json;
    assert_eq!(third["items"][1]["credits"], json!(["Studio"]));
}

fn show(id: i64, first: &str, seasons: Value) -> Value {
    json!({ "id": id, "name": format!("Show {id}"), "first_air_date": first, "type": "Scripted",
            "status": "Returning Series", "original_language": "en", "genres": [{ "id": 18, "name": "Drama" }], "networks": [{ "name": "Channel" }],
            "last_air_date": "2026-12-20", "external_ids": { "imdb_id": format!("tt000000{id}"), "tvdb_id": id * 10 }, "seasons": seasons })
}

/// Answers the two questions for the shows of a month: which are new, and
/// which have any episode in it.
async fn serve_shows(server: &MockServer) {
    let listed = |id: i64, first: &str, popularity: f64| {
        json!({ "id": id, "name": format!("Show {id}"), "first_air_date": first, "genre_ids": [18],
                "original_language": "en", "popularity": popularity })
    };
    let dubbed = json!({ "id": 4, "name": "Dubbed", "first_air_date": "2026-10-01", "genre_ids": [16],
                         "original_language": "fr", "popularity": 99.0 });
    let answer = |results: Value| {
        ResponseTemplate::new(200).set_body_json(json!({ "total_pages": 1, "results": results }))
    };
    let question = |dates: &str, without: &str| {
        Mock::given(path("/tmdb/discover/tv"))
            .and(query_param("with_type", "2|4"))
            .and(query_param("without_genres", without))
            .and(query_param(format!("{dates}.gte"), "2026-10-01"))
            .and(query_param(format!("{dates}.lte"), "2026-10-31"))
            .and(header("authorization", "Bearer tmdb-token"))
    };
    question("first_air_date", "99")
        .respond_with(answer(json!([
            dubbed,
            listed(1, "2026-10-05", 8.0),
            listed(5, "2026-10-20", 1.0),
            listed(6, "2026-10-28", 0.5),
            listed(7, "2026-10-29", 60.0),
            listed(8, "2026-10-29", 60.0),
            listed(9, "2026-10-29", 60.0),
            listed(10, "2026-10-29", 60.0),
        ])))
        .mount(server)
        .await;
    question("air_date", "99,10763,10764,10766,10767")
        .respond_with(answer(json!([
            listed(3, "2020-01-01", 50.0),
            listed(1, "2026-10-05", 8.0),
            listed(2, "2020-01-01", 7.0),
        ])))
        .mount(server)
        .await;
    Mock::given(path("/tmdb/discover/tv"))
        .and(query_param("with_genres", "99"))
        .respond_with(answer(json!([])))
        .mount(server)
        .await;
    for (id, first, seasons) in [
        (1, "2026-10-05", json!([{ "season_number": 1, "air_date": "2026-10-05" }])),
        (2, "2020-01-01", json!([{ "season_number": 4, "air_date": "2026-10-20" }])),
        (3, "2020-01-01", json!([{ "season_number": 4, "air_date": "2026-09-01" }])),
        (5, "2026-10-20", json!([{ "season_number": 1, "air_date": "2026-10-20" }])),
    ] {
        Mock::given(path(format!("/tmdb/tv/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(show(id, first, seasons)))
            .mount(server)
            .await;
    }
    // Each of these lacks one thing that every TV series has.
    for (id, field, value) in [
        (7, "external_ids", json!({ "imdb_id": "tt0000007", "tvdb_id": null })),
        (8, "networks", json!([])),
        (9, "genres", json!([])),
        (10, "genres", json!([{ "id": 18, "name": "Drama" }, { "id": 10764, "name": "Reality" }])),
    ] {
        let seasons = json!([{ "season_number": 1, "air_date": "2026-10-29" }]);
        let mut other = show(id, "2026-10-29", seasons);
        other[field] = value;
        Mock::given(path(format!("/tmdb/tv/{id}")))
            .respond_with(ResponseTemplate::new(200).set_body_json(other))
            .mount(server)
            .await;
    }
}

#[tokio::test]
async fn a_month_of_shows_lists_the_seasons_that_start_in_it() {
    let server = MockServer::start().await;
    serve_shows(&server).await;
    let mut client = client(&server).await;
    let timeline = "/api/timeline/tv/2026/10";
    client.get(timeline).await;
    let page =
        eventually(&mut client, timeline, |page| page["syncedAt"].is_i64() && settled(page)).await.json;
    let items = page["items"].as_array().unwrap();
    let listed: Vec<_> = items
        .iter()
        .map(|item| {
            let number = |field: &str| item[field].as_i64().unwrap();
            (number("id"), item["releasedOn"].as_str().unwrap(), number("seasonNumber"))
        })
        .collect();
    // On one day the more popular show comes first, new or not. Show 6 could not
    // be read, and those after it are no TV series, however popular.
    let expected = [(1, "2026-10-05", 1), (2, "2026-10-20", 4), (5, "2026-10-20", 1)];
    assert_eq!(listed, expected);
    assert_eq!(items[0]["credits"], json!(["Channel"]));
}

fn premieres(page: &Value) -> Vec<(i64, &str)> {
    let items = page["items"].as_array().unwrap().iter();
    items.map(|item| (item["id"].as_i64().unwrap(), item["releasedOn"].as_str().unwrap())).collect()
}

#[tokio::test]
async fn season_dates_are_corrected_when_both_sources_mean_the_same_premiere() {
    let server = MockServer::start().await;
    serve_shows(&server).await;
    let last_day = show(6, "2026-10-31", json!([{ "season_number": 1, "air_date": "2026-10-31" }]));
    Mock::given(path("/tmdb/tv/6"))
        .respond_with(ResponseTemplate::new(200).set_body_json(last_day))
        .mount(&server)
        .await;
    Mock::given(path("/tvdb/login"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "data": { "token": "tvdb-token" } })),
        )
        .expect(1)
        .mount(&server)
        .await;
    // TheTVDB does not have show 5. Everything else is asked for once.
    for id in [1, 2, 6] {
        Mock::given(path(format!("/tvdb/series/{}/extended", id * 10)))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({ "data": { "genres": [{ "name": "Drama" }] } })),
            )
            .expect(1)
            .mount(&server)
            .await;
    }
    for (id, season, aired) in [(1, "1", "2026-10-06"), (2, "4", "2026-09-13"), (6, "1", "2026-11-01")] {
        Mock::given(path(format!("/tvdb/series/{}/episodes/official", id * 10)))
            .and(query_param("season", season))
            .and(header("authorization", "Bearer tvdb-token"))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({ "data": { "episodes": [{ "aired": aired }] } })),
            )
            .expect(1)
            .mount(&server)
            .await;
    }
    let mut client = client_with(&server, Some("tvdb-key")).await;
    let timeline = "/api/timeline/tv/2026/10";
    client.get(timeline).await;
    let page =
        eventually(&mut client, timeline, |page| page["syncedAt"].is_i64() && settled(page)).await.json;
    // Show 1 moves by a day. Show 2 is too far off to be the same premiere, and
    // show 6 would disappear between two months.
    let expected = [(1, "2026-10-06"), (2, "2026-10-20"), (5, "2026-10-20"), (6, "2026-10-31")];
    assert_eq!(premieres(&page), expected);

    // The page of the show says the same.
    let page =
        eventually(&mut client, "/api/titles/tv/1", |page| page["refreshing"] == false).await.json;
    assert_eq!(page["card"]["releasedOn"], "2026-10-06");
    assert_eq!(page["detail"]["seasons"][0]["releasedOn"], "2026-10-06");
    assert_eq!(page["tvdbId"], 10);
}

#[tokio::test]
async fn what_is_no_series_goes_to_the_other_shows() {
    let server = MockServer::start().await;
    serve_shows(&server).await;
    Mock::given(path("/tmdb/discover/tv"))
        .and(query_param("with_type", "1|3|5|6"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "total_pages": 1, "results": [] })),
        )
        .mount(&server)
        .await;
    Mock::given(path("/tvdb/login"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({ "data": { "token": "tvdb-token" } })),
        )
        .mount(&server)
        .await;
    let wrestling = json!({ "data": { "genres": [{ "name": "Action" }, { "name": "Sport" }] } });
    Mock::given(path("/tvdb/series/20/extended"))
        .respond_with(ResponseTemplate::new(200).set_body_json(wrestling))
        .mount(&server)
        .await;
    let mut client = client_with(&server, Some("tvdb-key")).await;
    let timeline = "/api/timeline/tv/2026/10";
    client.get(timeline).await;
    let known = |page: &Value| page["syncedAt"].is_i64() && settled(page);
    let page = eventually(&mut client, timeline, known).await.json;
    assert_eq!(ids(&page), [1, 5]);

    let others = json!({ "shelves": { "tv": { "categories": ["tv-series", "tv-other"] } } });
    assert_eq!(client.patch("/api/settings", others).await.status, StatusCode::OK);
    client.get(timeline).await;
    let page = eventually(&mut client, timeline, known).await.json;
    let other = |page: &Value| -> Vec<i64> {
        let items = page["items"].as_array().unwrap().iter();
        items
            .filter(|item| item["category"] == "tv-other")
            .map(|item| item["id"].as_i64().unwrap())
            .collect()
    };
    // Show 7 has only one page elsewhere, the ones after it lack something else.
    assert_eq!(other(&page), [2, 7, 8, 9, 10]);
    assert_eq!(ids(&page).len(), 7);

    // A choice applies at once, without asking anybody again.
    let sport = json!({ "timeline": { "seriesGenres": ["Drama", "Sport"] } });
    assert_eq!(client.patch("/api/settings", sport).await.status, StatusCode::OK);
    assert_eq!(other(&client.get(timeline).await.json), [7, 8, 9, 10]);
}

#[tokio::test]
async fn a_month_does_without_corrections_when_they_fail() {
    let server = MockServer::start().await;
    serve_shows(&server).await;
    Mock::given(path("/tvdb/login")).respond_with(ResponseTemplate::new(401)).mount(&server).await;
    let mut client = client_with(&server, Some("wrong-key")).await;
    let timeline = "/api/timeline/tv/2026/10";
    client.get(timeline).await;
    let page =
        eventually(&mut client, timeline, |page| page["syncedAt"].is_i64() && settled(page)).await.json;
    let expected = [(1, "2026-10-05"), (2, "2026-10-20"), (5, "2026-10-20")];
    assert_eq!(premieres(&page), expected);
    assert_eq!(page["error"], Value::Null);
}

#[tokio::test]
async fn opening_a_title_fetches_what_is_missing() {
    let server = MockServer::start().await;
    serve_shows(&server).await;
    Mock::given(path("/omdb"))
        .and(query_param("i", "tt0000001"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "Response": "True", "imdbVotes": "1,200",
            "Ratings": [{ "Source": "Internet Movie Database", "Value": "8.1/10" }],
        })))
        .expect(1)
        .mount(&server)
        .await;
    let mut client = client(&server).await;

    // Never seen before, so the answer waits for the provider.
    let page = client.get("/api/titles/tv/1").await;
    assert_eq!(page.json["card"]["title"], "Show 1");
    assert_eq!(page.json["detail"]["networks"], json!(["Channel"]));
    // The scores follow in the background.
    let page =
        eventually(&mut client, "/api/titles/tv/1", |page| page["refreshing"] == false).await.json;
    assert_eq!(
        page["externalRatings"][0],
        json!({ "source": "imdb", "value": "8.1", "scale": 10, "votes": 1200 })
    );

    assert_eq!(client.get("/api/titles/tv/404").await.status, StatusCode::NOT_FOUND);
    assert_eq!(client.get("/api/titles/tv/0").await.status, StatusCode::NOT_FOUND);
    // Tracking works without having opened the title.
    let status = json!({ "from": "planned", "to": "watching" });
    assert_eq!(client.put("/api/library/tv/2/status", status).await.status, StatusCode::OK);
}

#[tokio::test]
async fn a_title_is_read_again_on_request() {
    let server = MockServer::start().await;
    let answer = |overview: &str| {
        let film =
            json!({ "id": 5, "title": "Low Water", "release_date": "2010-05-01", "overview": overview });
        ResponseTemplate::new(200).set_body_json(film)
    };
    // It fails once, although the title is known from a list.
    Mock::given(path("/tmdb/movie/5"))
        .respond_with(ResponseTemplate::new(403))
        .up_to_n_times(1)
        .mount(&server)
        .await;
    Mock::given(path("/tmdb/movie/5")).respond_with(answer("It rises.")).expect(2).mount(&server).await;
    let mut client = client(&server).await;
    client.add_title("movie", 5, "Low Water", "2010-05-01").await;
    let title = "/api/titles/movie/5";
    assert_eq!(client.get(title).await.json["refreshing"], true);
    let failed = eventually(&mut client, title, |page| page["refreshing"] == false).await.json;
    assert_eq!((&failed["detail"], &failed["card"]["title"]), (&Value::Null, &json!("Low Water")));

    // Somebody who asks does not have to wait until the failure is forgotten.
    let refresh = "/api/titles/movie/5/refresh";
    assert_eq!(client.post(refresh, json!({})).await.status, StatusCode::ACCEPTED);
    assert_eq!(client.get(title).await.json["refreshing"], true);
    let read = eventually(&mut client, title, |page| page["refreshing"] == false).await.json;
    assert_eq!(read["card"]["synopsis"], "It rises.");
    // Nor until it is out of date.
    client.post(refresh, json!({})).await;
    let first = read["detailAt"].as_i64().unwrap();
    eventually(&mut client, title, |page| page["detailAt"].as_i64().unwrap() > first).await;
}

#[tokio::test]
async fn games_come_with_reviews_and_the_right_steam_app() {
    let server = MockServer::start().await;
    Mock::given(path("/twitch/token"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({ "access_token": "token", "expires_in": 5000 })),
        )
        .expect(1)
        .mount(&server)
        .await;
    let released = 1_791_331_200; // 2026-10-07
    let steam = |uid: &str, name: &str| json!({ "external_game_source": { "name": "Steam" }, "uid": uid, "name": name });
    let game = json!({
        "id": 7, "name": "Dead Cells", "first_release_date": released, "game_type": { "type": "Main Game" },
        "release_dates": [{ "date": released, "d": 7 }], "platforms": [{ "name": "PC" }],
        "involved_companies": [{ "company": { "name": "Motion Twin" }, "developer": true }],
        "external_games": [steam("1087210", "Dead Cells"), steam("588650", "Dead Cells")],
    });
    Mock::given(path("/igdb/games"))
        .and(header("client-id", "igdb-id"))
        .and(header("authorization", "Bearer token"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([game])))
        .mount(&server)
        .await;
    Mock::given(path("/igdb/popularity_types"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            { "id": 5, "name": "Total Reviews", "external_popularity_source": { "name": "Steam" } }
        ])))
        .mount(&server)
        .await;
    Mock::given(path("/igdb/multiquery"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            { "name": "0", "result": [{ "game_id": 7, "popularity_type": 5, "value": 12.0 }] }
        ])))
        .mount(&server)
        .await;
    // One id leads to the other, which is the real one.
    for id in ["1087210", "588650"] {
        Mock::given(path("/steam-store/api/appdetails"))
            .and(query_param("appids", id))
            .respond_with(ResponseTemplate::new(200).set_body_json(
                json!({ id: { "success": true, "data": { "name": "Dead Cells™", "steam_appid": 588_650 } } }),
            ))
            .expect(1)
            .mount(&server)
            .await;
    }
    Mock::given(path("/steam-api/IStoreBrowseService/GetItems/v1/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "response": { "store_items": [
            { "appid": 588_650, "success": 1, "reviews": { "summary_filtered": {
                "review_count": 150_000, "percent_positive": 97, "review_score": 9, "review_score_label": "Overwhelmingly Positive" } } },
        ] } })))
        .mount(&server)
        .await;
    Mock::given(path("/steam-api/IUserReviewsService/GetAppReviews/v1/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "response": { "query_summary": {
            "review_score": 9, "review_score_desc": "Overwhelmingly Positive", "total_positive": 145_000,
            "total_negative": 5_000, "total_reviews": 150_000 } } })))
        .mount(&server)
        .await;

    let mut client = client(&server).await;
    let timeline = "/api/timeline/game/2026/10";
    client.get(timeline).await;
    let page =
        eventually(&mut client, timeline, |page| page["syncedAt"].is_i64() && settled(page)).await.json;
    let game = &page["items"][0];
    assert_eq!(
        (game["releasedOn"].as_str(), game["category"].as_str()),
        (Some("2026-10-07"), Some("steam"))
    );
    assert_eq!(game["steam"]["appId"], 588_650);
    assert_eq!(game["steam"]["percent"], 97);
    assert_eq!(game["credits"], json!(["Motion Twin"]));

    let page =
        eventually(&mut client, "/api/titles/game/7", |page| !page["steamExact"].is_null()).await.json;
    assert_eq!(page["steamExact"]["recent"]["positive"], 145_000);
}

#[tokio::test]
async fn a_skipped_game_is_read_once_and_then_left_alone() {
    let server = MockServer::start().await;
    let answer = |body: Value| ResponseTemplate::new(200).set_body_json(body);
    let released = 1_791_331_200; // 2026-10-07
    let game = |id: i64| {
        json!({
            "id": id, "name": format!("Game {id}"), "first_release_date": released,
            "game_type": { "type": "Main Game" }, "release_dates": [{ "date": released, "d": 7 }],
            "platforms": [{ "name": "PC" }],
            "external_games": [{ "external_game_source": { "name": "Steam" }, "uid": format!("{id}00") }],
        })
    };
    let reviews = |app_id: i64| {
        json!({ "appid": app_id, "success": 1, "reviews": { "summary_filtered": {
            "review_count": 20, "percent_positive": 50, "review_score": 5, "review_score_label": "Mixed" } } })
    };
    let popularity =
        json!([{ "id": 5, "name": "Total Reviews", "external_popularity_source": { "name": "Steam" } }]);
    let signals = json!([{ "name": "0", "result": [
        { "game_id": 7, "popularity_type": 5, "value": 12.0 },
        { "game_id": 8, "popularity_type": 5, "value": 11.0 },
    ] }]);
    for (at, body) in [
        ("/twitch/token", json!({ "access_token": "token", "expires_in": 5000 })),
        ("/igdb/games", json!([game(7), game(8)])),
        ("/igdb/popularity_types", popularity),
        ("/igdb/multiquery", signals),
        (
            "/steam-api/IStoreBrowseService/GetItems/v1/",
            json!({ "response": { "store_items": [reviews(700), reviews(800)] } }),
        ),
    ] {
        Mock::given(path(at)).respond_with(answer(body)).mount(&server).await;
    }
    let mut client = client(&server).await;
    let timeline = "/api/timeline/game/2026/10";
    client.get(timeline).await;
    eventually(&mut client, timeline, |page| page["items"][1]["steam"].is_object() && settled(page))
        .await;
    client.post("/api/library/game/skip", json!({ "items": [{ "id": 8 }] })).await;

    // What was asked about single games since everything stored became old.
    let asked = async |client: &mut Client, job: &str| {
        for table in [
            "titles SET detail_at = 1",
            "steam_reviews SET fetched_at = 1",
            "windows SET expires_at = 1",
        ] {
            sqlx::query(sqlx::AssertSqlSafe(format!("UPDATE {table}")))
                .execute(client.app.db.writer())
                .await
                .unwrap();
        }
        let before = server.received_requests().await.unwrap().len();
        client.put(timeline, json!({})).await;
        let runs = format!("/api/jobs/{job}/runs");
        let earlier = client.get(&runs).await.json.as_array().unwrap().len();
        client.post(&format!("/api/jobs/{job}/run"), json!({})).await;
        eventually(client, &runs, |runs| {
            runs.as_array().unwrap().len() > earlier && runs[0]["finishedAt"].is_i64()
        })
        .await;
        let requests = server.received_requests().await.unwrap().split_off(before);
        let text = |request: &Request| {
            let input =
                request.url.query_pairs().map(|(_, value)| value.into_owned()).collect::<String>();
            input + &String::from_utf8_lossy(&request.body)
        };
        let about =
            |wanted: &str| requests.iter().map(text).filter(|text| text.contains(wanted)).count();
        [
            about("where id = (7)"),
            about("where id = (7,8)"),
            about("\"appid\":700"),
            about("\"appid\":800"),
        ]
    };
    assert_eq!(asked(&mut client, "timelines").await, [1, 0, 1, 0]);
    assert_eq!(asked(&mut client, "steam-reviews").await, [0, 0, 1, 0]);
    client.post("/api/library/game/bring-back", json!({ "ids": [8] })).await;
    assert_eq!(asked(&mut client, "steam-reviews").await, [0, 0, 1, 1]);
}

/// A game that is tracked, and on Steam if it has an app.
async fn track_game(client: &mut Client, id: i64, steam_app_id: Option<i64>, status: &str) {
    client.add_title("game", id, &format!("Game {id}"), "2026-10-07").await;
    let mut tx = client.app.db.write().await.unwrap();
    sqlx::query(
        "UPDATE titles SET steam_app_id = ?2, image_url = 'https://igdb/' || ?1, tint = 'grey',
                refreshed_at = unixepoch() * 1000
          WHERE media = 'game' AND external_id = ?1",
    )
    .bind(id)
    .bind(steam_app_id)
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let change = json!({ "from": "planned", "to": status });
    client.put(&format!("/api/library/game/{id}/status"), change).await;
}

fn grid(id: i64) -> Value {
    json!({ "id": id, "url": format!("https://cdn2.steamgriddb.com/grid/{id}.png"),
            "thumb": format!("https://cdn2.steamgriddb.com/thumb/{id}.jpg"), "author": { "name": "Vera" } })
}

/// Covers in one colour, and how often each original may be read.
async fn serve_covers(server: &MockServer, ids: &[i64]) {
    for id in ids {
        let mut png = std::io::Cursor::new(Vec::new());
        let red = image::RgbImage::from_pixel(600, 900, image::Rgb([200, 30, 30]));
        red.write_to(&mut png, image::ImageFormat::Png).unwrap();
        Mock::given(path(format!("/steamgriddb-cdn/grid/{id}.png")))
            .respond_with(ResponseTemplate::new(200).set_body_bytes(png.into_inner()))
            .expect(1)
            .mount(server)
            .await;
    }
}

fn cover(page: &Value, id: i64) -> Option<&str> {
    let items = page["main"]["items"].as_array().or(page["items"].as_array()).unwrap();
    items.iter().find(|item| item["id"] == id)?["imageUrl"].as_str()
}

const PROGRESS: &str = "/api/progress/game?tab=current";

#[tokio::test]
async fn tracked_games_on_steam_get_the_best_cover_in_one_request() {
    let server = MockServer::start().await;
    serve_covers(&server, &[11]).await;
    // In the order of the question, which is not that of the games.
    Mock::given(path_regex("^/steamgriddb/grids/steam/"))
        .and(header("authorization", "Bearer grid-key"))
        .and(query_param("dimensions", "600x900"))
        .and(query_param("nsfw", "false"))
        .respond_with(|request: &Request| {
            let apps = request.url.path().rsplit('/').next().unwrap().replace("%2C", ",");
            let about = |app: &str| match app {
                "700" => json!({ "success": true, "status": 200, "data": [grid(11)] }),
                "800" => json!({ "success": false, "status": 404, "errors": ["Game not found"] }),
                "900" => json!({ "success": false, "status": 500 }),
                app => panic!("{app} was asked about"),
            };
            let data: Vec<Value> = apps.split(',').map(about).collect();
            ResponseTemplate::new(207).set_body_json(json!({ "success": true, "data": data }))
        })
        .expect(1)
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    for (id, app, status) in [
        (7, Some(700), "watching"),
        (8, Some(800), "watching"),
        (9, Some(900), "watching"),
        // A console game, and one that is skipped.
        (10, None, "watching"),
        (11, Some(1100), "skipped"),
    ] {
        track_game(&mut client, id, app, status).await;
    }

    // Timelines show what is there, and never ask for a cover.
    let timeline = "/api/timeline/game/2026/10";
    client.get(timeline).await;
    let page = eventually(&mut client, timeline, settled).await.json;
    assert_eq!(cover(&page, 7), Some("https://igdb/7"));

    assert_eq!(cover(&client.get(PROGRESS).await.json, 7), Some("https://igdb/7"));
    let found = |page: &Value| cover(page, 7) == Some("/api/covers/pictures/11");
    let page = eventually(&mut client, PROGRESS, found).await.json;
    for id in [8, 9, 10] {
        assert_eq!(cover(&page, id), Some(format!("https://igdb/{id}").as_str()));
    }
    let red = page["main"]["items"].as_array().unwrap().iter().find(|item| item["id"] == 7).unwrap();
    assert!(red["tint"].as_str().unwrap().starts_with("oklch("), "{red}");
    // It is the same everywhere.
    assert!(found(&client.get(timeline).await.json));
    for path in ["/api/titles/game/7", "/api/search?q=game%207"] {
        let text = client.get(path).await.json.to_string();
        assert!(text.contains("/api/covers/pictures/11"), "{path}: {text}");
    }

    let picture = client.get("/api/covers/pictures/11").await;
    assert_eq!(picture.headers["content-type"], "image/jpeg");
    assert!(picture.headers["cache-control"].to_str().unwrap().contains("immutable"));
    assert!(picture.bytes.starts_with(&[0xff, 0xd8, 0xff]));
    // Only pictures that a game uses are read from the other server.
    assert_eq!(client.get("/api/covers/pictures/12").await.status, StatusCode::NOT_FOUND);

    // No answer about a game is not the same as no cover.
    let stored: Vec<i64> = sqlx::query_scalar("SELECT game_id FROM game_covers ORDER BY game_id")
        .fetch_all(&client.app.db.read)
        .await
        .unwrap();
    assert_eq!(stored, [7, 8]);
}

#[tokio::test]
async fn a_chosen_cover_stays_until_the_choice_is_taken_back() {
    let server = MockServer::start().await;
    serve_covers(&server, &[11, 12, 13]).await;
    let about = |ids: &[i64]| {
        let grids: Vec<Value> = ids.iter().map(|id| grid(*id)).collect();
        ResponseTemplate::new(200).set_body_json(json!({ "success": true, "data": grids }))
    };
    // A month later another one is the best. What was offered is kept for a day.
    Mock::given(path("/steamgriddb/grids/steam/700"))
        .respond_with(about(&[11, 12]))
        .up_to_n_times(2)
        .expect(2)
        .mount(&server)
        .await;
    Mock::given(path("/steamgriddb/grids/steam/700"))
        .respond_with(about(&[13, 11, 12]))
        .expect(1)
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    track_game(&mut client, 7, Some(700), "watching").await;
    track_game(&mut client, 8, None, "watching").await;
    let shows = |picture: &'static str| move |page: &Value| cover(page, 7) == Some(picture);
    client.get(PROGRESS).await;
    eventually(&mut client, PROGRESS, shows("/api/covers/pictures/11")).await;

    assert_eq!(client.get("/api/titles/game/7").await.json["coverChoices"], true);
    assert_eq!(client.get("/api/titles/game/8").await.json["coverChoices"], false);
    assert_eq!(client.get("/api/covers/8").await.status, StatusCode::CONFLICT);
    let choices = client.get("/api/covers/7").await.json;
    assert_eq!((&choices["current"], &choices["chosen"]), (&json!(11), &json!(false)));
    assert_eq!(choices["original"], "https://igdb/7");
    assert_eq!(choices["pictures"][1]["author"], "Vera");
    let thumb = format!("{}/steamgriddb-cdn/thumb/12.jpg", server.uri());
    assert_eq!(choices["pictures"][1]["thumb"], thumb);

    let unknown = client.put("/api/covers/7", json!({ "picture": 99 })).await;
    assert_eq!(
        (unknown.status, unknown.json["error"]["code"].as_str()),
        (StatusCode::BAD_REQUEST, Some("unknown_cover"))
    );
    let chosen = client.put("/api/covers/7", json!({ "picture": 12 })).await.json;
    assert_eq!(chosen["imageUrl"], "/api/covers/pictures/12");

    // The job looks again after a month, but not for a cover that was chosen.
    let month_later = async |client: &mut Client| {
        sqlx::query("UPDATE game_covers SET fetched_at = 1")
            .execute(client.app.db.writer())
            .await
            .unwrap();
        let earlier = client.get("/api/jobs/games/runs").await.json.as_array().unwrap().len();
        client.post("/api/jobs/games/run", json!({})).await;
        eventually(client, "/api/jobs/games/runs", |runs| {
            runs.as_array().unwrap().len() > earlier && runs[0]["finishedAt"].is_i64()
        })
        .await
        .json[0]
            .clone()
    };
    month_later(&mut client).await;
    assert!(shows("/api/covers/pictures/12")(&client.get(PROGRESS).await.json));
    let original = client.put("/api/covers/7", json!({ "picture": null })).await.json;
    assert_eq!(original, json!({ "imageUrl": "https://igdb/7", "tint": "grey" }));
    month_later(&mut client).await;
    assert!(shows("https://igdb/7")(&client.get(PROGRESS).await.json));

    let best = client.delete("/api/covers/7").await.json;
    assert_eq!(best["imageUrl"], "/api/covers/pictures/11");
    let run = month_later(&mut client).await;
    assert!(run["summary"].as_str().unwrap().contains("1 cover was looked up"), "{run}");
    assert!(shows("/api/covers/pictures/13")(&client.get(PROGRESS).await.json));
}

#[tokio::test]
async fn a_cover_that_cannot_be_copied_is_not_shown() {
    let server = MockServer::start().await;
    Mock::given(path("/steamgriddb/grids/steam/700"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": [grid(11)] })))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(path("/steamgriddb-cdn/grid/11.png"))
        .respond_with(ResponseTemplate::new(200).set_body_string("<html>"))
        .expect(1)
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    track_game(&mut client, 7, Some(700), "watching").await;
    client.post("/api/jobs/games/run", json!({})).await;
    let runs = eventually(&mut client, "/api/jobs/games/runs", |runs| runs[0]["finishedAt"].is_i64())
        .await
        .json;
    assert_eq!(runs[0]["problems"][0]["title"], "Game 7", "{runs}");
    assert_eq!(runs[0]["problems"][0]["message"], "SteamGridDB sent an answer that could not be read.");
    let row: Option<i64> = sqlx::query_scalar("SELECT game_id FROM game_covers")
        .fetch_optional(&client.app.db.read)
        .await
        .unwrap();
    assert_eq!(row, None);
}

#[tokio::test]
async fn copies_of_covers_are_made_again_and_only_unused_ones_removed() {
    let server = MockServer::start().await;
    serve_covers(&server, &[11]).await;
    let mut client = client(&server).await;
    track_game(&mut client, 7, Some(700), "finished").await;
    sqlx::query(
        "INSERT INTO game_covers(game_id, steam_app_id, picture_id, file, chosen, fetched_at)
         VALUES (7, 700, 11, '11.png', 1, 1)",
    )
    .execute(client.app.db.writer())
    .await
    .unwrap();
    // As after going back to a backup, which has no copies.
    for _ in 0..2 {
        assert_eq!(client.get("/api/covers/pictures/11").await.status, StatusCode::OK);
    }

    let folder = client.app.config.cover_dir();
    let long_ago = std::time::SystemTime::now() - Duration::from_secs(3 * 24 * 60 * 60);
    for (name, old) in [("11.jpg", true), ("98.jpg", false), ("99.jpg", true), ("half.partial", true)] {
        let file = std::fs::File::options().append(true).create(true).open(folder.join(name)).unwrap();
        if old {
            file.set_modified(long_ago).unwrap();
        }
    }
    client.post("/api/jobs/cleanup/run", json!({})).await;
    eventually(&mut client, "/api/jobs", |list| !job(list, "cleanup")["lastRun"].is_null()).await;
    let mut left: Vec<_> =
        std::fs::read_dir(folder).unwrap().map(|file| file.unwrap().file_name()).collect();
    left.sort();
    assert_eq!(left, ["11.jpg", "98.jpg"]);
}

#[tokio::test]
async fn a_missing_key_is_explained_on_the_timeline() {
    let mut client = Client::signed_in().await;
    client.get("/api/timeline/movie/2026/10").await;
    let page = eventually(&mut client, "/api/timeline/movie/2026/10", settled).await.json;
    assert_eq!(page["error"], "TV and movies need a TMDB_ACCESS_TOKEN on the server");
    let jobs = client.get("/api/jobs").await.json;
    let movies =
        jobs["jobs"].as_array().unwrap().iter().find(|job| job["id"] == "movies").unwrap().clone();
    assert_eq!(movies["blocked"], "TV and movies need a TMDB_ACCESS_TOKEN on the server");
    assert_eq!(
        client.post("/api/jobs/movies/run", json!({})).await.status,
        StatusCode::SERVICE_UNAVAILABLE
    );
}

fn job<'a>(list: &'a Value, id: &str) -> &'a Value {
    list["jobs"].as_array().unwrap().iter().find(|job| job["id"] == id).unwrap()
}

#[tokio::test]
async fn searching_stores_titles_and_shows_their_status() {
    let server = MockServer::start().await;
    Mock::given(path("/tenrai/anime"))
        .and(query_param("q", "quiet hour"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(season(vec![anime(5, "2026-10-01"), anime(6, "2020-01-01")], false)),
        )
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    let found = client.get("/api/search/anime?q=quiet%20hour").await.json;
    assert_eq!(ids(&found), [5, 6]);
    client.put("/api/library/anime/6/status", json!({ "from": "planned", "to": "finished" })).await;
    let found = client.get("/api/search/anime?q=quiet%20hour").await.json;
    assert_eq!(found["items"][1]["status"], "finished");
    assert_eq!(client.get("/api/search/anime?q=a").await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn jobs_run_report_and_keep_their_history() {
    let server = MockServer::start().await;
    Mock::given(path(FALL))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(season(vec![anime(1, "2026-10-01")], false)),
        )
        .mount(&server)
        .await;
    Mock::given(path("/tenrai/seasons/2026/summer"))
        .respond_with(ResponseTemplate::new(403))
        .mount(&server)
        .await;
    // The first of the batch is gone, so the rest is asked for without it.
    Mock::given(path("/tenrai/anime/8/full"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    let ended = json!({ "mal_id": 1, "title": "Anime 1", "type": "TV", "status": "Finished Airing", "episodes": 12,
                        "aired": { "from": "2026-10-01T00:00:00+00:00", "to": "2026-12-20T00:00:00+00:00" } });
    Mock::given(path("/tenrai/anime/1/full"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": ended })))
        .expect(1)
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    for period in [3, 4] {
        client.put(&format!("/api/timeline/anime/2026/{period}"), json!({})).await;
    }

    assert_eq!(client.post("/api/jobs/timelines/run", json!({})).await.status, StatusCode::ACCEPTED);
    let done = |id: &'static str| {
        move |list: &Value| job(list, id)["running"].is_null() && !job(list, id)["lastRun"].is_null()
    };
    let list = eventually(&mut client, "/api/jobs", done("timelines")).await.json;
    let run = &job(&list, "timelines")["lastRun"];
    assert_eq!((run["status"].as_str(), run["trigger"].as_str()), (Some("partial"), Some("manual")));
    assert_eq!((run["total"].as_i64(), run["failed"].as_i64()), (Some(2), Some(1)));
    assert_eq!(run["problems"][0]["title"], "Anime, Summer 2026");
    assert_eq!(ids(&client.get("/api/timeline/anime/2026/4").await.json), [1]);

    // Followed anime learn that they ended.
    client.add_title("anime", 8, "Gone", "2026-10-02").await;
    for id in [1, 8] {
        client
            .put(
                &format!("/api/library/anime/{id}/status"),
                json!({ "from": "planned", "to": "watching" }),
            )
            .await;
    }
    // The oldest is asked for first.
    sqlx::query("UPDATE titles SET refreshed_at = IIF(external_id = 8, 1, 2)")
        .execute(client.app.db.writer())
        .await
        .unwrap();
    client.post("/api/jobs/anime/run", json!({})).await;
    let list = eventually(&mut client, "/api/jobs", done("anime")).await.json;
    let run = &job(&list, "anime")["lastRun"];
    assert_eq!((run["status"].as_str(), run["changed"].as_i64()), (Some("succeeded"), Some(1)));
    let progress = client.get("/api/progress/anime?tab=current").await.json;
    assert_eq!(progress["main"]["items"][0]["endedOn"], "2026-12-20");

    client.post("/api/jobs/timelines/run", json!({})).await;
    eventually(&mut client, "/api/jobs/timelines/runs", |runs| runs.as_array().unwrap().len() == 2)
        .await;
}

#[tokio::test]
async fn opening_a_list_refreshes_what_it_shows_once() {
    let server = MockServer::start().await;
    // The first of the batch is gone, so the other is asked for without it.
    Mock::given(path("/tenrai/anime/1/full"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "data": {
            "mal_id": 1, "title": "Anime 1", "type": "TV", "status": "Finished Airing",
            "aired": { "from": "2026-10-01T00:00:00+00:00", "to": "2026-12-20T00:00:00+00:00" } } })))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(path("/tenrai/anime/8/full"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    for (id, name) in [(1, "Anime 1"), (8, "Gone")] {
        client.add_title("anime", id, name, "2026-10-01").await;
        let status = json!({ "from": "planned", "to": "watching" });
        client.put(&format!("/api/library/anime/{id}/status"), status).await;
    }
    sqlx::query("UPDATE titles SET refreshed_at = IIF(external_id = 8, 1, 2)")
        .execute(client.app.db.writer())
        .await
        .unwrap();

    let list = "/api/progress/anime?tab=current";
    let ended = |page: &Value| {
        let items = page["main"]["items"].as_array().unwrap();
        items.iter().any(|item| item["id"] == 1 && item["endedOn"] == "2026-12-20")
    };
    assert!(!ended(&client.get(list).await.json));
    eventually(&mut client, list, ended).await;
    // Neither is due any more, so further visits ask for nothing.
    for path in [list, "/api/overview", list] {
        assert_eq!(client.get(path).await.status, StatusCode::OK);
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

#[tokio::test]
async fn jobs_can_be_stopped_switched_off_and_rescheduled() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path_regex("^/tenrai/"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_delay(Duration::from_secs(8))
                .set_body_json(season(vec![], false)),
        )
        .mount(&server)
        .await;
    let mut client = client(&server).await;
    client.put("/api/timeline/anime/2026/4", json!({})).await;
    client.post("/api/jobs/timelines/run", json!({})).await;
    let again = client.post("/api/jobs/timelines/run", json!({})).await;
    assert_eq!(again.json["error"]["code"], "job_running");
    eventually(&mut client, "/api/jobs", |list| job(list, "timelines")["running"]["total"] == 1).await;
    assert_eq!(client.delete("/api/jobs/timelines/run").await.status, StatusCode::ACCEPTED);
    let list = eventually(&mut client, "/api/jobs", |list| job(list, "timelines")["running"].is_null())
        .await
        .json;
    assert_eq!(job(&list, "timelines")["lastRun"]["status"], "cancelled");
    assert_eq!(client.delete("/api/jobs/timelines/run").await.status, StatusCode::CONFLICT);
    // The timeline it was reading can be refreshed again.
    let page = client.get("/api/timeline/anime/2026/4").await.json;
    assert_eq!(page["syncing"], true);

    let weekly = json!({ "schedule": { "kind": "weekly", "day": "sunday", "at": "04:30" } });
    let list = client.patch("/api/jobs/backup", weekly.clone()).await.json;
    assert_eq!(job(&list, "backup")["schedule"], weekly["schedule"]);
    assert!(job(&list, "backup")["nextRunAt"].is_i64());
    let list = client.patch("/api/jobs/backup", json!({ "enabled": false })).await.json;
    assert_eq!(
        (&job(&list, "backup")["enabled"], &job(&list, "backup")["nextRunAt"]),
        (&json!(false), &Value::Null)
    );
    let refused = client
        .patch("/api/jobs/backup", json!({ "schedule": { "kind": "interval", "minutes": 1 } }))
        .await;
    assert_eq!(refused.json["error"]["code"], "invalid_schedule");
    assert_eq!(client.get("/api/jobs/unknown/runs").await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn backups_are_complete_and_only_seven_are_kept() {
    let mut client = Client::signed_in().await;
    client.add_title("anime", 1, "Kept", "2026-10-01").await;
    let dir = client.app.config.backup_dir();
    std::fs::create_dir_all(&dir).unwrap();
    for day in 1..=9 {
        std::fs::write(dir.join(format!("kronoir-2026-01-0{day}.db")), "old").unwrap();
    }
    std::fs::write(dir.join("notes.txt"), "mine").unwrap();
    client.post("/api/jobs/backup/run", json!({})).await;
    let list = eventually(&mut client, "/api/jobs", |list| !job(list, "backup")["lastRun"].is_null())
        .await
        .json;
    assert_eq!(job(&list, "backup")["lastRun"]["status"], "succeeded", "{list}");
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(names.len(), 8, "{names:?}");
    assert_eq!(
        (names[0].as_str(), names.last().unwrap().as_str()),
        ("kronoir-2026-01-04.db", "notes.txt")
    );

    let copy = kronoir::db::Db::open(&dir.join(&names[6])).await.unwrap();
    let title: String =
        sqlx::query_scalar("SELECT title FROM titles").fetch_one(&copy.read).await.unwrap();
    assert_eq!(title, "Kept");
}

#[tokio::test]
async fn cleaning_up_only_removes_what_nothing_refers_to() {
    let mut client = Client::signed_in().await;
    for (id, name) in [(1, "Followed"), (2, "Forgotten search result")] {
        client.add_title("movie", id, name, "2026-10-01").await;
    }
    client.put("/api/library/movie/1/status", json!({ "from": "planned", "to": "watching" })).await;
    client.post("/api/jobs/cleanup/run", json!({})).await;
    eventually(&mut client, "/api/jobs", |list| !job(list, "cleanup")["lastRun"].is_null()).await;
    let left: Vec<i64> = sqlx::query_scalar("SELECT external_id FROM titles")
        .fetch_all(&client.app.db.read)
        .await
        .unwrap();
    assert_eq!(left, [1]);
    // The device that asked is still signed in.
    assert_eq!(client.get("/api/account/devices").await.json.as_array().unwrap().len(), 1);
}
