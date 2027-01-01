//! Puts a game into progress once it is played.
//!
//! What is stored decides, and not what was just sent. So nothing is lost if a
//! provider does not answer: the next session or the daily job tries again.

use std::sync::Arc;

use super::Sync;
use crate::{
    activity::read::{self, Played},
    cache,
    clock::{DAY, now_ms},
    domain::media::Media,
    error::Result,
    providers::Lane,
    titles,
};

/// Krotrek sends everything it knows when it is connected, or when somebody
/// imports old sessions. What was last played before this is history.
const RECENT: i64 = 7 * DAY;
/// Some apps on Steam are no games, and IGDB does not know every game.
const UNKNOWN_FOR: i64 = 7 * DAY;

impl Sync {
    /// Called when play sessions have arrived. Nobody waits for it.
    pub fn sessions_arrived(self: &Arc<Self>, last_ended_at: i64) {
        if last_ended_at < now_ms() - RECENT {
            return;
        }
        let sync = self.clone();
        self.spawn(async move {
            // Whatever went wrong, the daily job tries again.
            let _ = sync.start_played_games().await;
        });
    }

    /// Starts the games that were played lately and are not on the shelf yet, if
    /// the owner wants that. Returns how many.
    pub(crate) async fn start_played_games(self: &Arc<Self>) -> Result<usize> {
        // Sessions of several games arrive one after the other.
        let _turn = self.starting.lock().await;
        if !self.settings.load().await?.activity.start_played {
            return Ok(0);
        }
        let mut started = 0;
        for played in read::played_since(&self.db, now_ms() - RECENT).await? {
            match self.start_played(&played).await {
                Ok(new) => started += usize::from(new),
                Err(error) => {
                    tracing::info!(app_id = played.app_id, %error, "a game that was played could not be added");
                }
            }
        }
        Ok(started)
    }

    async fn start_played(self: &Arc<Self>, played: &Played) -> Result<bool> {
        let id = match titles::of_steam_app(&self.db, played.app_id).await? {
            Some(id) => Some(id),
            None => self.find_steam_game(played.app_id).await?,
        };
        match id {
            Some(id) => self.library.start_played(id, played.first_at).await,
            None => Ok(false),
        }
    }

    /// Asks IGDB for a game that is on no shelf and no timeline.
    async fn find_steam_game(self: &Arc<Self>, app_id: i64) -> Result<Option<i64>> {
        let key = format!("no-game:{app_id}");
        if cache::get::<bool>(&self.db, &key).await?.is_some() {
            return Ok(None);
        }
        let Some(found) = self.providers.igdb.by_steam_app(Lane::Job, app_id).await? else {
            cache::put(&self.db, &key, &true, UNKNOWN_FOR).await?;
            return Ok(None);
        };
        let id = found.0.external_id;
        self.store_details(vec![found]).await?;
        if let Err(error) = self.resolve_steam_apps(Lane::Job, &[id]).await {
            tracing::info!(id, %error, "the Steam app of a game is uncertain");
        }
        self.tint(Media::Game, &[id]).await;
        Ok(Some(id))
    }
}
