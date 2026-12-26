//! Asks TheTVDB for what it knows better: what kind of show something is, and
//! the days on which seasons start.

use futures_util::{StreamExt, stream};

use super::Sync;
use crate::{
    error::Result,
    genres,
    premieres::{self, SeasonKey},
    providers::{Lane, ProviderError},
};

const PARALLEL: usize = 8;

/// A season to ask about.
#[derive(Debug, Clone, Copy)]
pub(super) struct Wanted {
    pub season: SeasonKey,
    /// The show at TheTVDB.
    pub series_id: i64,
}

/// TheTVDB does not have everything that TMDB refers to.
fn if_found<T>(answer: Result<T, ProviderError>) -> Result<Option<T>, ProviderError> {
    match answer {
        Err(ProviderError::NotFound(_)) => Ok(None),
        answer => answer.map(Some),
    }
}

impl Sync {
    /// Asks about the seasons that were not asked about since an instant. Ends
    /// at the first failure, because the others would hardly fare better.
    pub(super) async fn read_premieres(&self, lane: Lane, wanted: &[Wanted], since: i64) -> Result<()> {
        if self.providers.tvdb.missing().is_some() {
            return Ok(());
        }
        let shows: Vec<i64> = wanted.iter().map(|wanted| wanted.season.0).collect();
        let asked = premieres::asked_since(&self.db, &shows, since).await?;
        let due = wanted.iter().copied().filter(|wanted| !asked.contains(&wanted.season));
        let mut answers = stream::iter(due)
            .map(|Wanted { season, series_id }| async move {
                (season, self.providers.tvdb.premiere(lane, series_id, season.1).await)
            })
            .buffer_unordered(PARALLEL);
        while let Some((season, answer)) = answers.next().await {
            let released_on = if_found(answer)?.flatten();
            premieres::store(&self.db, season, released_on.as_deref()).await?;
        }
        Ok(())
    }

    /// Asks for the genres of shows, unless they are known. Ends at the first
    /// failure too.
    pub(super) async fn read_genres(&self, lane: Lane, wanted: &[Wanted]) -> Result<()> {
        if self.providers.tvdb.missing().is_some() {
            return Ok(());
        }
        let shows: Vec<i64> = wanted.iter().map(|wanted| wanted.season.0).collect();
        let known = genres::known(&self.db, &shows).await?;
        let due = wanted.iter().copied().filter(|wanted| !known.contains(&wanted.season.0));
        let mut answers = stream::iter(due)
            .map(|Wanted { season, series_id }| async move {
                (season.0, self.providers.tvdb.genres(lane, series_id).await)
            })
            .buffer_unordered(PARALLEL);
        while let Some((show, answer)) = answers.next().await {
            genres::store(&self.db, show, &if_found(answer)?.unwrap_or_default()).await?;
        }
        Ok(())
    }
}
