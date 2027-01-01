//! The API Krotrek uploads to. It is Krollect's, unchanged: addresses, fields
//! and error codes are a contract with clients that are already installed.

use std::time::Duration;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use tower::{ServiceBuilder, limit::GlobalConcurrencyLimitLayer};
use tower_http::limit::RequestBodyLimitLayer;

use super::extract::Body;
use crate::{
    activity::{
        assets::{Asset, MAX_ASSET},
        read::{self, AchievementList, GameList, GameProgress, GameSummary, Lock, Order, SessionList},
        store::{self, CatalogStored, ProgressStored},
        upload::{self, CatalogUpload, GameRef, Lookup, ProgressUpload},
    },
    auth::{Bearer, Scope},
    error::{Error, ErrorCode, Result},
    events::Event,
    state::AppState,
};

const KIB: usize = 1024;
/// Requests handled at the same time, over all addresses together.
const PARALLEL: usize = 256;

pub fn router() -> Router<AppState> {
    let limit = |bytes| RequestBodyLimitLayer::new(bytes);
    Router::new()
        .route("/sync/progress", post(sync_progress).layer(limit(256 * KIB)))
        .route("/assets/missing", post(missing_assets).layer(limit(256 * KIB)))
        .route("/assets/{sha256}", put(upload_asset).get(download_asset).layer(limit(MAX_ASSET)))
        .route("/games", get(games))
        .route("/games/summaries", post(summaries).layer(limit(64 * KIB)))
        .route("/games/{source}/{game}", get(summary))
        .route("/games/{source}/{game}/progress", get(progress))
        .route("/games/{source}/{game}/sessions", get(sessions))
        .route("/games/{source}/{game}/achievements", get(achievements))
        .route("/games/{source}/{game}/achievement-image", get(achievement_image))
        .route(
            "/games/{source}/{game}/catalogs/{language}",
            put(upload_catalog).layer(limit(4 * KIB * KIB)),
        )
        .fallback(super::unknown_route)
        .layer(DefaultBodyLimit::disable())
        .layer(middleware::from_fn(too_large_as_json))
        .layer(
            ServiceBuilder::new()
                .layer(GlobalConcurrencyLimitLayer::new(PARALLEL))
                .layer(middleware::from_fn(time_limit)),
        )
        .layer(middleware::from_fn(super::guard::no_store))
}

/// Outside the limits above, so a busy server is not taken for a broken one.
pub fn health() -> Router<AppState> {
    Router::new()
        .route("/health/live", get(async || Json(Health { status: "ok", database: None, assets: None })))
        .route("/health/ready", get(ready))
        .route("/openapi.json", get(openapi))
}

async fn time_limit(request: Request, next: Next) -> Response {
    tokio::time::timeout(Duration::from_secs(30), next.run(request))
        .await
        .unwrap_or_else(|_| Error::RequestTimeout.into_response())
}

/// The body limit answers in plain text; every other error is JSON.
async fn too_large_as_json(request: Request, next: Next) -> Response {
    let response = next.run(request).await;
    let plain = response.extensions().get::<ErrorCode>().is_none();
    if response.status() == StatusCode::PAYLOAD_TOO_LARGE && plain {
        Error::PayloadTooLarge.into_response()
    } else {
        response
    }
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    database: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    assets: Option<&'static str>,
}

async fn ready(State(app): State<AppState>) -> Result<Json<Health>> {
    app.db.ping().await?;
    tokio::fs::metadata(app.assets.root())
        .await
        .map_err(|error| Error::internal("the asset directory is not ready", error))?;
    Ok(Json(Health { status: "ok", database: Some("ok"), assets: Some("ok") }))
}

async fn openapi() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "application/json")], include_str!("openapi.json"))
}

async fn sync_progress(
    State(app): State<AppState>,
    bearer: Bearer,
    Body(upload): Body<ProgressUpload>,
) -> Result<Json<ProgressStored>> {
    bearer.require(Scope::Ingest)?;
    let stored = store::save_progress(&app.db, &upload).await?;
    let new = stored.sessions.inserted + stored.achievements.inserted + stored.achievements.updated;
    if new > 0 {
        app.events.send(Event::Activity);
    }
    if stored.sessions.inserted > 0
        && let Some(last) = upload.sessions.iter().map(|session| session.ended_at.0).max()
    {
        app.sync.sessions_arrived(last);
    }
    tracing::info!(app_id = upload.game.source_game_id, new, "play activity was received");
    Ok(Json(stored))
}

async fn upload_catalog(
    State(app): State<AppState>,
    bearer: Bearer,
    Path((source, game, language)): Path<(String, String, String)>,
    Body(upload): Body<CatalogUpload>,
) -> Result<Json<CatalogStored>> {
    bearer.require(Scope::Ingest)?;
    let game = GameRef::new(source, game)?;
    let mut stored = store::save_catalog(&app.db, &game, &language, &upload).await?;
    for (hash, length) in store::catalog_assets(&app.db, &game, &language, &upload.provider).await? {
        let present = match length {
            Some(length) => app.assets.is_present(&hash, length).await,
            None => false,
        };
        if !present {
            stored.missing_asset_hashes.push(hash);
        }
    }
    if stored.counts.inserted + stored.counts.updated > 0 {
        app.events.send(Event::Activity);
    }
    Ok(Json(stored))
}

#[derive(Deserialize)]
struct Hashes {
    hashes: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MissingAssets {
    missing_asset_hashes: Vec<String>,
}

async fn missing_assets(
    State(app): State<AppState>,
    bearer: Bearer,
    Body(Hashes { hashes }): Body<Hashes>,
) -> Result<Json<MissingAssets>> {
    bearer.require(Scope::Ingest)?;
    if hashes.len() > upload::MAX_HASHES {
        return Err(Error::bad_request(
            "too_many_hashes",
            format!("at most {} hashes may be checked", upload::MAX_HASHES),
        ));
    }
    hashes.iter().try_for_each(|hash| upload::check_sha256(hash))?;
    let mut missing = Vec::new();
    for hash in hashes {
        if !app.assets.is_intact(&hash).await {
            missing.push(hash);
        }
    }
    Ok(Json(MissingAssets { missing_asset_hashes: missing }))
}

async fn upload_asset(
    State(app): State<AppState>,
    bearer: Bearer,
    Path(hash): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode> {
    bearer.require(Scope::Ingest)?;
    let mime = headers
        .get(header::CONTENT_TYPE)
        .ok_or_else(|| Error::bad_request("missing_content_type", "Content-Type is required"))?
        .to_str()
        .ok()
        .filter(|mime| !mime.contains(';'))
        .ok_or_else(|| {
            Error::bad_request(
                "invalid_content_type",
                "Content-Type must be a supported image mime type without parameters",
            )
        })?;
    app.assets.store(&hash, mime, &body).await?;
    Ok(StatusCode::OK)
}

async fn download_asset(
    State(app): State<AppState>,
    bearer: Bearer,
    Path(hash): Path<String>,
    headers: HeaderMap,
) -> Result<Response> {
    bearer.require(Scope::Read)?;
    let Asset { mime, bytes } = app.assets.read(&hash).await?;
    let etag = format!("\"{hash}\"");
    let caching = [
        (header::CACHE_CONTROL, "private, max-age=31536000, immutable".to_owned()),
        (header::ETAG, etag.clone()),
    ];
    if headers.get(header::IF_NONE_MATCH).is_some_and(|value| value.as_bytes() == etag.as_bytes()) {
        return Ok((StatusCode::NOT_MODIFIED, caching).into_response());
    }
    Ok((caching, [(header::CONTENT_TYPE, mime)], bytes).into_response())
}

fn in_range(limit: i64, most: i64) -> Result<i64> {
    if (1..=most).contains(&limit) {
        Ok(limit)
    } else {
        Err(Error::bad_request("invalid_limit", format!("limit must be between 1 and {most}")))
    }
}

#[derive(Deserialize)]
struct Paging {
    #[serde(default = "Paging::usual")]
    limit: i64,
    cursor: Option<String>,
}

impl Paging {
    fn usual() -> i64 {
        50
    }
}

async fn games(
    State(app): State<AppState>,
    bearer: Bearer,
    Query(paging): Query<Paging>,
) -> Result<Json<GameList>> {
    bearer.require(Scope::Read)?;
    let limit = in_range(paging.limit, 100)?;
    Ok(Json(read::games(&app.db, limit, paging.cursor.as_deref()).await?))
}

#[derive(Serialize)]
struct Summaries {
    games: Vec<GameSummary>,
}

async fn summaries(
    State(app): State<AppState>,
    bearer: Bearer,
    Body(lookup): Body<Lookup>,
) -> Result<Json<Summaries>> {
    bearer.require(Scope::Read)?;
    Ok(Json(Summaries { games: read::summaries(&app.db, &lookup.games()?).await? }))
}

async fn summary(
    State(app): State<AppState>,
    bearer: Bearer,
    Path((source, game)): Path<(String, String)>,
) -> Result<Json<GameSummary>> {
    bearer.require(Scope::Read)?;
    Ok(Json(read::summary(&app.db, &GameRef::new(source, game)?).await?))
}

fn english() -> String {
    "english".into()
}

#[derive(Deserialize)]
struct InLanguage {
    #[serde(default = "english")]
    language: String,
}

async fn progress(
    State(app): State<AppState>,
    bearer: Bearer,
    Path((source, game)): Path<(String, String)>,
    Query(InLanguage { language }): Query<InLanguage>,
) -> Result<Json<GameProgress>> {
    bearer.require(Scope::Read)?;
    upload::check_language(&language)?;
    Ok(Json(read::progress(&app.db, &GameRef::new(source, game)?, &language).await?))
}

async fn sessions(
    State(app): State<AppState>,
    bearer: Bearer,
    Path((source, game)): Path<(String, String)>,
    Query(paging): Query<Paging>,
) -> Result<Json<SessionList>> {
    bearer.require(Scope::Read)?;
    let game = GameRef::new(source, game)?;
    let limit = in_range(paging.limit, 1000)?;
    Ok(Json(read::sessions(&app.db, &game, limit, paging.cursor.as_deref()).await?))
}

#[derive(Deserialize)]
struct AchievementQuery {
    #[serde(default = "english")]
    language: String,
    #[serde(default = "AchievementQuery::unlocked")]
    state: Lock,
    #[serde(default = "AchievementQuery::usual")]
    limit: i64,
    cursor: Option<String>,
}

impl AchievementQuery {
    fn unlocked() -> Lock {
        Lock::Unlocked
    }

    fn usual() -> i64 {
        48
    }
}

async fn achievements(
    State(app): State<AppState>,
    bearer: Bearer,
    Path((source, game)): Path<(String, String)>,
    Query(query): Query<AchievementQuery>,
) -> Result<Json<AchievementList>> {
    bearer.require(Scope::Read)?;
    let game = GameRef::new(source, game)?;
    upload::check_language(&query.language)?;
    let limit = in_range(query.limit, 100)? as usize;
    let cursor = query.cursor.as_deref();
    let order = match query.state {
        Lock::Unlocked => Order::Latest,
        Lock::Locked => Order::Rarest,
    };
    Ok(Json(read::achievement_page(&app.db, &game, &query.language, order, limit, cursor).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImageQuery {
    #[serde(default = "english")]
    language: String,
    achievement_key: String,
}

async fn achievement_image(
    State(app): State<AppState>,
    bearer: Bearer,
    Path((source, game)): Path<(String, String)>,
    Query(query): Query<ImageQuery>,
) -> Result<Response> {
    bearer.require(Scope::Read)?;
    let game = GameRef::new(source, game)?;
    upload::check_language(&query.language)?;
    upload::check_key(&query.achievement_key)?;
    Ok(picture(app.images.picture(&game, &query.language, &query.achievement_key).await?))
}

pub(super) fn picture(asset: Asset) -> Response {
    let headers = [
        (header::CONTENT_TYPE, HeaderValue::from_static(asset.mime)),
        (header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=86400")),
    ];
    (headers, asset.bytes).into_response()
}
