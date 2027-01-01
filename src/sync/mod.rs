//! Reads from the providers and stores what they say.
//!
//! Pages never wait for a provider when something is stored: they show that,
//! a refresh runs in the background, and an event tells the browser when it is
//! done. The jobs use the same functions, in the slower lane.

mod covers;
mod followed;
mod played;
mod tints;
mod titles;
mod tvdb;
mod windows;

use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use tokio::sync::Semaphore;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

pub use tints::tint_of;

use crate::{
    catalog::{Catalog, Part},
    config::Config,
    db::Db,
    domain::media::Media,
    error::Result,
    events::Events,
    library::Library,
    providers::Providers,
    settings::SettingsStore,
};

/// After a failure, opening the same thing again does not ask at once.
const RETRY_AFTER: Duration = Duration::from_secs(90);

/// One thing that can be refreshed.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum Target {
    Window(Part),
    Title(Media, i64),
    /// Followed titles of a shelf, for the pages that list them.
    Followed(Media),
    /// Covers of the games a page lists.
    Covers,
}

#[derive(Default)]
struct Activity {
    running: HashSet<Target>,
    failed: HashMap<Target, Instant>,
}

pub struct Sync {
    pub(crate) db: Db,
    pub(crate) events: Events,
    pub(crate) settings: SettingsStore,
    pub(crate) catalog: Catalog,
    library: Library,
    pub providers: Providers,
    images: reqwest::Client,
    cover_dir: PathBuf,
    cover_host: String,
    copying: Semaphore,
    starting: tokio::sync::Mutex<()>,
    activity: Mutex<Activity>,
    tasks: TaskTracker,
    pub(crate) shutdown: CancellationToken,
}

impl Sync {
    pub fn new(
        config: &Config,
        db: Db,
        events: Events,
        settings: SettingsStore,
        catalog: Catalog,
        library: Library,
        shutdown: CancellationToken,
    ) -> Result<Self> {
        Ok(Self {
            providers: Providers::new(config)?,
            images: crate::providers::http_client(reqwest::redirect::Policy::limited(3))?,
            cover_dir: config.cover_dir(),
            cover_host: config.endpoints.steamgriddb_cdn.clone(),
            copying: Semaphore::new(4),
            starting: tokio::sync::Mutex::new(()),
            db,
            events,
            settings,
            catalog,
            library,
            activity: Mutex::default(),
            tasks: TaskTracker::new(),
            shutdown,
        })
    }

    fn activity(&self) -> MutexGuard<'_, Activity> {
        self.activity.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_running(&self, target: &Target) -> bool {
        self.activity().running.contains(target)
    }

    /// Claims a target, unless somebody else is refreshing it already.
    fn claim(self: &Arc<Self>, target: Target) -> Option<Claim> {
        self.activity().running.insert(target.clone()).then(|| Claim {
            sync: self.clone(),
            target,
            failed: false,
        })
    }

    fn failed_recently(&self, target: &Target) -> bool {
        self.activity().failed.get(target).is_some_and(|failed| failed.elapsed() < RETRY_AFTER)
    }

    /// Runs in the background until it is done or the server stops.
    pub(crate) fn spawn(self: &Arc<Self>, work: impl Future<Output = ()> + Send + 'static) {
        let shutdown = self.shutdown.clone();
        self.tasks.spawn(async move {
            tokio::select! {
                () = work => {}
                () = shutdown.cancelled() => {}
            }
        });
    }

    /// Waits for background work to notice that the server is stopping.
    pub async fn stopped(&self) {
        self.tasks.close();
        self.tasks.wait().await;
    }
}

/// Keeps a target marked as being refreshed, also when the work is cancelled.
struct Claim {
    sync: Arc<Sync>,
    target: Target,
    failed: bool,
}

impl Drop for Claim {
    fn drop(&mut self) {
        let mut activity = self.sync.activity();
        activity.running.remove(&self.target);
        activity.failed.retain(|_, failed| failed.elapsed() < RETRY_AFTER);
        if self.failed {
            activity.failed.insert(self.target.clone(), Instant::now());
        } else {
            activity.failed.remove(&self.target);
        }
    }
}
