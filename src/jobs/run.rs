//! One run of a job: its progress while it works and its record afterwards.

use std::{
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};

use super::{HISTORY, JobId};
use crate::{
    clock::now_ms,
    db::Db,
    domain::media::text_enum,
    error::Result,
    events::{Event, Events},
};

/// Problems kept with a run; the count goes on.
const MAX_PROBLEMS: usize = 20;

text_enum! { Trigger { Schedule = "schedule", Manual = "manual" } }

text_enum! {
    RunStatus {
        Running = "running",
        Succeeded = "succeeded",
        /// Some items failed.
        Partial = "partial",
        Failed = "failed",
        Cancelled = "cancelled",
        /// The server stopped in the middle.
        Interrupted = "interrupted",
    }
}

/// Something a run could not do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct Problem {
    pub title: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts", rename = "JobRun"))]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub id: i64,
    pub trigger: Trigger,
    pub status: RunStatus,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    /// Items worked through so far, out of `total`.
    pub done: i64,
    pub total: i64,
    /// Items that brought something new.
    pub changed: i64,
    pub failed: i64,
    pub summary: String,
    #[sqlx(json, rename = "errors")]
    pub problems: Vec<Problem>,
}

const COLUMNS: &str =
    "id, trigger, status, started_at, finished_at, done, total, changed, failed, summary, errors";

pub(super) struct Run {
    db: Db,
    events: Events,
    job: JobId,
    record: Mutex<RunRecord>,
    announced: Mutex<Instant>,
}

impl Run {
    pub fn new(db: Db, events: Events, job: JobId, trigger: Trigger) -> Self {
        Self {
            db,
            events,
            job,
            record: Mutex::new(RunRecord {
                id: 0,
                trigger,
                status: RunStatus::Running,
                started_at: now_ms(),
                finished_at: None,
                done: 0,
                total: 0,
                changed: 0,
                failed: 0,
                summary: String::new(),
                problems: Vec::new(),
            }),
            announced: Mutex::new(Instant::now()),
        }
    }

    fn lock(&self) -> MutexGuard<'_, RunRecord> {
        self.record.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn record(&self) -> RunRecord {
        self.lock().clone()
    }

    pub async fn begin(&self) -> Result<()> {
        let RunRecord { trigger, started_at, .. } = self.record();
        let mut tx = self.db.write().await?;
        let id = sqlx::query_scalar(
            "INSERT INTO job_runs(job_id, trigger, status, started_at) VALUES (?1, ?2, 'running', ?3) RETURNING id",
        )
        .bind(self.job)
        .bind(trigger)
        .bind(started_at)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        self.lock().id = id;
        Ok(())
    }

    /// Tells how many items there are.
    pub fn expect(&self, total: usize) {
        self.lock().total = total as i64;
        self.announce();
    }

    /// Counts finished items and how many of them brought something new.
    pub fn done(&self, items: usize, changed: usize) {
        {
            let mut record = self.lock();
            record.done += items as i64;
            record.changed += changed as i64;
        }
        self.announce();
    }

    pub fn failed(&self, items: usize, title: impl Into<String>, error: impl std::fmt::Display) {
        {
            let mut record = self.lock();
            record.done += items as i64;
            record.failed += items as i64;
            if record.problems.len() < MAX_PROBLEMS {
                record
                    .problems
                    .push(Problem { title: title.into(), message: super::sentence(&error.to_string()) });
            }
        }
        self.announce();
    }

    /// Browsers hear about progress once a second at most.
    fn announce(&self) {
        let mut announced = self.announced.lock().unwrap_or_else(PoisonError::into_inner);
        if announced.elapsed() >= Duration::from_secs(1) {
            *announced = Instant::now();
            self.events.send(Event::Jobs);
        }
    }

    pub fn outcome(&self) -> RunStatus {
        let record = self.lock();
        match record.failed {
            0 => RunStatus::Succeeded,
            failed if failed < record.done => RunStatus::Partial,
            _ => RunStatus::Failed,
        }
    }

    pub async fn finish(&self, status: RunStatus, summary: String) -> Result<()> {
        let record = {
            let mut record = self.lock();
            record.status = status;
            record.summary = summary;
            record.finished_at = Some(now_ms());
            record.clone()
        };
        let mut tx = self.db.write().await?;
        sqlx::query(
            "UPDATE job_runs SET status = ?2, finished_at = ?3, done = ?4, total = ?5, changed = ?6,
                 failed = ?7, summary = ?8, errors = ?9 WHERE id = ?1",
        )
        .bind(record.id)
        .bind(record.status)
        .bind(record.finished_at)
        .bind(record.done)
        .bind(record.total)
        .bind(record.changed)
        .bind(record.failed)
        .bind(&record.summary)
        .bind(serde_json::to_string(&record.problems)?)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "DELETE FROM job_runs WHERE job_id = ?1 AND id NOT IN
                 (SELECT id FROM job_runs WHERE job_id = ?1 ORDER BY id DESC LIMIT ?2)",
        )
        .bind(self.job)
        .bind(HISTORY)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(job = %self.job, status = %record.status, done = record.done, changed = record.changed,
            failed = record.failed, "a job ended");
        Ok(())
    }
}

/// Closes runs that a stopped server left open.
pub(super) async fn mark_interrupted(db: &Db) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query(
        "UPDATE job_runs SET status = 'interrupted', finished_at = ?1, summary = 'The server was stopped.'
          WHERE status = 'running'",
    )
    .bind(now_ms())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

pub(super) async fn latest(db: &Db, job: JobId) -> Result<Option<RunRecord>> {
    Ok(history(db, job, 1).await?.pop())
}

pub(super) async fn history(db: &Db, job: JobId, limit: i64) -> Result<Vec<RunRecord>> {
    let query = format!(
        "SELECT {COLUMNS} FROM job_runs WHERE job_id = ?1 AND status <> 'running' ORDER BY id DESC LIMIT ?2"
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(query)).bind(job).bind(limit).fetch_all(&db.read).await?)
}
