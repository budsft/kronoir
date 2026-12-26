//! Asks TheTVDB for the days on which seasons start.

use futures_util::{StreamExt, stream};

use super::Sync;
use crate::{
    error::Result,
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
            let released_on = match answer {
                Ok(released_on) => released_on,
                Err(ProviderError::NotFound(_)) => None,
                Err(error) => return Err(error.into()),
            };
            premieres::store(&self.db, season, released_on.as_deref()).await?;
        }
        Ok(())
    }
}
