//! Timeline, progress, journey, overview and library routes.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};

use super::extract::{Body, Zone};
use crate::{
    auth::Owner,
    catalog::{TimelinePage, TimelineYear},
    details::TitlePage,
    domain::media::{Media, Period},
    error::Result,
    journey::{self, JourneyItem},
    library::{LibraryEntry, ReviewInput, SkipItem, StatusChange},
    overview::{self, Overview},
    progress::{self, ProgressPage, Tab, Viewer},
    state::AppState,
};

pub async fn get_overview(
    State(app): State<AppState>,
    _owner: Owner,
    Zone(zone): Zone,
) -> Result<Json<Overview>> {
    let overview = overview::overview(&app.db, &Viewer::new(zone)).await?;
    let shown = [&overview.on_today, &overview.in_rotation, &overview.coming_up];
    app.sync.freshen(shown.into_iter().flatten().map(|item| (item.media, item.id)));
    Ok(Json(overview))
}

#[derive(Deserialize)]
pub struct TabQuery {
    tab: Tab,
}

pub async fn get_progress(
    State(app): State<AppState>,
    _owner: Owner,
    Zone(zone): Zone,
    Path(media): Path<Media>,
    Query(query): Query<TabQuery>,
) -> Result<Json<ProgressPage>> {
    let settings = app.settings.load().await?;
    let progress = &settings.shelf(media).progress;
    let page = progress::page(&app.db, media, query.tab, progress, &Viewer::new(zone)).await?;
    let shown = [&page.airing.items, &page.main.items];
    app.sync.freshen(shown.into_iter().flatten().map(|item| (item.media, item.id)));
    Ok(Json(page))
}

pub async fn get_journey(
    State(app): State<AppState>,
    _owner: Owner,
    Zone(zone): Zone,
    Path(media): Path<Media>,
) -> Result<Json<Vec<JourneyItem>>> {
    Ok(Json(journey::items(&app.db, media, &Viewer::new(zone)).await?))
}

pub async fn get_timeline(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, year, period)): Path<(Media, i16, u8)>,
) -> Result<Json<TimelinePage>> {
    let period = Period::new(media, year, period)?;
    // Asked first, so a refresh that ends meanwhile is not missed.
    let syncing = app.sync.open_period(period).await?;
    Ok(Json(TimelinePage { syncing, ..app.catalog.page(period).await? }))
}

/// Reads a season or month from its provider again, however fresh it is.
pub async fn refresh_timeline(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, year, period)): Path<(Media, i16, u8)>,
) -> Result<StatusCode> {
    app.sync.refresh_period(Period::new(media, year, period)?).await?;
    Ok(StatusCode::ACCEPTED)
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct AddedPeriod {
    year: i16,
    period: u8,
}

/// The seasons or months on a shelf, newest first.
pub async fn get_added(
    State(app): State<AppState>,
    _owner: Owner,
    Path(media): Path<Media>,
) -> Result<Json<Vec<AddedPeriod>>> {
    let added = app.catalog.added(media).await?;
    Ok(Json(
        added
            .into_iter()
            .map(|period| AddedPeriod { year: period.year, period: period.number })
            .collect(),
    ))
}

pub async fn get_timeline_year(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, year)): Path<(Media, i16)>,
) -> Result<Json<TimelineYear>> {
    Period::new(media, year, 1)?;
    Ok(Json(app.catalog.year(media, year).await?))
}

pub async fn add_period(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, year, period)): Path<(Media, i16, u8)>,
) -> Result<StatusCode> {
    app.catalog.add(Period::new(media, year, period)?).await?;
    app.settings.enable_shelf(media).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove_period(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, year, period)): Path<(Media, i16, u8)>,
) -> Result<StatusCode> {
    app.catalog.remove(Period::new(media, year, period)?).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn change_status(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, id)): Path<(Media, i64)>,
    Body(change): Body<StatusChange>,
) -> Result<Json<LibraryEntry>> {
    app.sync.require_title(media, id).await?;
    Ok(Json(app.library.change_status(media, id, change).await?))
}

pub async fn get_title(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, id)): Path<(Media, i64)>,
) -> Result<Json<TitlePage>> {
    Ok(Json(app.sync.title_page(media, id).await?))
}

/// Reads a title from its providers again, however fresh it is.
pub async fn refresh_title(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, id)): Path<(Media, i64)>,
) -> Result<StatusCode> {
    app.sync.refresh_title_now(media, id).await?;
    Ok(StatusCode::ACCEPTED)
}

#[derive(Deserialize)]
pub struct SkipMany {
    items: Vec<SkipItem>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct Skipped {
    ids: Vec<i64>,
}

pub async fn skip_many(
    State(app): State<AppState>,
    _owner: Owner,
    Path(media): Path<Media>,
    Body(input): Body<SkipMany>,
) -> Result<Json<Skipped>> {
    Ok(Json(Skipped { ids: app.library.skip_not_started(media, &input.items).await? }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BringBack {
    ids: Vec<i64>,
}

pub async fn bring_back(
    State(app): State<AppState>,
    _owner: Owner,
    Path(media): Path<Media>,
    Body(input): Body<BringBack>,
) -> Result<StatusCode> {
    app.library.bring_back(media, &input.ids).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn save_review(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, id)): Path<(Media, i64)>,
    Body(input): Body<ReviewInput>,
) -> Result<Json<LibraryEntry>> {
    app.sync.require_title(media, id).await?;
    Ok(Json(app.library.save_review(media, id, input).await?))
}

pub async fn delete_review(
    State(app): State<AppState>,
    _owner: Owner,
    Path((media, id)): Path<(Media, i64)>,
) -> Result<StatusCode> {
    app.library.delete_review(media, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
