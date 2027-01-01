use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};

use super::extract::Body;
use crate::{
    auth::{ClientKey, Owner, Scope, SessionView, TokenView, clear_cookie},
    domain::settings::Settings,
    error::{Error, Result},
    state::AppState,
};

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum AccountState {
    /// No account exists yet.
    Setup,
    SignedOut,
    SignedIn {
        username: String,
    },
}

/// Which metadata providers have credentials.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct ConfiguredProviders {
    tmdb: bool,
    igdb: bool,
    omdb: bool,
    tvdb: bool,
    steamgriddb: bool,
}

/// What the web app needs before it can draw its first screen.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub version: &'static str,
    pub account: AccountState,
    /// Only when signed in.
    pub settings: Option<Settings>,
    pub providers: Option<ConfiguredProviders>,
    /// The number of the last event before all this was read.
    pub events: Option<i64>,
}

pub async fn bootstrap(app: &AppState, owner: Option<&Owner>) -> Result<Bootstrap> {
    let version = env!("CARGO_PKG_VERSION");
    let Some(owner) = owner else {
        let account = if app.accounts.needs_setup().await? {
            AccountState::Setup
        } else {
            AccountState::SignedOut
        };
        return Ok(Bootstrap { version, account, settings: None, providers: None, events: None });
    };
    let events = app.events.last();
    let config = &app.config;
    Ok(Bootstrap {
        version,
        account: AccountState::SignedIn { username: owner.username.clone() },
        settings: Some(app.settings.load().await?),
        providers: Some(ConfiguredProviders {
            tmdb: config.tmdb_access_token.is_some(),
            igdb: config.igdb_client_id.is_some() && config.igdb_client_secret.is_some(),
            omdb: config.omdb_api_key.is_some(),
            tvdb: config.tvdb_api_key.is_some(),
            steamgriddb: config.steamgriddb_api_key.is_some(),
        }),
        events: Some(events),
    })
}

pub async fn get_bootstrap(State(app): State<AppState>, headers: HeaderMap) -> Result<Json<Bootstrap>> {
    let owner = app.sessions.authenticate(&headers).await?;
    Ok(Json(bootstrap(&app, owner.as_ref()).await?))
}

#[derive(Deserialize)]
pub struct SetUp {
    code: String,
    username: String,
    password: String,
}

pub async fn set_up(
    State(app): State<AppState>,
    client: ClientKey,
    headers: HeaderMap,
    Body(input): Body<SetUp>,
) -> Result<Response> {
    app.throttle.check(&client)?;
    let created = app.accounts.create_owner(&input.code, &input.username, &input.password).await;
    if let Err(Error::Forbidden(_)) = created {
        app.throttle.failed(client);
    }
    let user_id = created?;
    tracing::info!("the owner account was created");
    signed_in(&app, user_id, &headers).await
}

#[derive(Deserialize)]
pub struct LogIn {
    username: String,
    password: String,
}

pub async fn log_in(
    State(app): State<AppState>,
    client: ClientKey,
    headers: HeaderMap,
    Body(input): Body<LogIn>,
) -> Result<Response> {
    app.throttle.check(&client)?;
    match app.accounts.verify(&input.username, &input.password).await? {
        Some(user_id) => {
            app.throttle.succeeded(&client);
            signed_in(&app, user_id, &headers).await
        }
        None => {
            app.throttle.failed(client);
            Err(Error::bad_request("wrong_credentials", "that name and password do not match"))
        }
    }
}

async fn signed_in(app: &AppState, user_id: i64, headers: &HeaderMap) -> Result<Response> {
    let cookie = app.sessions.start(user_id, headers).await?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response())
}

pub async fn log_out(State(app): State<AppState>, headers: HeaderMap, owner: Owner) -> Result<Response> {
    app.sessions.end(&owner, owner.session_id).await?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, clear_cookie(&headers))]).into_response())
}

#[derive(Deserialize)]
pub struct ChangePassword {
    current: String,
    new: String,
}

/// Also signs out every other device, in case one of them is the reason.
pub async fn change_password(
    State(app): State<AppState>,
    owner: Owner,
    client: ClientKey,
    Body(input): Body<ChangePassword>,
) -> Result<StatusCode> {
    app.throttle.check(&client)?;
    let changed = app.accounts.change_password(owner.user_id, &input.current, &input.new).await;
    if let Err(Error::BadRequest { code: "wrong_password", .. }) = changed {
        app.throttle.failed(client);
    }
    changed?;
    app.sessions.end_others(&owner).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn devices(State(app): State<AppState>, owner: Owner) -> Result<Json<Vec<SessionView>>> {
    Ok(Json(app.sessions.list(&owner).await?))
}

pub async fn end_device(
    State(app): State<AppState>,
    owner: Owner,
    Path(id): Path<i64>,
) -> Result<StatusCode> {
    app.sessions.end(&owner, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn end_other_devices(State(app): State<AppState>, owner: Owner) -> Result<StatusCode> {
    app.sessions.end_others(&owner).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn tokens(State(app): State<AppState>, _owner: Owner) -> Result<Json<Vec<TokenView>>> {
    Ok(Json(app.tokens.list().await?))
}

#[derive(Deserialize)]
pub struct CreateToken {
    name: String,
    scope: Scope,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct CreatedToken {
    token: TokenView,
    /// Shown once; only its hash is stored.
    secret: String,
}

pub async fn create_token(
    State(app): State<AppState>,
    _owner: Owner,
    Body(input): Body<CreateToken>,
) -> Result<Json<CreatedToken>> {
    let (token, secret) = app.tokens.create(&input.name, input.scope).await?;
    Ok(Json(CreatedToken { token, secret }))
}

pub async fn revoke_token(
    State(app): State<AppState>,
    _owner: Owner,
    Path(id): Path<i64>,
) -> Result<StatusCode> {
    app.tokens.revoke(id).await?;
    Ok(StatusCode::NO_CONTENT)
}
