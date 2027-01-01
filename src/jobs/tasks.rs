//! What each job does.

use std::sync::Arc;

use futures_util::{StreamExt, stream};

use super::{JobId, Jobs, run::Run};
use crate::{
    activity::{images, upload::GameRef},
    backup,
    catalog::Part,
    clock::{DAY, HOUR, now_ms},
    domain::media::{Media, Period},
    error::Result,
    events::Event,
    providers::{Lane, igdb, steamgriddb, tenrai},
};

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
            JobId::Backup => self.back_up(run).await,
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

    async fn refresh_anime(&self, run: &Run) -> Result<String> {
        let due = self.sync.followed(Media::Anime).await?;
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
        let due = self.sync.followed(media).await?;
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
        // Most were started when their sessions arrived, unless IGDB did not answer.
        let started = match self.sync.start_played_games().await? {
            0 => String::new(),
            started => {
                format!("{} started, because you played. ", count(started, "game was", "games were"))
            }
        };
        let due = self.sync.followed(Media::Game).await?;
        run.expect(due.len());
        for batch in due.chunks(igdb::BATCH) {
            let ids: Vec<i64> = batch.iter().map(|(id, _)| *id).collect();
            match self.sync.refresh_games(Lane::Job, &ids).await {
                Ok(changed) => {
                    run.done(ids.len(), changed);
                    self.events.send(Event::Titles { media: Media::Game, ids });
                }
                Err(error) => run.failed(ids.len(), count(ids.len(), "game", "games"), error),
            }
        }
        let news = checked(due.len(), run);
        // Only now, because the details tell which app a game is.
        let covers = self.sync.due_covers().await?;
        if covers.is_empty() {
            return Ok(format!("{started}{news}"));
        }
        run.expect(due.len() + covers.len());
        for batch in covers.chunks(steamgriddb::BATCH) {
            match self.sync.refresh_covers(Lane::Job, batch).await {
                Ok(looked) => {
                    run.done(batch.len() - looked.failed.len(), looked.changed);
                    for (title, error) in looked.failed {
                        run.failed(1, title, error);
                    }
                }
                Err(error) => run.failed(batch.len(), count(batch.len(), "cover", "covers"), error),
            }
        }
        Ok(format!("{started}{news} {} looked up.", count(covers.len(), "cover was", "covers were")))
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

    async fn back_up(&self, run: &Run) -> Result<String> {
        run.expect(1);
        let backup = backup::create(&self.db, &self.backup_dir).await?;
        let size = std::fs::metadata(&backup).map_or(0, |file| file.len());
        run.done(1, 1);
        let name = backup.file_name().unwrap_or_default().to_string_lossy();
        Ok(format!("Saved {name} ({:.1} MB).", size as f64 / 1e6))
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
            "DELETE FROM season_premieres WHERE fetched_at < ?1
                AND show_id NOT IN (SELECT external_id FROM titles WHERE media = 'tv')",
            "DELETE FROM show_genres WHERE fetched_at < ?1
                AND show_id NOT IN (SELECT external_id FROM titles WHERE media = 'tv')",
            "DELETE FROM steam_reviews WHERE fetched_at < ?1
                AND steam_app_id NOT IN (SELECT steam_app_id FROM titles WHERE steam_app_id IS NOT NULL)",
            "DELETE FROM game_covers WHERE fetched_at < ?1
                AND game_id NOT IN (SELECT external_id FROM titles WHERE media = 'game')",
            "DELETE FROM external_ratings WHERE fetched_at < ?1 AND imdb_id NOT IN
                (SELECT json_extract(meta, '$.imdbId') FROM titles WHERE json_extract(meta, '$.imdbId') IS NOT NULL)",
        ] {
            removed += sqlx::query(query).bind(now - 30 * DAY).execute(&mut *tx).await?.rows_affected();
        }
        tx.commit().await?;
        sqlx::query("PRAGMA optimize").execute(self.db.writer()).await?;
        removed += self.sync.remove_unused_covers().await?;
        run.done(removed as usize, removed as usize);
        let cleared = match removed {
            0 => "There was nothing to clear.".into(),
            removed => format!("{} cleared.", count(removed as usize, "record was", "records were")),
        };
        Ok(match self.db.shrink().await? {
            0 => cleared,
            freed => format!("{cleared} The database is {:.1} MB smaller.", freed as f64 / 1e6),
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
