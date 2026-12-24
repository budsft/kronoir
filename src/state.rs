use std::sync::Arc;

use tokio_util::sync::CancellationToken;

use crate::{
    auth::{Accounts, Sessions, Throttle, Tokens},
    catalog::Catalog,
    config::Config,
    db::Db,
    error::Result,
    events::Events,
    jobs::Jobs,
    library::Library,
    settings::SettingsStore,
    sync::Sync,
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
    pub sync: Arc<Sync>,
    pub jobs: Arc<Jobs>,
    /// Cancelled when the server starts shutting down.
    pub shutdown: CancellationToken,
}

impl App {
    pub async fn new(config: Config) -> Result<AppState> {
        let db = Db::open(&config.database_path()).await?;
        let events = Events::default();
        let settings = SettingsStore::new(db.clone(), events.clone());
        let library = Library::new(db.clone(), events.clone(), settings.clone());
        let catalog = Catalog::new(db.clone(), settings.clone());
        let shutdown = CancellationToken::new();
        let sync = Arc::new(Sync::new(
            &config,
            db.clone(),
            events.clone(),
            settings.clone(),
            catalog.clone(),
            library.clone(),
            shutdown.clone(),
        )?);
        let jobs = Jobs::new(
            db.clone(),
            events.clone(),
            settings.clone(),
            catalog.clone(),
            sync.clone(),
            config.backup_dir(),
            shutdown.clone(),
        );
        Ok(Arc::new(Self {
            accounts: Accounts::new(db.clone(), config.setup_code.clone()),
            sessions: Sessions::new(db.clone()),
            tokens: Tokens::new(db.clone()),
            throttle: Throttle::default(),
            library,
            catalog,
            sync,
            jobs: Arc::new(jobs),
            settings,
            shutdown,
            events,
            db,
            config,
        }))
    }
}
