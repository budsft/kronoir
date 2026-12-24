use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};

use super::extract::Body;
use crate::{
    auth::Owner,
    error::Result,
    jobs::{JobChange, JobId, JobList, RunRecord, Trigger},
    state::AppState,
};

pub async fn list(State(app): State<AppState>, _owner: Owner) -> Result<Json<JobList>> {
    Ok(Json(app.jobs.list().await?))
}

pub async fn history(
    State(app): State<AppState>,
    _owner: Owner,
    Path(job): Path<JobId>,
) -> Result<Json<Vec<RunRecord>>> {
    Ok(Json(app.jobs.history(job).await?))
}

/// Turns a job on or off, or changes when it runs.
pub async fn change(
    State(app): State<AppState>,
    _owner: Owner,
    Path(job): Path<JobId>,
    Body(change): Body<JobChange>,
) -> Result<Json<JobList>> {
    app.jobs.change(job, change).await?;
    Ok(Json(app.jobs.list().await?))
}

pub async fn start(
    State(app): State<AppState>,
    _owner: Owner,
    Path(job): Path<JobId>,
) -> Result<StatusCode> {
    app.jobs.start(job, Trigger::Manual).await?;
    Ok(StatusCode::ACCEPTED)
}

pub async fn stop(
    State(app): State<AppState>,
    _owner: Owner,
    Path(job): Path<JobId>,
) -> Result<StatusCode> {
    app.jobs.stop(job)?;
    Ok(StatusCode::ACCEPTED)
}
