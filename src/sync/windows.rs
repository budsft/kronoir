//! Fills timeline seasons and months from the providers.

use std::sync::Arc;

use futures_util::{StreamExt, stream};
use jiff::tz::TimeZone;

use super::{Sync, Target};
use crate::{
    catalog::{Entry, Page, Part, Window, lifetime},
    clock::{DAY, HOUR, now_ms, today},
    details::Detail,
    domain::media::{Category, Media, Period},
    error::Result,
    events::Event,
    providers::{Lane, tmdb::Locale},
    titles::{self, Title},
};

/// How many titles are looked up at the same time.
const PARALLEL: usize = 8;

/// What a finished sync still wants to look up, none of it essential.
#[derive(Default)]
struct Listed {
    kept: Vec<i64>,
    pages: i64,
    /// Something could not be read, so the window is due again soon.
    incomplete: bool,
}

impl Sync {
    /// Called when a period is shown: refreshes what is stale in the
    /// background and tells whether anything is being refreshed.
    pub async fn open_period(self: &Arc<Self>, period: Period) -> Result<bool> {
        let settings = self.settings.load().await?;
        let mut running = false;
        for part in Part::of(period, &settings) {
            let target = Target::Window(part.clone());
            if !self.is_running(&target) {
                let window = self.catalog.find_window(&part).await?;
                let fresh = window
                    .and_then(|window| window.expires_at)
                    .is_some_and(|expires| expires > now_ms());
                if fresh || self.failed_recently(&target) {
                    continue;
                }
                self.refresh_in_background(part);
            }
            running = true;
        }
        Ok(running)
    }

    /// Refreshes a period now, however fresh it is.
    pub async fn refresh_period(self: &Arc<Self>, period: Period) -> Result<()> {
        let settings = self.settings.load().await?;
        for part in Part::of(period, &settings) {
            self.refresh_in_background(part);
        }
        Ok(())
    }

    fn refresh_in_background(self: &Arc<Self>, part: Part) {
        let sync = self.clone();
        self.spawn(async move {
            // The outcome is stored with the window.
            let _ = sync.sync_part(Lane::Page, &part).await;
        });
    }

    /// Reads one window from its provider. Returns `false` when that is
    /// already happening.
    pub(crate) async fn sync_part(self: &Arc<Self>, lane: Lane, part: &Part) -> Result<bool> {
        let Some(mut claim) = self.claim(Target::Window(part.clone())) else { return Ok(false) };
        let window = self.catalog.open_window(part).await?;
        let result = self.list(lane, part, &window).await;
        match &result {
            Ok(listed) => {
                let lifetime =
                    if listed.incomplete { HOUR } else { lifetime(part.period, today(&TimeZone::UTC)) };
                self.catalog.finish(window.id, &listed.kept, listed.pages, lifetime).await?;
            }
            Err(error) => {
                claim.failed = true;
                tracing::warn!(media = %part.period.media, year = part.period.year, period = part.period.number,
                    category = part.category, %error, "a timeline could not be refreshed");
                self.catalog.fail(window.id, &error.to_string()).await?;
            }
        }
        let kept = result.map(|listed| listed.kept);
        if let Ok(ids) = &kept {
            self.announce(part.period);
            if part.period.media == Media::Game {
                self.enrich_games(lane, ids).await;
            }
            self.tint(part.period.media, ids).await;
        }
        drop(claim);
        // Also tells the browser that nothing is running any more.
        self.announce(part.period);
        kept.map(|_| true)
    }

    fn announce(&self, period: Period) {
        self.events.send(Event::Window {
            media: period.media,
            year: period.year,
            period: period.number,
        });
    }

    async fn list(self: &Arc<Self>, lane: Lane, part: &Part, window: &Window) -> Result<Listed> {
        match part.period.media {
            Media::Anime => self.list_anime(lane, part, window).await,
            Media::Movie => self.list_movies(lane, part, window).await,
            Media::Tv => self.list_shows(lane, part, window).await,
            Media::Game => self.list_games(lane, part, window).await,
        }
    }

    /// Reads a season page by page. Unchanged pages cost no data, and pages
    /// that an interrupted sync already read are not requested again.
    async fn list_anime(&self, lane: Lane, part: &Part, window: &Window) -> Result<Listed> {
        let known = self.catalog.pages(window.id).await?;
        let mut kept: Vec<i64> = Vec::new();
        let mut number = 1;
        loop {
            let stored = known.iter().find(|page| page.page == number);
            let page = match stored {
                Some(page) if page.is_resumable(window, now_ms()) => page.clone(),
                _ => {
                    let etag = stored.and_then(|page| page.etag.as_deref());
                    let fetched = self
                        .providers
                        .tenrai
                        .season_page(lane, part.period, number as u32, etag)
                        .await?;
                    let (page, entries) = match (fetched, stored) {
                        (Some(fresh), _) => {
                            let page = Page {
                                page: number,
                                etag: fresh.etag,
                                has_next: fresh.has_next,
                                external_ids: fresh
                                    .titles
                                    .iter()
                                    .map(|title| title.external_id)
                                    .collect(),
                                fetched_at: now_ms(),
                            };
                            (page, entries(fresh.titles, kept.len()))
                        }
                        (None, Some(stored)) => {
                            (Page { fetched_at: now_ms(), ..stored.clone() }, Vec::new())
                        }
                        // "Unchanged" was only possible because of a stored page.
                        (None, None) => unreachable!("no ETag was sent"),
                    };
                    self.catalog.add_page(window.id, &page, &entries).await?;
                    self.announce(part.period);
                    page
                }
            };
            kept.extend(&page.external_ids);
            if !page.has_next {
                return Ok(Listed { kept, pages: number, incomplete: false });
            }
            number += 1;
        }
    }

    async fn list_movies(&self, lane: Lane, part: &Part, window: &Window) -> Result<Listed> {
        let movies = self
            .providers
            .tmdb
            .discover(lane, part.period, Category::Movie, locale(&part.locale()))
            .await?;
        let kept: Vec<i64> = movies.iter().map(|movie| movie.external_id).collect();
        self.catalog.add_entries(window.id, &entries(movies, 0)).await?;
        self.announce(part.period);
        // Lists have no directors. A stored page has them for good.
        let missing = self.without_detail(Media::Movie, &kept, 0).await?;
        self.fetch_details(lane, Media::Movie, &missing, |_, _| async { Ok(()) }).await?;
        Ok(Listed { kept, ..Listed::default() })
    }

    /// TMDB lists shows by the dates of any episode, so every candidate is
    /// looked up to find out whether a season starts in this month.
    async fn list_shows(&self, lane: Lane, part: &Part, window: &Window) -> Result<Listed> {
        let period = part.period;
        let category: Category = part.category.parse()?;
        let shows = self.providers.tmdb.discover(lane, period, category, locale(&part.locale())).await?;
        let position =
            |id: i64| shows.iter().position(|show| show.external_id == id).unwrap_or(0) as i64;

        // New shows are certain, so they appear at once.
        let premieres: Vec<Entry> = shows
            .iter()
            .filter_map(|show| {
                let released_on = show.released_on.clone().filter(|date| period.contains(date))?;
                Some(Entry {
                    position: position(show.external_id),
                    title: show.clone(),
                    released_on,
                    season_number: Some(1),
                })
            })
            .collect();
        let mut kept: Vec<i64> = premieres.iter().map(|entry| entry.title.external_id).collect();
        self.catalog.add_entries(window.id, &premieres).await?;
        self.announce(period);

        let ids: Vec<i64> = shows.iter().map(|show| show.external_id).collect();
        // Seasons of a past month no longer change once they were read after it.
        let (_, end) = period.bounds();
        let over =
            end.to_zoned_datetime(TimeZone::UTC).map_or(0, |end| end.timestamp().as_millisecond());
        let stale = self.without_detail(Media::Tv, &ids, (now_ms() - DAY).min(over)).await?;
        let known: Vec<i64> = ids.iter().copied().filter(|id| !stale.contains(id)).collect();
        for (title, detail) in titles::details(&self.db, Media::Tv, &known).await? {
            if let Some(entry) = season_entry(period, category, title, &detail, &position) {
                kept.push(entry.title.external_id);
                self.catalog.add_entries(window.id, &[entry]).await?;
            }
        }
        let found = std::sync::Mutex::new(Vec::new());
        let failed = self
            .fetch_details(lane, Media::Tv, &stale, |title, detail| {
                let entry = season_entry(period, category, title.clone(), detail, &position);
                let found = &found;
                async move {
                    if let Some(entry) = entry {
                        self.catalog.add_entries(window.id, std::slice::from_ref(&entry)).await?;
                        found.lock().expect("no panics").push(entry.title.external_id);
                    }
                    Ok(())
                }
            })
            .await?;
        kept.extend(found.into_inner().expect("no panics"));
        Ok(Listed { kept, pages: 0, incomplete: failed > 0 })
    }

    async fn list_games(&self, lane: Lane, part: &Part, window: &Window) -> Result<Listed> {
        let date = today(&TimeZone::UTC).to_string();
        let games = self.providers.igdb.month(lane, part.period, &date).await?;
        let kept: Vec<i64> = games.iter().map(|game| game.external_id).collect();
        self.catalog.add_entries(window.id, &entries(games, 0)).await?;
        Ok(Listed { kept, ..Listed::default() })
    }

    /// Details, app ids and review totals for a month's games.
    async fn enrich_games(self: &Arc<Self>, lane: Lane, ids: &[i64]) {
        let result: Result<()> = async {
            let missing = self.without_detail(Media::Game, ids, now_ms() - 7 * DAY).await?;
            for chunk in missing.chunks(200) {
                let found = self.providers.igdb.details(lane, chunk).await?;
                self.store_details(found).await?;
            }
            self.resolve_steam_apps(lane, ids).await?;
            self.refresh_steam_totals(lane, ids).await?;
            Ok(())
        }
        .await;
        if let Err(error) = result {
            tracing::warn!(%error, "game details are incomplete");
        }
    }

    /// The titles that have no details newer than an instant.
    async fn without_detail(&self, media: Media, ids: &[i64], since: i64) -> Result<Vec<i64>> {
        let known = titles::detailed_since(&self.db, media, ids, since).await?;
        Ok(ids.iter().copied().filter(|id| !known.contains(id)).collect())
    }

    /// Fetches and stores details, a few at a time. Returns how many failed.
    async fn fetch_details<F, W>(&self, lane: Lane, media: Media, ids: &[i64], then: F) -> Result<usize>
    where
        F: Fn(&Title, &Detail) -> W,
        W: Future<Output = Result<()>>,
    {
        let mut results = stream::iter(ids.iter().copied())
            .map(|id| async move { self.providers.tmdb.detail(lane, media, id).await })
            .buffer_unordered(PARALLEL);
        let mut failed = 0;
        while let Some(result) = results.next().await {
            match result {
                Ok((title, detail)) => {
                    self.store_details(vec![(title.clone(), detail.clone())]).await?;
                    then(&title, &detail).await?;
                }
                Err(error @ crate::providers::ProviderError::NotConfigured(_)) => {
                    return Err(error.into());
                }
                Err(error) => {
                    failed += 1;
                    tracing::debug!(%media, %error, "details are missing");
                }
            }
        }
        Ok(failed)
    }
}

fn entries(titles: Vec<Title>, first: usize) -> Vec<Entry> {
    titles
        .into_iter()
        .enumerate()
        .filter_map(|(index, title)| {
            Some(Entry {
                released_on: title.released_on.clone()?,
                title,
                season_number: None,
                position: (first + index) as i64,
            })
        })
        .collect()
}

/// The first season that starts in the period, as a timeline entry.
fn season_entry(
    period: Period,
    category: Category,
    title: Title,
    detail: &Detail,
    position: &impl Fn(i64) -> i64,
) -> Option<Entry> {
    let season = detail.seasons.iter().filter(|season| period.contains(&season.released_on)).min_by(
        |left, right| left.released_on.cmp(&right.released_on).then(left.number.cmp(&right.number)),
    )?;
    Some(Entry {
        position: position(title.external_id),
        title: Title { category, ..title },
        released_on: season.released_on.clone(),
        season_number: Some(season.number),
    })
}

fn locale((countries, languages): &(Vec<String>, Vec<String>)) -> Locale<'_> {
    Locale { countries, languages }
}
