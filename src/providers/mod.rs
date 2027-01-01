//! The outside services Kronoir reads from.

mod gate;
pub mod igdb;
pub mod omdb;
mod origin;
pub mod steam;
pub mod steamgriddb;
pub mod steamhunters;
pub mod tenrai;
pub mod tmdb;
mod transport;
pub mod tvdb;

use std::time::Duration;

pub use gate::{Gate, Lane, Limits};
pub use transport::ProviderError;

use crate::{
    config::Config,
    domain::media::Media,
    error::{Error, Result},
};

const USER_AGENT: &str = concat!("Kronoir/", env!("CARGO_PKG_VERSION"), " (self-hosted media tracker)");

pub struct Providers {
    pub tenrai: tenrai::Tenrai,
    pub tmdb: tmdb::Tmdb,
    pub omdb: omdb::Omdb,
    pub tvdb: tvdb::Tvdb,
    pub igdb: igdb::Igdb,
    pub steam: steam::Steam,
    pub steam_hunters: steamhunters::SteamHunters,
    pub steamgriddb: steamgriddb::SteamGridDb,
}

impl Providers {
    pub fn new(config: &Config) -> Result<Self> {
        // A provider that moved must fail instead of leading somewhere else.
        let http = http_client(reqwest::redirect::Policy::none())?;
        let endpoints = config.endpoints.clone();
        let igdb = config.igdb_client_id.clone().zip(config.igdb_client_secret.clone());
        Ok(Self {
            tenrai: tenrai::Tenrai::new(http.clone(), endpoints.tenrai),
            tmdb: tmdb::Tmdb::new(http.clone(), endpoints.tmdb, config.tmdb_access_token.clone()),
            omdb: omdb::Omdb::new(http.clone(), endpoints.omdb, config.omdb_api_key.clone()),
            tvdb: tvdb::Tvdb::new(http.clone(), endpoints.tvdb, config.tvdb_api_key.clone()),
            igdb: igdb::Igdb::new(http.clone(), endpoints.igdb, endpoints.twitch_token, igdb),
            steam_hunters: steamhunters::SteamHunters::new(http.clone(), endpoints.steam_hunters),
            steamgriddb: steamgriddb::SteamGridDb::new(
                http.clone(),
                endpoints.steamgriddb,
                config.steamgriddb_api_key.clone(),
            ),
            steam: steam::Steam::new(http, endpoints.steam_api, endpoints.steam_store),
        })
    }
}

/// What cannot be used, and which key it needs.
#[derive(Debug, Clone, Copy)]
pub struct Missing {
    pub tmdb: Option<&'static str>,
    pub igdb: Option<&'static str>,
    pub omdb: Option<&'static str>,
}

impl Missing {
    pub fn for_media(self, media: Media) -> Option<&'static str> {
        match media {
            Media::Anime => None,
            Media::Tv | Media::Movie => self.tmdb,
            Media::Game => self.igdb,
        }
    }
}

impl Providers {
    pub fn missing(&self) -> Missing {
        Missing { tmdb: self.tmdb.missing(), igdb: self.igdb.missing(), omdb: self.omdb.missing() }
    }
}

pub fn http_client(redirects: reqwest::redirect::Policy) -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(6))
        .redirect(redirects)
        .build()
        .map_err(|error| Error::internal("could not prepare the HTTP client", error))
}
