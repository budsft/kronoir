use axum::{Json, extract::State};
use serde_json::Value;

use super::extract::Body;
use crate::{auth::Owner, domain::settings::Settings, error::Result, state::AppState};

pub async fn load(State(app): State<AppState>, _owner: Owner) -> Result<Json<Settings>> {
    Ok(Json(app.settings.load().await?))
}

/// Takes a JSON merge patch and returns the whole document.
pub async fn patch(
    State(app): State<AppState>,
    _owner: Owner,
    Body(patch): Body<Value>,
) -> Result<Json<Settings>> {
    Ok(Json(app.settings.patch(&patch).await?))
}
