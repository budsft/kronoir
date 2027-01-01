//! Finding titles at the providers, and the filters TMDB offers.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};

use crate::{
    auth::Owner,
    cache,
    clock::DAY,
    covers,
    domain::media::{Media, Status},
    error::{Error, Result},
    providers::{Lane, tmdb::LocaleOptions},
    search,
    state::AppState,
    titles::{self, TitleCard},
};

const MAX_QUERY: usize = 100;

#[derive(Deserialize)]
pub struct SearchQuery {
    q: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct SearchResults {
    items: Vec<TitleCard>,
}

fn checked(query: &str) -> Result<&str> {
    let text = query.trim();
    if (2..=MAX_QUERY).contains(&text.chars().count()) {
        Ok(text)
    } else {
        Err(Error::bad_request("invalid_query", "a search needs 2 to 100 characters"))
    }
}

/// Titles that are stored already, on every shelf.
pub async fn known(
    State(app): State<AppState>,
    _owner: Owner,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResults>> {
    Ok(Json(SearchResults { items: search::known(&app.db, checked(&query.q)?).await? }))
}

/// Titles by name, in the provider's order of relevance.
pub async fn at_provider(
    State(app): State<AppState>,
    _owner: Owner,
    Path(media): Path<Media>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResults>> {
    let text = checked(&query.q)?;
    let ids = app.sync.search(media, text).await?;
    let statuses = titles::statuses(&app.db, media, &ids).await?;
    let mut items = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some(row) = titles::find(&app.db, media, id).await? {
            let status = statuses.get(&id).copied().unwrap_or(Status::Planned);
            items.push(TitleCard::new(row, status));
        }
    }
    covers::dress(&app.db, &mut items).await?;
    Ok(Json(SearchResults { items }))
}

/// The countries and languages TV and movies can be narrowed to.
pub async fn locales(State(app): State<AppState>, _owner: Owner) -> Result<Json<LocaleOptions>> {
    const KEY: &str = "tmdb-locales";
    if let Some(options) = cache::get(&app.db, KEY).await? {
        return Ok(Json(options));
    }
    let options = app.sync.providers.tmdb.locales(Lane::Page).await?;
    cache::put(&app.db, KEY, &options, 90 * DAY).await?;
    Ok(Json(options))
}
