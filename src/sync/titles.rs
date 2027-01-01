//! Refreshes single titles: details, scores, Steam reviews.

use std::sync::Arc;

use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};

use super::{Sync, Target, tvdb::Wanted};
use crate::{
    cache,
    clock::{DAY, HOUR, now_ms, today},
    details::{self, Detail, ExternalRating, TitlePage},
    domain::media::Media,
    error::{Error, Result},
    events::Event,
    premieres,
    providers::{Lane, ProviderError, steam, tenrai},
    steam_reviews,
    titles::{self, Title},
};

/// Scores and review counts are asked for once a day.
const SCORES: i64 = 20 * HOUR;

/// What a title page is missing or shows too old.
#[derive(Debug, Default)]
struct Due {
    detail: bool,
    /// The IMDb id to look up scores for.
    ratings: Option<String>,
    /// The Steam app to count reviews of.
    reviews: Option<i64>,
    /// The newest season, to ask TheTVDB for its premiere.
    premiere: Option<Wanted>,
}

impl Due {
    fn is_nothing(&self) -> bool {
        !self.detail && self.ratings.is_none() && self.reviews.is_none() && self.premiere.is_none()
    }
}

/// How long details stay current: a day while something is still going on.
fn detail_lifetime(title: &Title, today: &str) -> i64 {
    let year_ago = today
        .parse::<jiff::civil::Date>()
        .ok()
        .and_then(|date| date.checked_sub(jiff::Span::new().days(365)).ok())
        .map(|date| date.to_string());
    let status = title.airing_status.as_deref().unwrap_or_default();
    let ongoing = ["Currently Airing", "Not yet aired", "Returning Series", "In Production", "Planned"]
        .iter()
        .any(|word| status.eq_ignore_ascii_case(word));
    let recent = match (&title.released_on, &year_ago) {
        (Some(released_on), Some(year_ago)) => released_on > year_ago,
        _ => true,
    };
    if ongoing || recent { DAY } else { 30 * DAY }
}

impl Sync {
    /// A title page from what is stored. Stale facts are refreshed in the
    /// background; only a title nobody has seen yet has to be waited for.
    pub async fn title_page(self: &Arc<Self>, media: Media, id: i64) -> Result<TitlePage> {
        let page = match details::stored(&self.db, &self.library, media, id).await? {
            Some(page) => Some(page),
            None => {
                self.require_title(media, id).await?;
                details::stored(&self.db, &self.library, media, id).await?
            }
        };
        let mut page = page.ok_or_else(details::unknown_title)?;
        page.cover_choices = media == Media::Game && self.has_cover_choices(id).await?;
        let target = Target::Title(media, id);
        page.refreshing = self.is_running(&target);
        if !page.refreshing
            && !self.failed_recently(&target)
            && !self.due(media, id, now_ms()).await?.is_nothing()
        {
            self.refresh_title(media, id, now_ms());
            page.refreshing = true;
        }
        Ok(page)
    }

    /// Makes sure a title is stored, asking its provider if it is new.
    pub async fn require_title(self: &Arc<Self>, media: Media, id: i64) -> Result<()> {
        if id <= 0 {
            return Err(details::unknown_title());
        }
        if titles::find(&self.db, media, id).await?.is_none() {
            self.fetch_detail(Lane::Page, media, id).await?;
        }
        Ok(())
    }

    /// Reads a title from its providers again, however fresh it is.
    pub async fn refresh_title_now(self: &Arc<Self>, media: Media, id: i64) -> Result<()> {
        self.require_title(media, id).await?;
        // Seen from the end of time, everything is due.
        self.refresh_title(media, id, i64::MAX);
        Ok(())
    }

    /// Brings what is due at `now` up to date, in the background.
    fn refresh_title(self: &Arc<Self>, media: Media, id: i64, now: i64) {
        // Claimed here already, so that whoever asks next sees it running.
        let Some(mut claim) = self.claim(Target::Title(media, id)) else { return };
        let sync = self.clone();
        self.spawn(async move {
            let result = sync.read_title(media, id, now).await;
            claim.failed = result.is_err();
            drop(claim);
            if let Err(error) = result {
                tracing::info!(%media, id, %error, "a title could not be refreshed");
            }
            // Also sent after a failure: the page stops showing that it refreshes.
            sync.events.send(Event::Titles { media, ids: vec![id] });
        });
    }

    async fn read_title(self: &Arc<Self>, media: Media, id: i64, now: i64) -> Result<()> {
        let mut due = self.due(media, id, now).await?;
        if due.detail {
            self.fetch_detail(Lane::Page, media, id).await?;
            // Details bring the ids that scores are looked up by.
            due = self.due(media, id, now).await?;
        }
        if let Some(imdb_id) = due.ratings {
            self.refresh_ratings(Lane::Page, &imdb_id).await?;
        }
        if let Some(app_id) = due.reviews {
            self.refresh_exact_reviews(Lane::Page, app_id).await?;
        }
        if let Some(season) = due.premiere {
            self.read_premieres(Lane::Page, &[season], now).await?;
        }
        Ok(())
    }

    async fn due(&self, media: Media, id: i64, now: i64) -> Result<Due> {
        let Some(row) = titles::find(&self.db, media, id).await? else {
            return Ok(Due { detail: true, ..Due::default() });
        };
        let steam_app = row.steam_candidates().first().copied();
        let title = Title::from(row);
        let detail_at: Option<i64> =
            sqlx::query_scalar("SELECT detail_at FROM titles WHERE media = ?1 AND external_id = ?2")
                .bind(media)
                .bind(id)
                .fetch_one(&self.db.read)
                .await?;
        let lifetime = detail_lifetime(&title, &today(&TimeZone::UTC).to_string());
        let mut due = Due { detail: detail_at.is_none_or(|at| at < now - lifetime), ..Due::default() };
        if matches!(media, Media::Tv | Media::Movie)
            && self.providers.omdb.missing().is_none()
            && let Some(imdb_id) = title.meta.imdb_id
            && details::ratings_at(&self.db, &imdb_id).await?.is_none_or(|at| at < now - SCORES)
        {
            due.ratings = Some(imdb_id);
        }
        if media == Media::Game
            && let Some(app_id) = steam_app
            && steam_reviews::exact_at(&self.db, app_id).await?.is_none_or(|at| at < now - SCORES)
        {
            due.reviews = Some(app_id);
        }
        if media == Media::Tv
            && self.providers.tvdb.missing().is_none()
            && let Some(series_id) = title.meta.tvdb_id
            && let Some((_, detail)) = titles::details(&self.db, media, &[id]).await?.pop()
            && let Some(newest) = detail.seasons.last()
        {
            let season = (id, newest.number);
            let asked = premieres::asked_since(&self.db, &[id], now - lifetime).await?;
            due.premiere = (!asked.contains(&season)).then_some(Wanted { season, series_id });
        }
        Ok(due)
    }

    async fn fetch_detail(self: &Arc<Self>, lane: Lane, media: Media, id: i64) -> Result<()> {
        let found = match media {
            Media::Anime => self.providers.tenrai.detail(lane, id).await?,
            Media::Tv | Media::Movie => self.providers.tmdb.detail(lane, media, id).await?,
            Media::Game => {
                let mut games = self.providers.igdb.details(lane, &[id]).await?;
                games.pop().ok_or(ProviderError::NotFound("IGDB"))?
            }
        };
        self.store_details(vec![found]).await?;
        if media == Media::Game
            && let Err(error) = self.resolve_steam_apps(lane, &[id]).await
        {
            tracing::info!(id, %error, "the Steam app of a game is uncertain");
        }
        self.tint(media, &[id]).await;
        Ok(())
    }

    pub(super) async fn store_details(&self, found: Vec<(Title, Detail)>) -> Result<()> {
        let now = now_ms();
        let mut tx = self.db.write().await?;
        for (title, detail) in &found {
            titles::upsert(&mut tx, std::slice::from_ref(title), now).await?;
            titles::store_detail(&mut tx, title.media, title.external_id, detail, now).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Stores what a search or a batch returned.
    async fn store_titles(&self, found: &[Title]) -> Result<()> {
        let mut tx = self.db.write().await?;
        titles::upsert(&mut tx, found, now_ms()).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Titles a provider no longer knows would otherwise stay due for ever.
    async fn mark_asked(&self, media: Media, ids: &[i64]) -> Result<()> {
        let mut tx = self.db.write().await?;
        titles::mark_refreshed(&mut tx, media, ids, now_ms()).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Returns whether a score changed.
    pub(crate) async fn refresh_ratings(&self, lane: Lane, imdb_id: &str) -> Result<bool> {
        let ratings: Vec<ExternalRating> = match self.providers.omdb.ratings(lane, imdb_id).await {
            Ok(ratings) => ratings,
            // Remembered as "no scores", so it is not asked again every time.
            Err(ProviderError::NotFound(_)) => Vec::new(),
            Err(error) => return Err(error.into()),
        };
        let changed = details::external_ratings(&self.db, imdb_id).await? != ratings;
        details::store_ratings(&self.db, imdb_id, &ratings).await?;
        Ok(changed)
    }

    pub(crate) async fn refresh_exact_reviews(&self, lane: Lane, app_id: i64) -> Result<()> {
        // The totals say which purchases the store counts for this app.
        let totals = self.providers.steam.totals(lane, &[app_id]).await?;
        steam_reviews::store_totals(&self.db, &totals).await?;
        let all_purchases = totals.first().is_some_and(|totals| totals.counts_all_purchases);
        if totals.is_empty() {
            return Ok(());
        }
        let exact = self.providers.steam.exact(lane, app_id, all_purchases, now_ms()).await?;
        steam_reviews::store_exact(&self.db, app_id, &exact).await
    }

    /// Refreshes the review totals of games on Steam that are a day old.
    /// Returns how many were updated.
    pub(crate) async fn refresh_steam_totals(&self, lane: Lane, ids: &[i64]) -> Result<usize> {
        let apps = titles::steam_apps_to_count(&self.db, ids).await?;
        let stale = steam_reviews::stale(&self.db, &apps, now_ms() - SCORES).await?;
        let mut updated = 0;
        for batch in stale.chunks(steam::BATCH) {
            let totals = self.providers.steam.totals(lane, batch).await?;
            steam_reviews::store_totals(&self.db, &totals).await?;
            updated += totals.len();
        }
        Ok(updated)
    }

    /// IGDB can list several Steam apps for a game. Asks the store which of
    /// them is the game itself.
    pub(super) async fn resolve_steam_apps(&self, lane: Lane, ids: &[i64]) -> Result<()> {
        #[derive(Serialize, Deserialize)]
        struct Resolved {
            app_ids: Vec<i64>,
        }
        for id in ids {
            let Some(game) = titles::find(&self.db, Media::Game, *id).await? else { continue };
            // The stored order may already be the resolved one.
            let mut candidates = game.meta().steam_app_ids;
            candidates.sort_unstable();
            if candidates.len() < 2 {
                continue;
            }
            let key = format!("steam-app:{id}:{}", serde_json::to_string(&candidates)?);
            let resolved: Resolved = match cache::get(&self.db, &key).await? {
                Some(resolved) => resolved,
                None => {
                    let mut app_ids: Vec<i64> = Vec::new();
                    for candidate in game.steam_candidates() {
                        if let Some(app_id) =
                            self.providers.steam.canonical(lane, candidate, &game.title).await?
                            && !app_ids.contains(&app_id)
                        {
                            app_ids.push(app_id);
                        }
                    }
                    let lifetime = if app_ids.is_empty() { DAY } else { 30 * DAY };
                    let resolved = Resolved { app_ids };
                    cache::put(&self.db, &key, &resolved, lifetime).await?;
                    resolved
                }
            };
            if !resolved.app_ids.is_empty() {
                titles::set_steam_apps(&self.db, *id, &resolved.app_ids).await?;
            }
        }
        Ok(())
    }

    /// Current facts of tracked anime, many in one request. Returns the
    /// number that changed.
    pub(crate) async fn refresh_anime(self: &Arc<Self>, lane: Lane, ids: &[i64]) -> Result<usize> {
        debug_assert!(ids.len() <= tenrai::BATCH);
        let found = self.providers.tenrai.batch(lane, ids).await?;
        let before = titles::airing_state(&self.db, Media::Anime, ids).await?;
        self.store_titles(&found).await?;
        self.mark_asked(Media::Anime, ids).await?;
        self.tint(Media::Anime, ids).await;
        let after = titles::airing_state(&self.db, Media::Anime, ids).await?;
        Ok(after.iter().filter(|(id, state)| before.get(id) != Some(state)).count())
    }

    /// Current facts and details of one tracked show or movie. Returns
    /// whether its dates or status changed.
    pub(crate) async fn refresh_tracked(
        self: &Arc<Self>,
        lane: Lane,
        media: Media,
        id: i64,
    ) -> Result<bool> {
        let before = titles::airing_state(&self.db, media, &[id]).await?;
        let fetched = self.fetch_detail(lane, media, id).await;
        if matches!(fetched, Err(Error::NotFound { .. })) {
            self.mark_asked(media, &[id]).await?;
        }
        fetched?;
        Ok(titles::airing_state(&self.db, media, &[id]).await? != before)
    }

    /// Current facts and details of tracked games, many in one request.
    pub(crate) async fn refresh_games(self: &Arc<Self>, lane: Lane, ids: &[i64]) -> Result<usize> {
        let before = titles::airing_state(&self.db, Media::Game, ids).await?;
        let found = self.providers.igdb.details(lane, ids).await?;
        self.store_details(found).await?;
        self.mark_asked(Media::Game, ids).await?;
        self.resolve_steam_apps(lane, ids).await?;
        self.tint(Media::Game, ids).await;
        let after = titles::airing_state(&self.db, Media::Game, ids).await?;
        Ok(after.iter().filter(|(id, state)| before.get(id) != Some(state)).count())
    }

    /// Asks the shelf's provider for titles by name.
    pub async fn search(self: &Arc<Self>, media: Media, query: &str) -> Result<Vec<i64>> {
        let ids = match media {
            Media::Game => {
                let mut found = self.providers.igdb.search(Lane::Page, query).await?;
                crate::search::rank(&mut found, query, |(title, _)| {
                    (&title.title, title.meta.votes.unwrap_or(0))
                });
                let ids = found.iter().map(|(title, _)| title.external_id).collect();
                self.store_details(found).await?;
                ids
            }
            _ => {
                let found = if media == Media::Anime {
                    self.providers.tenrai.search(Lane::Page, query).await?
                } else {
                    self.providers.tmdb.search(Lane::Page, media, query).await?
                };
                self.store_titles(&found).await?;
                found.iter().map(|title| title.external_id).collect::<Vec<_>>()
            }
        };
        let (sync, found) = (self.clone(), ids.clone());
        self.spawn(async move {
            if media == Media::Game
                && sync.refresh_steam_totals(Lane::Page, &found).await.is_ok_and(|n| n > 0)
            {
                sync.events.send(Event::Library { media });
            }
            sync.tint(media, &found).await;
        });
        Ok(ids)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::media::Category;

    #[test]
    fn details_are_refreshed_daily_while_something_goes_on() {
        let row = |released_on: Option<&str>, status: Option<&str>| {
            let mut title = Title::new(Media::Tv, 1, "Show", Category::TvSeries);
            title.released_on = released_on.map(Into::into);
            title.airing_status = status.map(Into::into);
            title
        };
        let lifetime =
            |released_on, status| detail_lifetime(&row(released_on, status), "2026-12-24") / DAY;
        assert_eq!(lifetime(Some("2008-01-20"), Some("Ended")), 30);
        assert_eq!(lifetime(Some("2008-01-20"), Some("Returning Series")), 1);
        assert_eq!(lifetime(Some("2026-10-01"), Some("Ended")), 1);
        assert_eq!(lifetime(None, None), 1);
    }
}
