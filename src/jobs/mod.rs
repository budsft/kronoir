//! Work that runs on a schedule: what there is, when it runs and how it went.

mod run;
mod schedule;
mod tasks;

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use jiff::{Timestamp, tz::TimeZone};
use serde::{Deserialize, Serialize};
use tokio::sync::{Notify, Semaphore};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::{
    activity::images::Images,
    catalog::Catalog,
    clock::now_ms,
    db::Db,
    domain::media::text_enum,
    error::{Error, Result},
    events::{Event, Events},
    settings::SettingsStore,
    sync::Sync,
};

use run::Run;
pub use run::{Problem, RunRecord, RunStatus, Trigger};
pub use schedule::{Schedule, Weekday};

/// Jobs that run at the same time. The providers' own limits do the rest.
const PARALLEL: usize = 3;
/// Runs kept for each job.
const HISTORY: i64 = 50;

text_enum! {
    JobId {
        Timelines = "timelines",
        Anime = "anime",
        Shows = "shows",
        Movies = "movies",
        Games = "games",
        SteamReviews = "steam-reviews",
        Scores = "scores",
        AchievementImages = "achievement-images",
        Cleanup = "cleanup",
        Backup = "backup",
    }
}

impl JobId {
    fn name(self) -> &'static str {
        match self {
            Self::Timelines => "Timelines",
            Self::Anime => "Anime you follow",
            Self::Shows => "Shows you follow",
            Self::Movies => "Movies you follow",
            Self::Games => "Games you follow",
            Self::SteamReviews => "Steam reviews",
            Self::Scores => "IMDb, Rotten Tomatoes and Metacritic",
            Self::AchievementImages => "Achievement pictures",
            Self::Cleanup => "Cleanup",
            Self::Backup => "Backup",
        }
    }

    fn description(self) -> &'static str {
        match self {
            Self::Timelines => {
                "Reads the seasons and months on your shelves again once they are out of date."
            }
            Self::Anime => "Updates broadcast times, episode counts and end dates.",
            Self::Shows => {
                "Updates the latest and next episode, new seasons and whether a show has ended."
            }
            Self::Movies => "Updates release dates and details of movies you have not finished.",
            Self::Games => {
                "Updates release dates and details of games you have not finished, and looks for covers."
            }
            Self::SteamReviews => "Counts the reviews of games on your timelines and in your library.",
            Self::Scores => "Updates the scores of shows and movies in your library.",
            Self::AchievementImages => "Looks up where Steam keeps the pictures of your achievements.",
            Self::Cleanup => {
                "Clears expired sign-ins, old job history and titles nothing refers to, and frees their space."
            }
            Self::Backup => "Saves a copy of the database and keeps the last 7.",
        }
    }

    fn default_schedule(self) -> Schedule {
        match self {
            Self::Timelines => Schedule::hours(2),
            Self::Anime => Schedule::hours(6),
            Self::Cleanup => Schedule::daily("03:30"),
            Self::Backup => Schedule::daily("04:00"),
            Self::Shows => Schedule::daily("05:00"),
            Self::Movies => Schedule::daily("05:15"),
            Self::Games => Schedule::daily("05:30"),
            Self::SteamReviews => Schedule::daily("05:45"),
            Self::Scores => Schedule::daily("06:00"),
            Self::AchievementImages => Schedule::daily("06:15"),
        }
    }
}

/// A job as the settings page shows it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct JobState {
    pub id: JobId,
    pub name: &'static str,
    pub description: &'static str,
    pub enabled: bool,
    pub schedule: Schedule,
    pub default_schedule: Schedule,
    pub next_run_at: Option<i64>,
    /// Why the job cannot run, such as a missing key.
    pub blocked: Option<&'static str>,
    pub running: Option<RunRecord>,
    pub last_run: Option<RunRecord>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct JobList {
    /// The zone clock times are in, e.g. "Europe/London".
    pub time_zone: String,
    pub jobs: Vec<JobState>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct JobChange {
    pub enabled: Option<bool>,
    pub schedule: Option<Schedule>,
}

/// What is stored about a job's plan; missing jobs follow their default.
struct Plan {
    enabled: bool,
    schedule: Schedule,
    next_run_at: Option<i64>,
}

struct Running {
    run: Arc<Run>,
    stop: CancellationToken,
}

pub struct Jobs {
    db: Db,
    events: Events,
    settings: SettingsStore,
    catalog: Catalog,
    sync: Arc<Sync>,
    images: Arc<Images>,
    backup_dir: PathBuf,
    zone: TimeZone,
    running: Mutex<HashMap<JobId, Running>>,
    slots: Semaphore,
    changed: Notify,
    tasks: TaskTracker,
    shutdown: CancellationToken,
}

impl Jobs {
    pub fn new(sync: Arc<Sync>, images: Arc<Images>, backup_dir: PathBuf) -> Self {
        Self {
            db: sync.db.clone(),
            events: sync.events.clone(),
            settings: sync.settings.clone(),
            catalog: sync.catalog.clone(),
            shutdown: sync.shutdown.clone(),
            sync,
            images,
            backup_dir,
            zone: TimeZone::system(),
            running: Mutex::default(),
            slots: Semaphore::new(PARALLEL),
            changed: Notify::new(),
            tasks: TaskTracker::new(),
        }
    }

    fn running(&self) -> MutexGuard<'_, HashMap<JobId, Running>> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Starts due jobs until the server stops.
    pub async fn run_scheduler(self: Arc<Self>) {
        if let Err(error) = run::mark_interrupted(&self.db).await {
            tracing::error!(%error, "unfinished job runs could not be closed");
        }
        // Lets the server answer its first requests before work piles up.
        let mut pause = Duration::from_secs(20);
        loop {
            tokio::select! {
                () = tokio::time::sleep(pause) => {}
                () = self.changed.notified() => {}
                () = self.shutdown.cancelled() => break,
            }
            pause = match self.start_due().await {
                Ok(pause) => pause,
                Err(error) => {
                    tracing::error!(%error, "the job schedule could not be read");
                    Duration::from_secs(60)
                }
            };
        }
        self.tasks.close();
        self.tasks.wait().await;
    }

    /// Starts what is due and returns how long to wait before looking again.
    async fn start_due(self: &Arc<Self>) -> Result<Duration> {
        let now = now_ms();
        // Looking at least once a minute also survives a sleeping computer.
        let mut next = now + 60_000;
        for job in JobId::ALL {
            let plan = self.plan(*job).await?;
            if !plan.enabled || self.blocked(*job).is_some() {
                continue;
            }
            let due = match plan.next_run_at {
                Some(at) => at,
                None => self.store_plan(*job, &plan).await?,
            };
            if due <= now {
                // Planned first, so a job that fails to start cannot loop.
                self.store_plan(*job, &plan).await?;
                match self.start(*job, Trigger::Schedule).await {
                    Ok(()) | Err(Error::Conflict { .. }) => {}
                    Err(error) => tracing::error!(%job, %error, "a job could not be started"),
                }
            } else {
                next = next.min(due);
            }
        }
        Ok(Duration::from_millis(u64::try_from(next - now).unwrap_or(0).max(250)))
    }

    async fn plan(&self, job: JobId) -> Result<Plan> {
        let stored: Option<(bool, String, Option<i64>)> =
            sqlx::query_as("SELECT enabled, schedule, next_run_at FROM jobs WHERE id = ?1")
                .bind(job)
                .fetch_optional(&self.db.read)
                .await?;
        Ok(match stored {
            Some((enabled, schedule, next_run_at)) => Plan {
                enabled,
                schedule: serde_json::from_str(&schedule).unwrap_or_else(|_| job.default_schedule()),
                next_run_at,
            },
            None => Plan { enabled: true, schedule: job.default_schedule(), next_run_at: None },
        })
    }

    /// Saves a plan with its next run counted from now, and returns that.
    async fn store_plan(&self, job: JobId, plan: &Plan) -> Result<i64> {
        let next = plan.schedule.next(Timestamp::now(), &self.zone).as_millisecond();
        let mut tx = self.db.write().await?;
        sqlx::query(
            "INSERT INTO jobs(id, enabled, schedule, next_run_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, schedule = excluded.schedule,
                 next_run_at = excluded.next_run_at, updated_at = excluded.updated_at",
        )
        .bind(job)
        .bind(plan.enabled)
        .bind(serde_json::to_string(&plan.schedule)?)
        .bind(plan.enabled.then_some(next))
        .bind(now_ms())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(next)
    }

    pub async fn change(&self, job: JobId, change: JobChange) -> Result<()> {
        let mut plan = self.plan(job).await?;
        if let Some(schedule) = change.schedule {
            schedule.validate()?;
            plan.schedule = schedule;
        }
        plan.enabled = change.enabled.unwrap_or(plan.enabled);
        self.store_plan(job, &plan).await?;
        self.changed.notify_one();
        self.events.send(Event::Jobs);
        Ok(())
    }

    pub async fn list(&self) -> Result<JobList> {
        let mut jobs = Vec::with_capacity(JobId::ALL.len());
        for job in JobId::ALL {
            let plan = self.plan(*job).await?;
            let running = self.running().get(job).map(|running| running.run.record());
            jobs.push(JobState {
                id: *job,
                name: job.name(),
                description: job.description(),
                enabled: plan.enabled,
                next_run_at: plan.next_run_at.filter(|_| plan.enabled),
                schedule: plan.schedule,
                default_schedule: job.default_schedule(),
                blocked: self.blocked(*job),
                running,
                last_run: run::latest(&self.db, *job).await?,
            });
        }
        Ok(JobList { time_zone: self.zone.iana_name().unwrap_or("UTC").to_owned(), jobs })
    }

    /// Finished runs, newest first.
    pub async fn history(&self, job: JobId) -> Result<Vec<RunRecord>> {
        run::history(&self.db, job, 20).await
    }

    /// Starts a job now. It keeps running after this returns.
    pub async fn start(self: &Arc<Self>, job: JobId, trigger: Trigger) -> Result<()> {
        if let Some(reason) = self.blocked(job) {
            return Err(Error::NotConfigured(reason));
        }
        let run = Arc::new(Run::new(self.db.clone(), self.events.clone(), job, trigger));
        let stop = CancellationToken::new();
        {
            let mut running = self.running();
            if running.contains_key(&job) {
                return Err(Error::conflict(
                    "job_running",
                    format!("{} is already running", job.name()),
                ));
            }
            running.insert(job, Running { run: run.clone(), stop: stop.clone() });
        }
        if let Err(error) = run.begin().await {
            self.running().remove(&job);
            return Err(error);
        }
        self.events.send(Event::Jobs);
        let jobs = self.clone();
        self.tasks.spawn(async move { jobs.execute(job, run, stop).await });
        Ok(())
    }

    async fn execute(self: Arc<Self>, job: JobId, run: Arc<Run>, stop: CancellationToken) {
        let work = async {
            let _slot = self.slots.acquire().await.expect("the slots are never closed");
            self.perform(job, &run).await
        };
        // Dropping the work releases everything it holds and rolls back
        // whatever it had not finished writing.
        let ended = tokio::select! {
            result = work => match result {
                Ok(summary) => run.finish(run.outcome(), summary).await,
                Err(error) => {
                    tracing::warn!(%job, %error, "a job failed");
                    run.finish(RunStatus::Failed, sentence(&error.to_string())).await
                }
            },
            () = stop.cancelled() => run.finish(RunStatus::Cancelled, "Stopped.".into()).await,
            () = self.shutdown.cancelled() => {
                run.finish(RunStatus::Interrupted, "The server was stopped.".into()).await
            }
        };
        if let Err(error) = ended {
            tracing::error!(%job, %error, "a job's result could not be stored");
        }
        self.running().remove(&job);
        self.events.send(Event::Jobs);
    }

    pub fn stop(&self, job: JobId) -> Result<()> {
        match self.running().get(&job) {
            Some(running) => {
                running.stop.cancel();
                Ok(())
            }
            None => Err(Error::conflict("job_not_running", format!("{} is not running", job.name()))),
        }
    }

    fn blocked(&self, job: JobId) -> Option<&'static str> {
        let missing = self.sync.providers.missing();
        match job {
            JobId::Shows | JobId::Movies => missing.tmdb,
            JobId::Games => missing.igdb,
            JobId::Scores => missing.omdb.or(missing.tmdb),
            _ => None,
        }
    }
}

/// Makes jobs due at once, for the next time the scheduler looks.
pub async fn run_soon(db: &Db, jobs: &[JobId]) -> Result<()> {
    let mut tx = db.write().await?;
    for job in jobs {
        sqlx::query(
            "INSERT INTO jobs(id, enabled, schedule, next_run_at, updated_at) VALUES (?1, 1, ?2, ?3, ?3)
             ON CONFLICT(id) DO UPDATE SET next_run_at = IIF(enabled, excluded.next_run_at, NULL)",
        )
        .bind(job)
        .bind(serde_json::to_string(&job.default_schedule())?)
        .bind(now_ms())
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

fn sentence(text: &str) -> String {
    let mut characters = text.chars();
    let first = characters.next().map(|first| first.to_uppercase().to_string()).unwrap_or_default();
    format!("{first}{}.", characters.as_str().trim_end_matches('.'))
}
