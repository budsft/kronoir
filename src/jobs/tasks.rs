//! What each job does.

use std::{path::Path, sync::Arc};

use futures_util::{StreamExt, stream};
use jiff::tz::TimeZone;

use super::{JobId, Jobs, run::Run};
use crate::{
    activity::{images, upload::GameRef},
    catalog::Part,
    clock::{DAY, HOUR, now_ms, today},
    domain::media::{Media, Period},
    error::{Error, Result},
    events::Event,
    providers::{Lane, tenrai},
};

/// Backups kept, one a day.
const BACKUPS: usize = 7;
/// OMDb allows 1,000 requests a day, which opened pages also draw from.
const SCORES_PER_RUN: i64 = 500;

fn count(number: usize, one: &str, many: &str) -> String {
    format!("{number} {}", if number == 1 { one } else { many })
}

fn period_name(period: Period) -> String {
    const MONTHS: [&str; 12] = [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];
    let name = if period.media.uses_seasons() {
        ["Winter", "Spring", "Summer", "Fall"][usize::from(period.number - 1) % 4]
    } else {
        MONTHS[usize::from(period.number - 1) % 12]
    };
    format!("{}, {name} {}", period.media.label(), period.year)
}

impl Jobs {
    /// Runs a job to its end and describes what it did.
    pub(super) async fn perform(&self, job: JobId, run: &Run) -> Result<String> {
        match job {
            JobId::Timelines => self.refresh_timelines(run).await,
            JobId::Anime => self.refresh_anime(run).await,
            JobId::Shows => self.refresh_one_by_one(run, Media::Tv).await,
            JobId::Movies => self.refresh_one_by_one(run, Media::Movie).await,
            JobId::Games => self.refresh_games(run).await,
            JobId::SteamReviews => self.refresh_steam_reviews(run).await,
            JobId::Scores => self.refresh_scores(run).await,
            JobId::AchievementImages => self.look_up_achievement_images(run).await,
            JobId::Cleanup => self.clean_up(run).await,
            JobId::Backup => back_up(&self.db, &self.backup_dir, run).await,
        }
    }

    async fn refresh_timelines(&self, run: &Run) -> Result<String> {
        let settings = self.settings.load().await?;
        let missing = self.sync.providers.missing();
        let mut due: Vec<Part> = Vec::new();
        let mut current = 0;
        for media in Media::ALL {
            if missing.for_media(*media).is_some() {
                continue;
            }
            for period in self.catalog.added(*media).await? {
                for part in Part::of(period, &settings) {
                    let window = self.catalog.find_window(&part).await?;
                    if window
                        .and_then(|window| window.expires_at)
                        .is_none_or(|expires| expires <= now_ms())
                    {
                        due.push(part);
                    } else {
                        current += 1;
                    }
                }
            }
        }
        run.expect(due.len());
        stream::iter(&due)
            .for_each_concurrent(3, async |part| match self.sync.sync_part(Lane::Job, part).await {
                Ok(read) => run.done(1, usize::from(read)),
                Err(error) => run.failed(1, period_name(part.period), error),
            })
            .await;
        Ok(match due.len() {
            0 if current == 0 => "There are no timelines on your shelves yet.".into(),
            0 => "Every timeline was up to date.".into(),
            due => format!("{} out of date.", count(due, "timeline was", "timelines were")),
        })
    }

    /// Unfinished titles of a shelf that were not refreshed since `active`,
    /// or, once nothing about them moves any more, since `settled`.
    async fn followed(
        &self,
        media: Media,
        moving: &str,
        active: i64,
        settled: i64,
    ) -> Result<Vec<(i64, String)>> {
        let query = format!(
            "SELECT t.external_id, t.title FROM library l
               JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
              WHERE l.media = ?1 AND l.status IN ('planned', 'watching', 'stashed')
                AND t.refreshed_at < IIF({moving}, ?2, ?3)
              ORDER BY t.refreshed_at"
        );
        let now = now_ms();
        Ok(sqlx::query_as(sqlx::AssertSqlSafe(query))
            .bind(media)
            .bind(now - active)
            .bind(now - settled)
            .fetch_all(&self.db.read)
            .await?)
    }

    async fn refresh_anime(&self, run: &Run) -> Result<String> {
        let moving = "COALESCE(t.airing_status, '') NOT LIKE '%finished%'";
        let due = self.followed(Media::Anime, moving, 2 * HOUR, 7 * DAY).await?;
        run.expect(due.len());
        for batch in due.chunks(tenrai::BATCH) {
            let ids: Vec<i64> = batch.iter().map(|(id, _)| *id).collect();
            match self.sync.refresh_anime(Lane::Job, &ids).await {
                Ok(changed) => {
                    run.done(ids.len(), changed);
                    self.events.send(Event::Titles { media: Media::Anime, ids });
                }
                Err(error) => run.failed(ids.len(), count(ids.len(), "title", "titles"), error),
            }
        }
        Ok(checked(due.len(), run))
    }

    async fn refresh_one_by_one(&self, run: &Run, media: Media) -> Result<String> {
        let moving = if media == Media::Tv {
            "COALESCE(t.airing_status, '') NOT IN ('Ended', 'Canceled')"
        } else {
            "COALESCE(t.released_on, '9999') > date('now', '-1 year')"
        };
        let due = self.followed(media, moving, 20 * HOUR, 30 * DAY).await?;
        run.expect(due.len());
        let sync = &self.sync;
        stream::iter(&due)
            .for_each_concurrent(4, async |(id, title)| {
                match sync.refresh_tracked(Lane::Job, media, *id).await {
                    Ok(changed) => run.done(1, usize::from(changed)),
                    Err(error) => run.failed(1, title, error),
                }
            })
            .await;
        if !due.is_empty() {
            self.events.send(Event::Titles { media, ids: due.iter().map(|(id, _)| *id).collect() });
        }
        Ok(checked(due.len(), run))
    }

    async fn refresh_games(&self, run: &Run) -> Result<String> {
        let moving = "COALESCE(t.released_on, '9999') > date('now', '-1 year')";
        let due = self.followed(Media::Game, moving, 20 * HOUR, 30 * DAY).await?;
        run.expect(due.len());
        for batch in due.chunks(100) {
            let ids: Vec<i64> = batch.iter().map(|(id, _)| *id).collect();
            match self.sync.refresh_games(Lane::Job, &ids).await {
                Ok(changed) => {
                    run.done(ids.len(), changed);
                    self.events.send(Event::Titles { media: Media::Game, ids });
                }
                Err(error) => run.failed(ids.len(), count(ids.len(), "game", "games"), error),
            }
        }
        Ok(checked(due.len(), run))
    }

    async fn refresh_steam_reviews(&self, run: &Run) -> Result<String> {
        let games: Vec<i64> = sqlx::query_scalar(
            "SELECT external_id FROM library WHERE media = 'game' AND status <> 'skipped'
             UNION
             SELECT w.external_id FROM window_titles w JOIN windows ON windows.id = w.window_id
              WHERE windows.media = 'game'",
        )
        .fetch_all(&self.db.read)
        .await?;
        run.expect(games.len());
        let mut updated = 0;
        for batch in games.chunks(500) {
            match self.sync.refresh_steam_totals(Lane::Job, batch).await {
                Ok(changed) => {
                    updated += changed;
                    run.done(batch.len(), changed);
                }
                Err(error) => run.failed(batch.len(), count(batch.len(), "game", "games"), error),
            }
        }
        if updated > 0 {
            self.events.send(Event::Library { media: Media::Game });
        }
        Ok(match updated {
            0 => "Every count was less than a day old.".into(),
            updated => format!("{} counted again.", count(updated, "game was", "games were")),
        })
    }

    async fn refresh_scores(&self, run: &Run) -> Result<String> {
        let now = now_ms();
        // Scores of what is being watched move most; the rest can wait a month.
        let due: Vec<(String, String)> = sqlx::query_as(
            "SELECT json_extract(t.meta, '$.imdbId') AS imdb_id, t.title FROM library l
               JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
               LEFT JOIN external_ratings r ON r.imdb_id = json_extract(t.meta, '$.imdbId')
              WHERE l.media IN ('tv', 'movie') AND l.status <> 'skipped'
                AND json_extract(t.meta, '$.imdbId') IS NOT NULL
                AND COALESCE(r.fetched_at, 0) < IIF(l.status = 'watching', ?1, ?2)
              ORDER BY COALESCE(r.fetched_at, 0) LIMIT ?3",
        )
        .bind(now - 20 * HOUR)
        .bind(now - 30 * DAY)
        .bind(SCORES_PER_RUN)
        .fetch_all(&self.db.read)
        .await?;
        run.expect(due.len());
        let sync: &Arc<_> = &self.sync;
        stream::iter(&due)
            .for_each_concurrent(3, async |(imdb_id, title)| {
                match sync.refresh_ratings(Lane::Job, imdb_id).await {
                    Ok(changed) => run.done(1, usize::from(changed)),
                    Err(error) => run.failed(1, title, error),
                }
            })
            .await;
        Ok(checked(due.len(), run))
    }

    async fn look_up_achievement_images(&self, run: &Run) -> Result<String> {
        let due = images::due_for_lookup(&self.db).await?;
        run.expect(due.len());
        for (app_id, language) in &due {
            let game = GameRef { source: "steam".into(), source_game_id: app_id.clone() };
            if self.images.look_up(Lane::Job, &game, language, 30 * DAY).await {
                run.done(1, 1);
            } else {
                run.failed(1, format!("Steam app {app_id}"), "no provider listed its pictures");
            }
        }
        Ok(match due.len() {
            0 => "Every picture was looked up less than a month ago.".into(),
            due => format!("{} looked up.", count(due, "game was", "games were")),
        })
    }

    async fn clean_up(&self, run: &Run) -> Result<String> {
        let now = now_ms();
        let settings = self.settings.load().await?;
        let mut tx = self.db.write().await?;
        let mut removed = 0;
        for query in [
            "DELETE FROM sessions WHERE expires_at < ?1",
            "DELETE FROM provider_cache WHERE expires_at < ?1",
            // Seasons and months that were taken off the shelf.
            "DELETE FROM windows WHERE COALESCE(synced_at, 0) < ?1 - 86400000 AND NOT EXISTS
                 (SELECT 1 FROM shelf_windows s WHERE s.media = windows.media AND s.year = windows.year
                     AND s.period = windows.period)",
        ] {
            removed += sqlx::query(query).bind(now).execute(&mut *tx).await?.rows_affected();
        }
        // Lists for countries and languages that are no longer selected.
        for media in [Media::Tv, Media::Movie] {
            removed += sqlx::query(
                "DELETE FROM windows WHERE media = ?1 AND filter <> ?2 AND COALESCE(synced_at, 0) < ?3",
            )
            .bind(media)
            .bind(settings.shelf(media).filter_key())
            .bind(now - 7 * DAY)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        for query in [
            // Mostly search results nobody followed up.
            "DELETE FROM titles WHERE refreshed_at < ?1
                AND NOT EXISTS (SELECT 1 FROM library l WHERE l.media = titles.media AND l.external_id = titles.external_id)
                AND NOT EXISTS (SELECT 1 FROM window_titles w JOIN windows ON windows.id = w.window_id
                                 WHERE windows.media = titles.media AND w.external_id = titles.external_id)",
            "DELETE FROM steam_reviews WHERE fetched_at < ?1
                AND steam_app_id NOT IN (SELECT steam_app_id FROM titles WHERE steam_app_id IS NOT NULL)",
            "DELETE FROM external_ratings WHERE fetched_at < ?1 AND imdb_id NOT IN
                (SELECT json_extract(meta, '$.imdbId') FROM titles WHERE json_extract(meta, '$.imdbId') IS NOT NULL)",
        ] {
            removed += sqlx::query(query).bind(now - 30 * DAY).execute(&mut *tx).await?.rows_affected();
        }
        tx.commit().await?;
        sqlx::query("PRAGMA optimize").execute(self.db.writer()).await?;
        run.done(removed as usize, removed as usize);
        Ok(match removed {
            0 => "There was nothing to clear.".into(),
            removed => format!("{} cleared.", count(removed as usize, "record was", "records were")),
        })
    }
}

fn checked(due: usize, run: &Run) -> String {
    match (due, run.record().changed) {
        (0, _) => "Everything was up to date.".into(),
        (due, 0) => format!("{} checked. Nothing new.", count(due, "title was", "titles were")),
        (due, changed) => {
            format!("{} checked, {changed} with news.", count(due, "title was", "titles were"))
        }
    }
}

/// Writes a complete copy of the database. The copy is made under another
/// name, so a file with the final name is always whole.
async fn back_up(db: &crate::db::Db, dir: &Path, run: &Run) -> Result<String> {
    let failed = |error: std::io::Error| Error::internal("the backup could not be written", error);
    run.expect(1);
    tokio::fs::create_dir_all(dir).await.map_err(failed)?;
    let date = today(&TimeZone::system());
    let target = dir.join(format!("kronoir-{date}.db"));
    let partial = dir.join(format!("kronoir-{date}.db.partial"));
    match tokio::fs::remove_file(&partial).await {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(failed(error)),
        _ => {}
    }
    let path = partial.to_str().ok_or_else(|| Error::internal("the backup path is not text", dir))?;
    sqlx::query("VACUUM INTO ?1").bind(path).execute(&db.read).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // It holds the same private data as the database itself.
        let private = std::fs::Permissions::from_mode(0o600);
        tokio::fs::set_permissions(&partial, private).await.map_err(failed)?;
    }
    tokio::fs::rename(&partial, &target).await.map_err(failed)?;

    let mut backups = Vec::new();
    let mut entries = tokio::fs::read_dir(dir).await.map_err(failed)?;
    while let Some(entry) = entries.next_entry().await.map_err(failed)? {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("kronoir-") && name.ends_with(".db") {
            backups.push(entry.path());
        }
    }
    // The names sort by date.
    backups.sort();
    for old in backups.iter().rev().skip(BACKUPS) {
        tokio::fs::remove_file(old).await.map_err(failed)?;
    }
    let size = tokio::fs::metadata(&target).await.map_err(failed)?.len();
    run.done(1, 1);
    Ok(format!(
        "Saved {} ({:.1} MB).",
        target.file_name().unwrap_or_default().to_string_lossy(),
        size as f64 / 1e6
    ))
}
