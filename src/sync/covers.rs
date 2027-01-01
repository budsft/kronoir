//! Looks for covers of tracked games at SteamGridDB, and keeps copies of them.
//!
//! Timelines never ask for any. Scrolling through the years would ask about
//! thousands of games, and the originals are ten times as large as IGDB's.

use std::{
    collections::HashSet,
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime},
};

use futures_util::future::join_all;
use image::codecs::jpeg::JpegEncoder;
use uuid::Uuid;

use super::{
    Sync, Target,
    tints::{decode, tint_of},
};
use crate::{
    cache,
    clock::{DAY, now_ms},
    covers::{self, Cover, CoverChoice, CoverChoices, Due, Found},
    domain::media::{Media, Status},
    error::{Error, Result},
    events::Event,
    providers::{
        Lane, ProviderError,
        steamgriddb::{BATCH, Picture},
    },
    titles::{self, TitleCard},
};

/// People vote, so another cover can be the best after a while.
const LIFETIME: i64 = 30 * DAY;
/// Makes a copy of about 110 KB that looks like the original.
const QUALITY: u8 = 85;
/// A copy that nothing refers to yet may belong to a game that is being stored.
const ABANDONED: Duration = Duration::from_secs(24 * 60 * 60);

/// What came of looking for covers.
#[derive(Default)]
pub(crate) struct Looked {
    pub changed: usize,
    /// The names of the games that are still due, and why.
    pub failed: Vec<(String, Error)>,
}

fn unavailable() -> Error {
    ProviderError::Unavailable("SteamGridDB").into()
}

impl Sync {
    /// The tracked games to look up. None without a key.
    pub(crate) async fn due_covers(&self) -> Result<Vec<Due>> {
        if self.providers.steamgriddb.missing().is_some() {
            return Ok(Vec::new());
        }
        covers::due(&self.db, now_ms() - LIFETIME).await
    }

    /// Looks for covers of the games a page shows, as far as they are due, while
    /// the page is already on screen.
    pub(super) fn cover_shown(self: &Arc<Self>, shown: HashSet<i64>) {
        if self.providers.steamgriddb.missing().is_some() || self.failed_recently(&Target::Covers) {
            return;
        }
        let Some(claim) = self.claim(Target::Covers) else { return };
        let sync = self.clone();
        self.spawn(async move {
            // Moved in whole, so the claim lasts as long as the work.
            let mut claim = claim;
            let looked: Result<()> = async {
                let mut due = sync.due_covers().await?;
                due.retain(|game| shown.contains(&game.game_id));
                for batch in due.chunks(BATCH) {
                    for (_, error) in sync.refresh_covers(Lane::Page, batch).await?.failed {
                        claim.failed = true;
                        tracing::info!(%error, "a cover could not be copied");
                    }
                }
                Ok(())
            }
            .await;
            if let Err(error) = looked {
                claim.failed = true;
                tracing::info!(%error, "covers could not be looked up");
            }
        });
    }

    /// Finds the best covers of up to `BATCH` games.
    pub(crate) async fn refresh_covers(&self, lane: Lane, due: &[Due]) -> Result<Looked> {
        // Two games can be the same app.
        let apps: HashSet<i64> = due.iter().map(|game| game.steam_app_id).collect();
        let apps: Vec<i64> = apps.into_iter().collect();
        let best = self.providers.steamgriddb.best(lane, &apps).await?;
        let stored = join_all(due.iter().map(async |game| {
            let picture = best.get(&game.steam_app_id).ok_or_else(unavailable)?.as_ref();
            let (game_id, steam_app_id) = (game.game_id, game.steam_app_id);
            let tint = self.copied_tint(picture).await?;
            let found = Found { game_id, steam_app_id, picture, tint, chosen: false };
            covers::store(&self.db, found, false).await?;
            Ok(picture.map(|picture| picture.id) != game.picture_id)
        }))
        .await;
        let mut looked = Looked::default();
        for (game, stored) in due.iter().zip(stored) {
            match stored {
                Ok(changed) => looked.changed += usize::from(changed),
                Err(error) => looked.failed.push((game.title.clone(), error)),
            }
        }
        if looked.changed > 0 {
            self.events.send(Event::Library { media: Media::Game });
        }
        Ok(looked)
    }

    /// Makes sure there is a copy of a picture, and gives its colour.
    async fn copied_tint(&self, picture: Option<&Picture>) -> Result<Option<String>> {
        let Some(picture) = picture else { return Ok(None) };
        let copy = self.copy(picture.id, &picture.file).await?;
        tokio::task::spawn_blocking(move || tint_of(&copy))
            .await
            .map_err(|error| Error::internal("could not find the colour of a cover", error))
    }

    fn copy_path(&self, picture_id: i64) -> PathBuf {
        self.cover_dir.join(format!("{picture_id}.jpg"))
    }

    /// The copy of a picture that a game uses. A restored backup comes without
    /// copies, so a missing one is made again.
    pub async fn cover_picture(&self, picture_id: i64) -> Result<Vec<u8>> {
        let (picture_id, file) = covers::stored(&self.db, picture_id)
            .await?
            .ok_or_else(|| Error::not_found("unknown_cover", "no game uses this cover"))?;
        self.copy(picture_id, &file).await
    }

    async fn copy(&self, picture_id: i64, file: &str) -> Result<Vec<u8>> {
        let path = self.copy_path(picture_id);
        if let Ok(copy) = tokio::fs::read(&path).await {
            return Ok(copy);
        }
        // The originals are large, so only a few are read at a time.
        let _turn = self.copying.acquire().await.expect("copying is never closed");
        let original = self
            .load_image(&format!("{}/grid/{file}", self.cover_host), Duration::from_secs(30))
            .await
            .ok_or_else(unavailable)?
            .ok_or_else(|| Error::from(ProviderError::Unreadable("SteamGridDB")))?;
        let copy = tokio::task::spawn_blocking(move || smaller(&original))
            .await
            .map_err(|error| Error::internal("could not copy a cover", error))?
            .ok_or_else(|| Error::from(ProviderError::Unreadable("SteamGridDB")))?;
        // Renamed when it is whole, so that nobody ever reads half of it.
        let partial = self.cover_dir.join(format!("{}.partial", Uuid::new_v4()));
        let written = async {
            tokio::fs::create_dir_all(&self.cover_dir).await?;
            tokio::fs::write(&partial, &copy).await?;
            tokio::fs::rename(&partial, &path).await
        };
        written.await.map_err(|error| Error::internal("could not store a cover", error))?;
        Ok(copy)
    }

    /// Removes the copies that no game uses any more. Returns how many.
    pub(crate) async fn remove_unused_covers(&self) -> Result<u64> {
        let used: HashSet<PathBuf> =
            covers::used(&self.db).await?.into_iter().map(|id| self.copy_path(id)).collect();
        // Without any covers there is no folder.
        let Ok(mut files) = tokio::fs::read_dir(&self.cover_dir).await else { return Ok(0) };
        let mut removed = 0;
        while let Ok(Some(file)) = files.next_entry().await {
            let written = file.metadata().await.and_then(|file| file.modified());
            let abandoned = written
                .is_ok_and(|at| SystemTime::now().duration_since(at).is_ok_and(|age| age > ABANDONED));
            if abandoned && !used.contains(&file.path()) {
                removed += u64::from(tokio::fs::remove_file(file.path()).await.is_ok());
            }
        }
        Ok(removed)
    }

    /// Whether the owner can choose the cover of a game.
    pub(super) async fn has_cover_choices(&self, id: i64) -> Result<bool> {
        Ok(self.providers.steamgriddb.missing().is_none() && covers::game(&self.db, id).await?.is_some())
    }

    async fn cover_game(&self, id: i64) -> Result<covers::Game> {
        covers::game(&self.db, id).await?.ok_or_else(|| {
            Error::conflict("no_cover_choices", "only games from Steam that you track have other covers")
        })
    }

    async fn pictures(&self, app_id: i64) -> Result<Vec<Picture>> {
        let key = format!("covers:{app_id}");
        if let Some(pictures) = cache::get(&self.db, &key).await? {
            return Ok(pictures);
        }
        let pictures = self.providers.steamgriddb.covers(Lane::Page, app_id).await?;
        cache::put(&self.db, &key, &pictures, DAY).await?;
        Ok(pictures)
    }

    pub async fn cover_choices(&self, id: i64) -> Result<CoverChoices> {
        let game = self.cover_game(id).await?;
        let thumb = |picture: &Picture| format!("{}/thumb/{}", self.cover_host, picture.thumb);
        let pictures = self.pictures(game.steam_app_id).await?;
        Ok(CoverChoices {
            original: game.original,
            pictures: pictures
                .into_iter()
                .map(|picture| CoverChoice {
                    id: picture.id,
                    thumb: thumb(&picture),
                    author: picture.author,
                })
                .collect(),
            current: game.picture_id,
            chosen: game.chosen,
        })
    }

    /// Shows a picture of the owner's choice, or IGDB's cover, from now on.
    pub async fn choose_cover(&self, id: i64, picture_id: Option<i64>) -> Result<Cover> {
        let game = self.cover_game(id).await?;
        let pictures = self.pictures(game.steam_app_id).await?;
        let picture = match picture_id {
            Some(wanted) => {
                Some(pictures.iter().find(|picture| picture.id == wanted).ok_or_else(|| {
                    Error::bad_request("unknown_cover", "this cover is no longer offered for the game")
                })?)
            }
            None => None,
        };
        self.decide_cover(id, game.steam_app_id, picture, true).await
    }

    /// Takes the owner's choice back and shows the best cover.
    pub async fn reset_cover(&self, id: i64) -> Result<Cover> {
        let game = self.cover_game(id).await?;
        let pictures = self.pictures(game.steam_app_id).await?;
        self.decide_cover(id, game.steam_app_id, pictures.first(), false).await
    }

    async fn decide_cover(
        &self,
        game_id: i64,
        steam_app_id: i64,
        picture: Option<&Picture>,
        chosen: bool,
    ) -> Result<Cover> {
        let tint = self.copied_tint(picture).await?;
        let found = Found { game_id, steam_app_id, picture, tint, chosen };
        covers::store(&self.db, found, true).await?;
        self.events.send(Event::Library { media: Media::Game });
        let row = titles::find(&self.db, Media::Game, game_id).await?.ok_or(Error::Internal)?;
        let mut card = TitleCard::new(row, Status::Planned);
        covers::dress(&self.db, [&mut card]).await?;
        Ok(Cover { image_url: card.image_url, tint: card.tint })
    }
}

fn smaller(original: &[u8]) -> Option<Vec<u8>> {
    let mut copy = Vec::new();
    let picture = decode(original)?.to_rgb8();
    picture.write_with_encoder(JpegEncoder::new_with_quality(&mut copy, QUALITY)).ok()?;
    Some(copy)
}
