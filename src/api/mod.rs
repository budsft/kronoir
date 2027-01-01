//! HTTP surface. `/api/*` serves the web app and needs a session cookie;
//! `/api/v1/*` takes uploads from Krotrek and needs a token.

pub mod account;
pub mod activity;
mod covers;
mod events;
mod extract;
mod guard;
mod jobs;
mod search;
mod settings;
mod shelf;
pub mod v1;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    middleware,
    routing::{delete, get, patch, post, put},
};
use serde::Serialize;
use tower_http::{catch_panic::CatchPanicLayer, compression::CompressionLayer};

use crate::{
    error::{Error, Result},
    state::AppState,
    web,
};

const MAX_BODY: usize = 256 * 1024;

pub fn router(app: AppState) -> Router {
    let ui = Router::new()
        .route("/bootstrap", get(account::get_bootstrap))
        .route("/setup", post(account::set_up))
        .route("/login", post(account::log_in))
        .route("/logout", post(account::log_out))
        .route("/account/password", post(account::change_password))
        .route("/account/devices", get(account::devices).delete(account::end_other_devices))
        .route("/account/devices/{id}", delete(account::end_device))
        .route("/account/tokens", get(account::tokens).post(account::create_token))
        .route("/account/tokens/{id}", delete(account::revoke_token))
        .route("/settings", get(settings::load).patch(settings::patch))
        .route("/overview", get(shelf::get_overview))
        .route("/progress/{media}", get(shelf::get_progress))
        .route("/journey/{media}", get(shelf::get_journey))
        .route("/timeline/{media}", get(shelf::get_added))
        .route("/timeline/{media}/{year}", get(shelf::get_timeline_year))
        .route(
            "/timeline/{media}/{year}/{period}",
            get(shelf::get_timeline).put(shelf::add_period).delete(shelf::remove_period),
        )
        .route("/timeline/{media}/{year}/{period}/refresh", post(shelf::refresh_timeline))
        .route("/titles/{media}/{id}", get(shelf::get_title))
        .route("/titles/{media}/{id}/refresh", post(shelf::refresh_title))
        .route("/library/{media}/skip", post(shelf::skip_many))
        .route("/library/{media}/bring-back", post(shelf::bring_back))
        .route("/library/{media}/{id}/status", put(shelf::change_status))
        .route("/library/{media}/{id}/review", put(shelf::save_review).delete(shelf::delete_review))
        .route("/activity/{app_id}", get(activity::activity))
        .route("/activity/{app_id}/achievements", get(activity::achievements))
        .route("/activity/{app_id}/achievements/image", get(activity::achievement_image))
        .route("/covers/{game}", get(covers::choices).put(covers::choose).delete(covers::reset))
        .route("/covers/pictures/{picture}", get(covers::picture))
        .route("/search", get(search::known))
        .route("/search/{media}", get(search::at_provider))
        .route("/locales", get(search::locales))
        .route("/jobs", get(jobs::list))
        .route("/jobs/{id}", patch(jobs::change))
        .route("/jobs/{id}/runs", get(jobs::history))
        .route("/jobs/{id}/run", post(jobs::start).delete(jobs::stop))
        .route("/events", get(events::follow))
        .fallback(unknown_route)
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::from_fn(guard::same_origin))
        .layer(middleware::from_fn(guard::no_store));

    Router::new()
        .nest("/api/v1", v1::router())
        .nest("/api", ui)
        .merge(v1::health())
        .route("/healthz", get(health))
        .fallback(get(web::serve))
        .with_state(app)
        // Only for what is made on request; the files of the web app come compressed.
        .layer(CompressionLayer::new())
        .layer(middleware::from_fn(guard::security_headers))
        .layer(middleware::from_fn(guard::log_request))
        .layer(CatchPanicLayer::custom(guard::panicked))
}

pub(crate) async fn unknown_route() -> Error {
    Error::not_found("unknown_route", "there is nothing at this address")
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
}

async fn health(State(app): State<AppState>) -> Result<Json<Health>> {
    app.db.ping().await?;
    Ok(Json(Health { status: "ok" }))
}
