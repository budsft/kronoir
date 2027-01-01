//! Covers of games from SteamGridDB, and choosing one.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;

use super::extract::Body;
use crate::{
    auth::Owner,
    covers::{Cover, CoverChoices},
    error::Result,
    state::AppState,
};

pub async fn choices(
    State(app): State<AppState>,
    _owner: Owner,
    Path(game): Path<i64>,
) -> Result<Json<CoverChoices>> {
    Ok(Json(app.sync.cover_choices(game).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    /// `None` is IGDB's own cover.
    picture: Option<i64>,
}

pub async fn choose(
    State(app): State<AppState>,
    _owner: Owner,
    Path(game): Path<i64>,
    Body(choice): Body<Choice>,
) -> Result<Json<Cover>> {
    Ok(Json(app.sync.choose_cover(game, choice.picture).await?))
}

pub async fn reset(
    State(app): State<AppState>,
    _owner: Owner,
    Path(game): Path<i64>,
) -> Result<Json<Cover>> {
    Ok(Json(app.sync.reset_cover(game).await?))
}

pub async fn picture(
    State(app): State<AppState>,
    _owner: Owner,
    Path(picture): Path<i64>,
) -> Result<Response> {
    let headers = [
        (header::CONTENT_TYPE, HeaderValue::from_static("image/jpeg")),
        // Another picture has another number.
        (header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=31536000, immutable")),
    ];
    Ok((headers, app.sync.cover_picture(picture).await?).into_response())
}
