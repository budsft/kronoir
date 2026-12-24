use std::sync::Arc;

use tokio_util::sync::CancellationToken;

use crate::{
    auth::{Accounts, Sessions, Throttle, Tokens},
    catalog::Catalog,
    config::Config,
    db::Db,
    error::Result,
    events::Events,
    library::Library,
    settings::SettingsStore,
};

pub type AppState = Arc<App>;

/// Everything request handlers and jobs share.
pub struct App {
    pub config: Config,
    pub db: Db,
    pub events: Events,
    pub accounts: Accounts,
    pub sessions: Sessions,
    pub tokens: Tokens,
    pub throttle: Throttle,
    pub settings: SettingsStore,
    pub library: Library,
    pub catalog: Catalog,
    /// Cancelled when the server starts shutting down.
    pub shutdown: CancellationToken,
}

impl App {
    pub async fn new(config: Config) -> Result<AppState> {
        let db = Db::open(&config.database_path()).await?;
        let events = Events::default();
        let settings = SettingsStore::new(db.clone(), events.clone());
        Ok(Arc::new(Self {
            accounts: Accounts::new(db.clone(), config.setup_code.clone()),
            sessions: Sessions::new(db.clone()),
            tokens: Tokens::new(db.clone()),
            throttle: Throttle::default(),
            library: Library::new(db.clone(), events.clone(), settings.clone()),
            catalog: Catalog::new(db.clone(), settings.clone()),
            settings,
            shutdown: CancellationToken::new(),
            events,
            db,
            config,
        }))
    }
}
