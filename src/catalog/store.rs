//! Writing the timeline catalogue.

use jiff::civil::Date;
use sqlx::SqliteConnection;

use super::{Catalog, Part};
use crate::{
    clock::{DAY, HOUR, now_ms},
    domain::media::Period,
    error::Result,
    titles::{self, Title},
};

/// Pages of an interrupted sync that are younger than this are not read again.
const RESUMABLE: i64 = 6 * HOUR;

#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct Window {
    pub id: i64,
    pub synced_at: Option<i64>,
    pub expires_at: Option<i64>,
}

/// A title on its date in one window.
#[derive(Debug, Clone)]
pub(crate) struct Entry {
    pub title: Title,
    /// For shows this is the premiere of a season, not of the show.
    pub released_on: String,
    pub season_number: Option<i64>,
    pub position: i64,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub(crate) struct Page {
    pub page: i64,
    pub etag: Option<String>,
    pub has_next: bool,
    #[sqlx(json)]
    pub external_ids: Vec<i64>,
    pub fetched_at: i64,
}

impl Page {
    /// Whether this page was read by a sync that did not finish.
    pub fn is_resumable(&self, window: &Window, now: i64) -> bool {
        self.fetched_at > window.synced_at.unwrap_or(0) && self.fetched_at > now - RESUMABLE
    }
}

/// How long a window stays current. Dates move until a period is over, and
/// for a little while after that.
pub(crate) fn lifetime(period: Period, today: Date) -> i64 {
    let (start, end) = period.bounds();
    if today < start {
        12 * HOUR
    } else if today < end {
        6 * HOUR
    } else if today < end.saturating_add(jiff::Span::new().days(14)) {
        DAY
    } else {
        90 * DAY
    }
}

impl Catalog {
    /// The stored window of a part, created when it is opened for the first time.
    pub(crate) async fn open_window(&self, part: &Part) -> Result<Window> {
        let mut tx = self.db.write().await?;
        let window = sqlx::query_as(
            "INSERT INTO windows(media, year, period, category, filter) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(media, year, period, category, filter) DO UPDATE SET media = excluded.media
             RETURNING id, synced_at, expires_at",
        )
        .bind(part.period.media)
        .bind(part.period.year)
        .bind(part.period.number)
        .bind(part.category)
        .bind(&part.filter)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(window)
    }

    pub(crate) async fn find_window(&self, part: &Part) -> Result<Option<Window>> {
        Ok(sqlx::query_as(
            "SELECT id, synced_at, expires_at FROM windows
              WHERE media = ?1 AND year = ?2 AND period = ?3 AND category = ?4 AND filter = ?5",
        )
        .bind(part.period.media)
        .bind(part.period.year)
        .bind(part.period.number)
        .bind(part.category)
        .bind(&part.filter)
        .fetch_optional(&self.db.read)
        .await?)
    }

    pub(crate) async fn pages(&self, window_id: i64) -> Result<Vec<Page>> {
        Ok(sqlx::query_as(
            "SELECT page, etag, has_next, external_ids, fetched_at FROM window_pages
              WHERE window_id = ?1 ORDER BY page",
        )
        .bind(window_id)
        .fetch_all(&self.db.read)
        .await?)
    }

    /// Adds titles to a window right away, before its sync has finished.
    pub(crate) async fn add_entries(&self, window_id: i64, entries: &[Entry]) -> Result<()> {
        let mut tx = self.db.write().await?;
        insert(&mut tx, window_id, entries).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Stores one page together with its titles, so an interrupted sync can
    /// continue after it.
    pub(crate) async fn add_page(&self, window_id: i64, page: &Page, entries: &[Entry]) -> Result<()> {
        let mut tx = self.db.write().await?;
        insert(&mut tx, window_id, entries).await?;
        sqlx::query(
            "INSERT INTO window_pages(window_id, page, etag, has_next, external_ids, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(window_id, page) DO UPDATE SET etag = excluded.etag, has_next = excluded.has_next,
                 external_ids = excluded.external_ids, fetched_at = excluded.fetched_at",
        )
        .bind(window_id)
        .bind(page.page)
        .bind(&page.etag)
        .bind(page.has_next)
        .bind(serde_json::to_string(&page.external_ids)?)
        .bind(page.fetched_at)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Drops what the provider no longer lists and marks the window as read.
    pub(crate) async fn finish(
        &self,
        window_id: i64,
        kept: &[i64],
        pages: i64,
        lifetime: i64,
    ) -> Result<()> {
        let now = now_ms();
        let mut tx = self.db.write().await?;
        sqlx::query(
            "DELETE FROM window_titles WHERE window_id = ?1
                AND external_id NOT IN (SELECT value FROM json_each(?2))",
        )
        .bind(window_id)
        .bind(serde_json::to_string(kept)?)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM window_pages WHERE window_id = ?1 AND page > ?2")
            .bind(window_id)
            .bind(pages)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE windows SET synced_at = ?2, expires_at = ?3, error = NULL, error_at = NULL WHERE id = ?1",
        )
        .bind(window_id)
        .bind(now)
        .bind(now + lifetime)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Remembers why a sync failed. What was known before stays.
    pub(crate) async fn fail(&self, window_id: i64, message: &str) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query("UPDATE windows SET error = ?2, error_at = ?3 WHERE id = ?1")
            .bind(window_id)
            .bind(message)
            .bind(now_ms())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

async fn insert(connection: &mut SqliteConnection, window_id: i64, entries: &[Entry]) -> Result<()> {
    let now = now_ms();
    for entry in entries {
        titles::upsert(connection, std::slice::from_ref(&entry.title), now).await?;
        sqlx::query(
            "INSERT INTO window_titles(window_id, external_id, released_on, season_number, position)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(window_id, external_id) DO UPDATE SET released_on = excluded.released_on,
                 season_number = excluded.season_number, position = excluded.position",
        )
        .bind(window_id)
        .bind(entry.title.external_id)
        .bind(&entry.released_on)
        .bind(entry.season_number)
        .bind(entry.position)
        .execute(&mut *connection)
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;
    use crate::domain::media::Media;

    #[test]
    fn windows_go_stale_faster_while_dates_still_move() {
        let october = Period::new(Media::Movie, 2026, 10).unwrap();
        assert_eq!(lifetime(october, date(2026, 9, 30)), 12 * HOUR);
        assert_eq!(lifetime(october, date(2026, 10, 1)), 6 * HOUR);
        assert_eq!(lifetime(october, date(2026, 11, 3)), DAY);
        assert_eq!(lifetime(october, date(2026, 12, 24)), 90 * DAY);
    }
}
