//! Runtime configuration, read once from the environment.

use std::{net::SocketAddr, path::PathBuf};

/// Provider origins. Overridable so tests can point at a local fake server.
#[derive(Debug, Clone)]
pub struct Endpoints {
    pub tenrai: String,
    pub tmdb: String,
    pub omdb: String,
    pub tvdb: String,
    pub igdb: String,
    pub twitch_token: String,
    pub steam_api: String,
    pub steam_store: String,
    pub steam_hunters: String,
    /// When set, achievement images are fetched from here instead of Steam's CDN.
    pub steam_cdn: Option<String>,
    pub steamgriddb: String,
    pub steamgriddb_cdn: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            tenrai: "https://api.tenrai.org/v1".into(),
            tmdb: "https://api.themoviedb.org/3".into(),
            omdb: "https://www.omdbapi.com".into(),
            tvdb: "https://api4.thetvdb.com/v4".into(),
            igdb: "https://api.igdb.com/v4".into(),
            twitch_token: "https://id.twitch.tv/oauth2/token".into(),
            steam_api: "https://api.steampowered.com".into(),
            steam_store: "https://store.steampowered.com".into(),
            steam_hunters: "https://steamhunters.com".into(),
            steam_cdn: None,
            steamgriddb: "https://www.steamgriddb.com/api/v2".into(),
            steamgriddb_cdn: "https://cdn2.steamgriddb.com".into(),
        }
    }
}

impl Endpoints {
    /// Every provider served by one local origin, for tests.
    pub fn local(origin: &str) -> Self {
        Self {
            tenrai: format!("{origin}/tenrai"),
            tmdb: format!("{origin}/tmdb"),
            omdb: format!("{origin}/omdb"),
            tvdb: format!("{origin}/tvdb"),
            igdb: format!("{origin}/igdb"),
            twitch_token: format!("{origin}/twitch/token"),
            steam_api: format!("{origin}/steam-api"),
            steam_store: format!("{origin}/steam-store"),
            steam_hunters: format!("{origin}/steam-hunters"),
            steam_cdn: Some(format!("{origin}/steam-cdn")),
            steamgriddb: format!("{origin}/steamgriddb"),
            steamgriddb_cdn: format!("{origin}/steamgriddb-cdn"),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub bind: SocketAddr,
    pub data_dir: PathBuf,
    /// Fixed first-run code. Without it a random one is printed to the log.
    pub setup_code: Option<String>,
    pub tmdb_access_token: Option<String>,
    pub igdb_client_id: Option<String>,
    pub igdb_client_secret: Option<String>,
    pub omdb_api_key: Option<String>,
    pub tvdb_api_key: Option<String>,
    pub steamgriddb_api_key: Option<String>,
    pub endpoints: Endpoints,
    /// Runs the job scheduler. Off in tests that drive jobs directly.
    pub run_jobs: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            bind: SocketAddr::from(([127, 0, 0, 1], 8700)),
            data_dir: PathBuf::from("data"),
            setup_code: None,
            tmdb_access_token: None,
            igdb_client_id: None,
            igdb_client_secret: None,
            omdb_api_key: None,
            tvdb_api_key: None,
            steamgriddb_api_key: None,
            endpoints: Endpoints::default(),
            run_jobs: true,
        }
    }
}

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|value| value.trim().to_owned()).filter(|value| !value.is_empty())
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let defaults = Self::default();
        let bind = match var("KRONOIR_BIND") {
            Some(value) => value
                .parse()
                .map_err(|error| format!("KRONOIR_BIND is not a host:port address: {error}"))?,
            None => defaults.bind,
        };
        Ok(Self {
            bind,
            data_dir: var("KRONOIR_DATA_DIR").map_or(defaults.data_dir, PathBuf::from),
            setup_code: var("KRONOIR_SETUP_CODE"),
            tmdb_access_token: var("TMDB_ACCESS_TOKEN"),
            igdb_client_id: var("IGDB_CLIENT_ID"),
            igdb_client_secret: var("IGDB_CLIENT_SECRET"),
            omdb_api_key: var("OMDB_API_KEY"),
            tvdb_api_key: var("TVDB_API_KEY"),
            steamgriddb_api_key: var("STEAMGRIDDB_API_KEY"),
            endpoints: var("KRONOIR_FAKE_PROVIDERS")
                .map_or(defaults.endpoints, |origin| Endpoints::local(&origin)),
            run_jobs: var("KRONOIR_JOBS").as_deref() != Some("off"),
        })
    }

    pub fn database_path(&self) -> PathBuf {
        self.data_dir.join("kronoir.db")
    }

    pub fn asset_dir(&self) -> PathBuf {
        self.data_dir.join("assets")
    }

    pub fn cover_dir(&self) -> PathBuf {
        self.data_dir.join("covers")
    }

    pub fn backup_dir(&self) -> PathBuf {
        self.data_dir.join("backups")
    }
}
