//! Finds the picture of an achievement.
//!
//! Clients upload where a picture was. Steam moves them now and then, so when
//! none of the known addresses works, the current file names are looked up.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use super::{
    assets::{Asset, Assets, MAX_ASSET, sniff},
    read::{self, ImageSource},
    upload::{GameRef, identifier_in, is_steam_image},
};
use crate::{
    clock::{DAY, MINUTE, now_ms},
    db::Db,
    error::{Error, Result},
    providers::{Lane, ProviderError},
    sync::Sync,
};

/// Steam has the pictures of every game in `community_assets`. The older
/// folder lacks many of newer games, so it is only for when the first does not
/// answer. Each host has just one of the two.
const FOLDERS: [&str; 4] = [
    "https://shared.steamstatic.com/community_assets/images/apps",
    "https://shared.akamai.steamstatic.com/community_assets/images/apps",
    "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps",
    "https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps",
];
/// Addresses are looked up again after this time, while the picture still works.
const LOOKUP_AGE: i64 = 30 * DAY;
/// A lookup this recent is not repeated, even if the picture does not load.
const RECENT: i64 = 10 * MINUTE;
const LOOKUP_RETRY: Duration = Duration::from_secs(60 * 60);
const ADDRESS_RETRY: Duration = Duration::from_secs(60);
/// The longest a request spends on addresses, and on a lookup.
const ADDRESS_BUDGET: Duration = Duration::from_secs(5);
const LOOKUP_BUDGET: Duration = Duration::from_secs(8);

pub struct Images {
    db: Db,
    assets: Assets,
    sync: Arc<Sync>,
    http: reqwest::Client,
    /// Replaces Steam's image hosts in tests.
    cdn: Option<String>,
    failed: Mutex<HashMap<String, Instant>>,
    lookups: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl ImageSource {
    /// Every address worth trying; the source that was confirmed last leads.
    fn urls(&self, app_id: &str) -> Vec<String> {
        let uploaded_name = self
            .uploaded_identifier
            .clone()
            .or_else(|| self.uploaded_url.as_deref().and_then(identifier_in));
        let uploaded = self
            .uploaded_url
            .clone()
            .filter(|url| is_steam_image(url, app_id))
            .into_iter()
            .chain(uploaded_name.iter().flat_map(|name| addresses(app_id, name)));
        let found = self.found_identifier.iter().flat_map(|name| addresses(app_id, name));
        let ordered: Vec<String> = if self.found_at > self.uploaded_at {
            found.chain(uploaded).collect()
        } else {
            uploaded.chain(found).collect()
        };
        let mut urls = Vec::new();
        for url in ordered {
            if !urls.contains(&url) {
                urls.push(url);
            }
        }
        urls
    }

    fn is_older_than(&self, age: i64) -> bool {
        self.uploaded_at.max(self.found_at).is_none_or(|checked| checked < now_ms() - age)
    }
}

fn addresses(app_id: &str, name: &str) -> impl Iterator<Item = String> {
    FOLDERS.iter().map(move |folder| format!("{folder}/{app_id}/{name}"))
}

impl Images {
    pub fn new(db: Db, assets: Assets, sync: Arc<Sync>, cdn: Option<String>) -> Result<Self> {
        Ok(Self {
            db,
            assets,
            sync,
            http: crate::providers::http_client(reqwest::redirect::Policy::none())?,
            cdn,
            failed: Mutex::default(),
            lookups: Mutex::default(),
        })
    }

    fn failed(&self) -> MutexGuard<'_, HashMap<String, Instant>> {
        self.failed.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn failed_within(&self, what: &str, time: Duration) -> bool {
        self.failed().get(what).is_some_and(|at| at.elapsed() < time)
    }

    fn remember_failure(&self, what: String) {
        let mut failed = self.failed();
        failed.retain(|_, at| at.elapsed() < LOOKUP_RETRY);
        failed.insert(what, Instant::now());
    }

    pub async fn picture(self: &Arc<Self>, game: &GameRef, language: &str, key: &str) -> Result<Asset> {
        let app_id = &game.source_game_id;
        let source = read::image_source(&self.db, game, language, key).await?;
        if let Some(picture) = self.first_that_loads(&source.urls(app_id), false).await {
            if source.is_older_than(LOOKUP_AGE) {
                let (images, game, language) = (self.clone(), game.clone(), language.to_owned());
                self.sync.spawn(async move {
                    let _ = images.look_up(Lane::Job, &game, &language, LOOKUP_AGE).await;
                });
            }
            return Ok(picture);
        }
        if self.look_up(Lane::Page, game, language, RECENT).await {
            let source = read::image_source(&self.db, game, language, key).await?;
            // Fresh file names earn one more try, also for addresses that
            // just failed.
            if let Some(picture) = self.first_that_loads(&source.urls(app_id), true).await {
                return Ok(picture);
            }
        }
        match source.asset_hash {
            Some(hash) => self.assets.read(&hash).await,
            None => {
                Err(Error::not_found("achievement_image_not_found", "achievement image was not found"))
            }
        }
    }

    async fn first_that_loads(&self, urls: &[String], again: bool) -> Option<Asset> {
        let deadline = tokio::time::Instant::now() + ADDRESS_BUDGET;
        for url in urls {
            if !again && self.failed_within(url, ADDRESS_RETRY) {
                continue;
            }
            match tokio::time::timeout_at(deadline, self.load(url)).await {
                Ok(Some(picture)) => {
                    self.failed().remove(url);
                    return Some(picture);
                }
                Ok(None) => self.remember_failure(url.clone()),
                Err(_) => {
                    self.remember_failure(url.clone());
                    return None;
                }
            }
        }
        None
    }

    async fn load(&self, url: &str) -> Option<Asset> {
        let address = match &self.cdn {
            Some(cdn) => {
                let url = url::Url::parse(url).ok()?;
                format!("{cdn}{}", url.path())
            }
            None => url.to_owned(),
        };
        let mut response =
            self.http.get(address).send().await.ok().filter(|answer| answer.status().is_success())?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if bytes.len() + chunk.len() > MAX_ASSET {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        let mime = sniff(&bytes).filter(|mime| matches!(*mime, "image/png" | "image/jpeg"))?;
        Some(Asset { mime, bytes })
    }

    /// Looks up the current file names of a game's achievement pictures.
    /// Returns whether newer names than before are known afterwards.
    pub async fn look_up(&self, lane: Lane, game: &GameRef, language: &str, age: i64) -> bool {
        let name = format!("{}:{language}", game.source_game_id);
        let lock = {
            let mut lookups = self.lookups.lock().unwrap_or_else(PoisonError::into_inner);
            // Locks that nobody holds are of no more use.
            lookups.retain(|_, lock| Arc::strong_count(lock) > 1);
            lookups.entry(name.clone()).or_default().clone()
        };
        let Ok(_turn) = tokio::time::timeout(LOOKUP_BUDGET, lock.lock()).await else { return false };
        match last_lookup(&self.db, game, language).await {
            // Somebody else just did it, maybe while this request waited.
            Ok(Some(at)) if at > now_ms() - age => return at > now_ms() - 5 * crate::clock::SECOND,
            Ok(_) => {}
            Err(_) => return false,
        }
        if self.failed_within(&name, LOOKUP_RETRY) {
            return false;
        }
        let app_id = &game.source_game_id;
        let providers = &self.sync.providers;
        let lookup = async {
            match providers.steam.achievement_icons(lane, app_id, language).await {
                Ok(icons) if !icons.is_empty() => Ok(icons),
                _ => providers.steam_hunters.achievement_icons(lane, app_id).await,
            }
        };
        let found = tokio::time::timeout(LOOKUP_BUDGET, lookup)
            .await
            .unwrap_or(Err(ProviderError::Unavailable("Steam")));
        let stored = match found {
            Ok(icons) => store_names(&self.db, game, language, &icons).await,
            Err(error) => Err(error.into()),
        };
        match stored {
            Ok(()) => {
                self.failed().remove(&name);
                true
            }
            Err(error) => {
                tracing::info!(app_id, %error, "achievement pictures could not be looked up");
                self.remember_failure(name);
                false
            }
        }
    }
}

async fn last_lookup(db: &Db, game: &GameRef, language: &str) -> Result<Option<i64>> {
    Ok(sqlx::query_scalar(
        "SELECT MAX(s.refreshed_at) FROM achievement_image_sources s JOIN activity_games g ON g.id = s.game_id
          WHERE g.source = ?1 AND g.source_game_id = ?2 AND s.language = ?3",
    )
    .bind(&game.source)
    .bind(&game.source_game_id)
    .bind(language)
    .fetch_one(&db.read)
    .await?)
}

/// Every achievement counts as looked up, also those without a picture, so
/// they do not cause another lookup each time.
async fn store_names(db: &Db, game: &GameRef, language: &str, icons: &[(String, String)]) -> Result<()> {
    let icons: HashMap<&str, &str> =
        icons.iter().map(|(key, name)| (key.as_str(), name.as_str())).collect();
    let mut tx = db.write().await?;
    sqlx::query(
        "INSERT INTO achievement_image_sources(game_id, language, api_name, identifier, refreshed_at)
         SELECT DISTINCT c.game_id, c.language, d.api_name, NULL, ?4
           FROM activity_games g JOIN catalogs c ON c.game_id = g.id
           JOIN achievement_definitions d ON d.catalog_id = c.id
          WHERE g.source = ?1 AND g.source_game_id = ?2 AND c.language = ?3
         ON CONFLICT(game_id, language, api_name) DO UPDATE SET refreshed_at = excluded.refreshed_at",
    )
    .bind(&game.source)
    .bind(&game.source_game_id)
    .bind(language)
    .bind(now_ms())
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE achievement_image_sources SET identifier = (?4 ->> ('$.' || json_quote(api_name)))
          WHERE language = ?3
            AND game_id = (SELECT id FROM activity_games WHERE source = ?1 AND source_game_id = ?2)
            AND EXISTS (SELECT 1 FROM json_each(?4) known WHERE known.key = api_name)",
    )
    .bind(&game.source)
    .bind(&game.source_game_id)
    .bind(language)
    .bind(serde_json::to_string(&icons)?)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Games whose pictures were not looked up or confirmed for a month.
pub async fn due_for_lookup(db: &Db) -> Result<Vec<(String, String)>> {
    Ok(sqlx::query_as(
        "SELECT g.source_game_id, c.language FROM catalogs c JOIN activity_games g ON g.id = c.game_id
          WHERE g.source = 'steam'
          GROUP BY g.id, c.language
         HAVING MAX((SELECT COALESCE(MAX(d.image_source_refreshed_at), ?2) FROM achievement_definitions d
                      WHERE d.catalog_id = c.id)) < ?1
            AND (SELECT COALESCE(MAX(s.refreshed_at), 0) FROM achievement_image_sources s
                  WHERE s.game_id = g.id AND s.language = c.language) < ?1",
    )
    .bind(now_ms() - LOOKUP_AGE)
    .bind(now_ms())
    .fetch_all(&db.read)
    .await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_source_confirmed_last_is_tried_first() {
        let mut source = ImageSource {
            uploaded_url: Some(
                "https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/480/old.jpg".into(),
            ),
            uploaded_at: Some(10),
            found_identifier: Some("new.jpg".into()),
            found_at: Some(5),
            ..ImageSource::default()
        };
        let urls = source.urls("480");
        assert_eq!(urls.len(), 8);
        assert!(urls[0].starts_with("https://steamcdn-a") && urls[0].ends_with("/old.jpg"));
        source.found_at = Some(20);
        assert!(source.urls("480")[0].ends_with("/480/new.jpg"));
        // An address of another app is ignored, but its file name may be right.
        assert!(source.urls("620").iter().all(|url| url.contains("/apps/620/")));
    }
}
