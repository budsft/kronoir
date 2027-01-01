//! What the owner did with a title: its status, dates and review.

use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;

use crate::{
    clock::{iso_date, now_ms},
    db::Db,
    domain::media::{Media, Status},
    error::{Error, Result},
    events::{Event, Events},
    settings::SettingsStore,
};

const MAX_IMPRESSION: usize = 280;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub liked: Option<bool>,
    /// Zero to five stars in half steps; zero means not rated.
    pub rating: f64,
    pub impression: String,
    pub reviewed_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    pub status: Status,
    pub added_at: i64,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub dropped_at: Option<i64>,
    pub review: Option<Review>,
}

#[derive(sqlx::FromRow)]
struct EntryRow {
    status: Status,
    added_at: i64,
    started_at: Option<i64>,
    finished_at: Option<i64>,
    dropped_at: Option<i64>,
    liked: Option<bool>,
    rating: f64,
    impression: String,
    reviewed_at: Option<i64>,
}

impl From<EntryRow> for LibraryEntry {
    fn from(row: EntryRow) -> Self {
        let reviewed = row.reviewed_at.is_some()
            || row.liked.is_some()
            || row.rating > 0.0
            || !row.impression.is_empty();
        Self {
            status: row.status,
            added_at: row.added_at,
            started_at: row.started_at,
            finished_at: row.finished_at,
            dropped_at: row.dropped_at,
            review: reviewed.then_some(Review {
                liked: row.liked,
                rating: row.rating,
                impression: row.impression,
                reviewed_at: row.reviewed_at,
            }),
        }
    }
}

/// Where on the timeline a title was tracked from.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TimelineSpot {
    pub released_on: Option<String>,
    pub season_number: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusChange {
    /// The status the owner was looking at. If it changed meanwhile, for
    /// example on another device, the request is refused.
    pub from: Status,
    pub to: Status,
    #[serde(default)]
    pub spot: TimelineSpot,
}

#[derive(Debug, Deserialize)]
pub struct ReviewInput {
    pub liked: Option<bool>,
    pub rating: f64,
    pub impression: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipItem {
    pub id: i64,
    #[serde(default)]
    pub released_on: Option<String>,
    #[serde(default)]
    pub season_number: Option<i64>,
}

#[derive(Clone)]
pub struct Library {
    db: Db,
    events: Events,
    settings: SettingsStore,
}

impl Library {
    pub fn new(db: Db, events: Events, settings: SettingsStore) -> Self {
        Self { db, events, settings }
    }

    pub async fn entry(&self, media: Media, id: i64) -> Result<Option<LibraryEntry>> {
        let mut connection = self.db.read.acquire().await.map_err(Error::from)?;
        load(&mut connection, media, id).await
    }

    pub async fn change_status(
        &self,
        media: Media,
        id: i64,
        change: StatusChange,
    ) -> Result<LibraryEntry> {
        let mut tx = self.db.write().await?;
        let current = load(&mut tx, media, id).await?.map_or(Status::Planned, |entry| entry.status);
        if current != change.from {
            return Err(Error::conflict(
                "status_changed",
                format!("this title is already {}", describe(current)),
            ));
        }
        check_transition(current, change.to)?;
        store_status(&mut tx, media, id, change.to, &change.spot, now_ms()).await?;
        let entry = load(&mut tx, media, id).await?.ok_or(Error::Internal)?;
        tx.commit().await?;
        self.changed(media).await;
        Ok(entry)
    }

    /// Skips every listed title that has not been started. Returns their ids.
    pub async fn skip_not_started(&self, media: Media, items: &[SkipItem]) -> Result<Vec<i64>> {
        let now = now_ms();
        let mut skipped = Vec::new();
        let mut tx = self.db.write().await?;
        for item in items {
            let status = load(&mut tx, media, item.id).await?.map(|entry| entry.status);
            if !matches!(status, None | Some(Status::Planned)) {
                continue;
            }
            let spot = TimelineSpot {
                released_on: item.released_on.clone(),
                season_number: item.season_number,
            };
            store_status(&mut tx, media, item.id, Status::Skipped, &spot, now).await?;
            skipped.push(item.id);
        }
        tx.commit().await?;
        self.changed(media).await;
        Ok(skipped)
    }

    /// Undoes a skip of many titles. Those that are no longer skipped, for
    /// example because another device started them, stay as they are.
    pub async fn bring_back(&self, media: Media, ids: &[i64]) -> Result<()> {
        let now = now_ms();
        let mut tx = self.db.write().await?;
        for id in ids {
            let status = load(&mut tx, media, *id).await?.map(|entry| entry.status);
            if status == Some(Status::Skipped) {
                store_status(&mut tx, media, *id, Status::Planned, &TimelineSpot::default(), now)
                    .await?;
            }
        }
        tx.commit().await?;
        self.changed(media).await;
        Ok(())
    }

    pub async fn save_review(&self, media: Media, id: i64, input: ReviewInput) -> Result<LibraryEntry> {
        let impression = input.impression.trim();
        if !(0.0..=5.0).contains(&input.rating) || (input.rating * 2.0).fract() != 0.0 {
            return Err(Error::bad_request("invalid_rating", "a rating is 0 to 5 stars in half steps"));
        }
        if impression.chars().count() > MAX_IMPRESSION {
            return Err(Error::bad_request(
                "impression_too_long",
                format!("an impression is at most {MAX_IMPRESSION} characters"),
            ));
        }
        if input.liked.is_none() && input.rating == 0.0 && impression.is_empty() {
            return Err(Error::bad_request("empty_review", "add a rating, a thumb or a few words"));
        }
        let now = now_ms();
        let mut tx = self.db.write().await?;
        require_title(&mut tx, media, id).await?;
        sqlx::query(
            "INSERT INTO library(media, external_id, status, added_at, liked, rating, impression, reviewed_at, updated_at)
             VALUES (?1, ?2, 'planned', ?6, ?3, ?4, ?5, ?6, ?6)
             ON CONFLICT(media, external_id) DO UPDATE SET
                 liked = excluded.liked, rating = excluded.rating, impression = excluded.impression,
                 reviewed_at = COALESCE(reviewed_at, excluded.reviewed_at), updated_at = excluded.updated_at",
        )
        .bind(media)
        .bind(id)
        .bind(input.liked)
        .bind(input.rating)
        .bind(impression)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        let entry = load(&mut tx, media, id).await?.ok_or(Error::Internal)?;
        tx.commit().await?;
        self.changed(media).await;
        Ok(entry)
    }

    /// Starts a game because it was played. What the owner decided about it after
    /// that first time stands, or the next session would undo it. Returns whether
    /// the game was started.
    pub async fn start_played(&self, id: i64, first_played_at: i64) -> Result<bool> {
        let mut tx = self.db.write().await?;
        let started = sqlx::query(
            "INSERT INTO library(media, external_id, status, added_at, started_at, updated_at)
             VALUES ('game', ?1, 'watching', ?2, ?3, ?2)
             ON CONFLICT(media, external_id) DO UPDATE SET
                 status = excluded.status, started_at = excluded.started_at, updated_at = excluded.updated_at
              WHERE library.status IN ('planned', 'skipped') AND library.updated_at < excluded.started_at",
        )
        .bind(id)
        .bind(now_ms())
        .bind(first_played_at)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            > 0;
        tx.commit().await?;
        if started {
            self.changed(Media::Game).await;
        }
        Ok(started)
    }

    /// Removes the review and keeps the status.
    pub async fn delete_review(&self, media: Media, id: i64) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query(
            "UPDATE library SET liked = NULL, rating = 0, impression = '', reviewed_at = NULL, updated_at = ?3
              WHERE media = ?1 AND external_id = ?2",
        )
        .bind(media)
        .bind(id)
        .bind(now_ms())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.changed(media).await;
        Ok(())
    }

    async fn changed(&self, media: Media) {
        if let Err(error) = self.settings.enable_shelf(media).await {
            tracing::warn!(%media, %error, "could not add the shelf to the navigation");
        }
        self.events.send(Event::Library { media });
    }
}

fn describe(status: Status) -> &'static str {
    match status {
        Status::Planned => "not started",
        Status::Watching => "in progress",
        Status::Stashed => "stashed",
        Status::Finished => "finished",
        Status::Skipped => "skipped",
        Status::Dropped => "dropped",
    }
}

/// Only something in progress can be stashed, and a stashed title is either
/// resumed or reset. Every other change is allowed.
fn check_transition(from: Status, to: Status) -> Result<()> {
    let allowed = match (from, to) {
        (Status::Stashed, Status::Watching | Status::Planned | Status::Stashed) => true,
        (Status::Stashed, _) => false,
        (from, Status::Stashed) => from == Status::Watching,
        _ => true,
    };
    if allowed {
        Ok(())
    } else {
        Err(Error::conflict(
            "invalid_transition",
            format!("a title that is {} cannot become {}", describe(from), describe(to)),
        ))
    }
}

async fn load(connection: &mut SqliteConnection, media: Media, id: i64) -> Result<Option<LibraryEntry>> {
    let row: Option<EntryRow> = sqlx::query_as(
        "SELECT status, added_at, started_at, finished_at, dropped_at, liked, rating, impression, reviewed_at
           FROM library WHERE media = ?1 AND external_id = ?2",
    )
    .bind(media)
    .bind(id)
    .fetch_optional(connection)
    .await?;
    Ok(row.map(Into::into))
}

async fn require_title(connection: &mut SqliteConnection, media: Media, id: i64) -> Result<()> {
    let known: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM titles WHERE media = ?1 AND external_id = ?2")
            .bind(media)
            .bind(id)
            .fetch_optional(connection)
            .await?;
    known.map(|_| ()).ok_or_else(|| Error::not_found("unknown_title", "that title is not known yet"))
}

/// Resuming from the stash keeps the original start date; reaching the same
/// outcome twice keeps its first date.
async fn store_status(
    connection: &mut SqliteConnection,
    media: Media,
    id: i64,
    status: Status,
    spot: &TimelineSpot,
    now: i64,
) -> Result<()> {
    require_title(connection, media, id).await?;
    sqlx::query(
        "INSERT INTO library(media, external_id, status, timeline_on, season_number, added_at,
             started_at, finished_at, dropped_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6,
             IIF(?3 = 'watching', ?6, NULL), IIF(?3 = 'finished', ?6, NULL), IIF(?3 = 'dropped', ?6, NULL), ?6)
         ON CONFLICT(media, external_id) DO UPDATE SET
             timeline_on = COALESCE(excluded.timeline_on, timeline_on),
             season_number = COALESCE(excluded.season_number, season_number),
             started_at = CASE
                 WHEN ?3 = 'stashed' THEN started_at
                 WHEN ?3 = 'watching' AND status IN ('stashed', 'watching') THEN COALESCE(started_at, ?6)
                 WHEN ?3 = 'watching' THEN ?6
             END,
             finished_at = IIF(?3 = 'finished', COALESCE(finished_at, ?6), NULL),
             dropped_at = IIF(?3 = 'dropped', COALESCE(dropped_at, ?6), NULL),
             status = ?3,
             updated_at = ?6",
    )
    .bind(media)
    .bind(id)
    .bind(status)
    .bind(spot.released_on.as_deref().and_then(iso_date))
    .bind(spot.season_number)
    .bind(now)
    .execute(connection)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::media::Category,
        titles::{Title, upsert},
    };

    async fn library() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("test.db")).await.unwrap();
        let mut tx = db.write().await.unwrap();
        for id in 1..=3 {
            upsert(&mut tx, &[Title::new(Media::Anime, id, format!("Title {id}"), Category::Series)], 1)
                .await
                .unwrap();
        }
        tx.commit().await.unwrap();
        let events = Events::default();
        let settings = SettingsStore::new(db.clone(), events.clone());
        (dir, Library::new(db, events, settings))
    }

    fn change(from: Status, to: Status) -> StatusChange {
        StatusChange { from, to, spot: TimelineSpot::default() }
    }

    #[tokio::test]
    async fn statuses_follow_the_rules_and_keep_their_dates() {
        use Status::*;
        let (_dir, library) = library().await;
        let started = library.change_status(Media::Anime, 1, change(Planned, Watching)).await.unwrap();
        assert!(started.started_at.is_some());

        let stashed = library.change_status(Media::Anime, 1, change(Watching, Stashed)).await.unwrap();
        assert_eq!(stashed.started_at, started.started_at);
        for refused in [Finished, Skipped, Dropped] {
            let result = library.change_status(Media::Anime, 1, change(Stashed, refused)).await;
            assert!(matches!(result, Err(Error::Conflict { code: "invalid_transition", .. })));
        }
        let resumed = library.change_status(Media::Anime, 1, change(Stashed, Watching)).await.unwrap();
        assert_eq!(resumed.started_at, started.started_at);

        let finished = library.change_status(Media::Anime, 1, change(Watching, Finished)).await.unwrap();
        assert!(finished.finished_at.is_some() && finished.started_at.is_none());
        let again = library.change_status(Media::Anime, 1, change(Finished, Finished)).await.unwrap();
        assert_eq!(again.finished_at, finished.finished_at);
        let reset = library.change_status(Media::Anime, 1, change(Finished, Planned)).await.unwrap();
        assert_eq!((reset.finished_at, reset.started_at), (None, None));
        assert!(library.change_status(Media::Anime, 1, change(Planned, Stashed)).await.is_err());
    }

    #[tokio::test]
    async fn stale_and_unknown_titles_are_refused() {
        let (_dir, library) = library().await;
        library.change_status(Media::Anime, 1, change(Status::Planned, Status::Watching)).await.unwrap();
        // Another device still shows the title as not started.
        let stale =
            library.change_status(Media::Anime, 1, change(Status::Planned, Status::Skipped)).await;
        assert!(matches!(stale, Err(Error::Conflict { code: "status_changed", .. })));
        let unknown =
            library.change_status(Media::Anime, 99, change(Status::Planned, Status::Watching)).await;
        assert!(matches!(unknown, Err(Error::NotFound { .. })));
        assert!(library.entry(Media::Anime, 99).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn skipping_a_date_leaves_started_titles_alone() {
        let (_dir, library) = library().await;
        library.change_status(Media::Anime, 2, change(Status::Planned, Status::Watching)).await.unwrap();
        let items: Vec<_> = (1..=3)
            .map(|id| SkipItem { id, released_on: Some("2026-10-03".into()), season_number: None })
            .collect();
        assert_eq!(library.skip_not_started(Media::Anime, &items).await.unwrap(), [1, 3]);
        assert_eq!(library.entry(Media::Anime, 2).await.unwrap().unwrap().status, Status::Watching);
        // One unknown title rolls back the whole request.
        let mixed = [SkipItem { id: 99, released_on: None, season_number: None }];
        assert!(library.skip_not_started(Media::Anime, &mixed).await.is_err());

        // Undoing it leaves alone what was started since.
        library.change_status(Media::Anime, 3, change(Status::Skipped, Status::Watching)).await.unwrap();
        library.bring_back(Media::Anime, &[1, 2, 3, 99]).await.unwrap();
        for (id, status) in [(1, Status::Planned), (2, Status::Watching), (3, Status::Watching)] {
            assert_eq!(library.entry(Media::Anime, id).await.unwrap().unwrap().status, status);
        }
    }

    #[tokio::test]
    async fn reviews_are_separate_from_status() {
        let (_dir, library) = library().await;
        let review = |rating, impression: &str| ReviewInput {
            liked: Some(true),
            rating,
            impression: impression.into(),
        };
        let entry =
            library.save_review(Media::Anime, 3, review(4.5, "  Stayed with me. ")).await.unwrap();
        assert_eq!(entry.status, Status::Planned);
        let saved = entry.review.unwrap();
        assert_eq!((saved.rating, saved.impression.as_str()), (4.5, "Stayed with me."));

        library.change_status(Media::Anime, 3, change(Status::Planned, Status::Finished)).await.unwrap();
        let edited = library.save_review(Media::Anime, 3, review(5.0, "")).await.unwrap();
        assert_eq!(edited.status, Status::Finished);
        assert_eq!(edited.review.unwrap().reviewed_at, saved.reviewed_at);

        library.delete_review(Media::Anime, 3).await.unwrap();
        let entry = library.entry(Media::Anime, 3).await.unwrap().unwrap();
        assert!(entry.review.is_none() && entry.finished_at.is_some());

        for invalid in [review(5.5, ""), review(4.2, ""), review(4.0, &"x".repeat(281))] {
            assert!(library.save_review(Media::Anime, 3, invalid).await.is_err());
        }
    }

    #[tokio::test]
    async fn tracking_a_title_adds_its_shelf() {
        let (_dir, library) = library().await;
        assert!(!library.settings.load().await.unwrap().shelves.anime.enabled);
        library.change_status(Media::Anime, 1, change(Status::Planned, Status::Skipped)).await.unwrap();
        assert!(library.settings.load().await.unwrap().shelves.anime.enabled);
    }
}
