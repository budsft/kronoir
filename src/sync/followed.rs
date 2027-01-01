//! Keeps followed titles current: all of them for the jobs, and for a page
//! the ones it shows.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use super::{Sync, Target};
use crate::{
    clock::{DAY, HOUR, now_ms},
    domain::media::Media,
    error::{Error, Result},
    events::Event,
    providers::{Lane, igdb, tenrai},
};

impl Sync {
    /// Unfinished titles of a shelf that are due for a refresh, longest
    /// waiting first. Once nothing about a title moves any more, looking
    /// again once in a while is enough. Imported titles are all due once.
    pub(crate) async fn followed(&self, media: Media) -> Result<Vec<(i64, String)>> {
        let (moving, active, settled) = match media {
            Media::Anime => ("COALESCE(t.airing_status, '') NOT LIKE '%finished%'", 2 * HOUR, 7 * DAY),
            Media::Tv => {
                ("COALESCE(t.airing_status, '') NOT IN ('Ended', 'Canceled')", 20 * HOUR, 30 * DAY)
            }
            Media::Movie | Media::Game => {
                ("COALESCE(t.released_on, '9999') > date('now', '-1 year')", 20 * HOUR, 30 * DAY)
            }
        };
        let query = format!(
            "SELECT t.external_id, t.title FROM library l
               JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
              WHERE l.media = ?1 AND (t.refreshed_at = 0 OR
                    (l.status IN ('planned', 'watching', 'stashed') AND t.refreshed_at < IIF({moving}, ?2, ?3)))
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

    /// Refreshes the titles a page shows, as far as they are due, while the
    /// page is already on screen. An event follows once there is news.
    pub fn freshen(self: &Arc<Self>, shown: impl IntoIterator<Item = (Media, i64)>) {
        let mut shelves: HashMap<Media, HashSet<i64>> = HashMap::new();
        for (media, id) in shown {
            shelves.entry(media).or_default().insert(id);
        }
        for (media, ids) in shelves {
            if media == Media::Game {
                self.cover_shown(ids.clone());
            }
            let target = Target::Followed(media);
            if self.providers.missing().for_media(media).is_some() || self.failed_recently(&target) {
                continue;
            }
            let Some(claim) = self.claim(target) else { continue };
            let sync = self.clone();
            self.spawn(async move {
                // Moved in whole, so the claim lasts as long as the work.
                let mut claim = claim;
                if let Err(error) = sync.refresh_shown(media, &ids).await {
                    claim.failed = true;
                    tracing::info!(%media, %error, "followed titles could not be refreshed");
                }
            });
        }
    }

    async fn refresh_shown(self: &Arc<Self>, media: Media, shown: &HashSet<i64>) -> Result<()> {
        let followed = self.followed(media).await?;
        let due: Vec<i64> =
            followed.into_iter().map(|(id, _)| id).filter(|id| shown.contains(id)).collect();
        if due.is_empty() {
            return Ok(());
        }
        let refreshed = self.refresh_followed(Lane::Page, media, &due).await;
        // Also after a failure, which may have come after some of them.
        self.events.send(Event::Titles { media, ids: due });
        refreshed
    }

    async fn refresh_followed(self: &Arc<Self>, lane: Lane, media: Media, ids: &[i64]) -> Result<()> {
        match media {
            Media::Anime => {
                for batch in ids.chunks(tenrai::BATCH) {
                    self.refresh_anime(lane, batch).await?;
                }
            }
            Media::Game => {
                for batch in ids.chunks(igdb::BATCH) {
                    self.refresh_games(lane, batch).await?;
                }
            }
            Media::Tv | Media::Movie => {
                for id in ids {
                    match self.refresh_tracked(lane, media, *id).await {
                        Err(Error::NotFound { .. }) => {}
                        refreshed => drop(refreshed?),
                    }
                }
            }
        }
        Ok(())
    }
}
