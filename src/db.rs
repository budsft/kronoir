use std::{path::Path, time::Duration};

use sqlx::{
    Sqlite, SqlitePool, Transaction,
    migrate::Migrator,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};

use crate::error::{Error, Result};

static MIGRATIONS: Migrator = sqlx::migrate!("./migrations");

/// SQLite in WAL mode. Reads share a pool; writes queue for one connection, so
/// two writers never compete for the lock.
#[derive(Clone)]
pub struct Db {
    pub read: SqlitePool,
    writer: SqlitePool,
}

impl Db {
    pub async fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| Error::internal("could not create the data directory", error))?;
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Full)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5));
        let writer = SqlitePoolOptions::new()
            .max_connections(1)
            .acquire_timeout(Duration::from_secs(20))
            .connect_with(options.clone())
            .await?;
        MIGRATIONS.run(&writer).await?;
        let read = SqlitePoolOptions::new()
            .min_connections(1)
            .max_connections(8)
            .acquire_timeout(Duration::from_secs(6))
            .connect_with(options)
            .await?;
        Ok(Self { read, writer })
    }

    /// Starts a write transaction. It rolls back unless committed.
    pub async fn write(&self) -> Result<Transaction<'static, Sqlite>> {
        Ok(self.writer.begin_with("BEGIN IMMEDIATE").await?)
    }

    /// For statements SQLite refuses inside a transaction, such as `VACUUM INTO`.
    pub fn writer(&self) -> &SqlitePool {
        &self.writer
    }

    /// Gives the space of removed rows back to the disk, which SQLite would keep
    /// for new ones. That writes the whole file again, so it has to be worth it.
    /// Returns the bytes that were freed.
    pub async fn shrink(&self) -> Result<i64> {
        let (size, free): (i64, i64) = sqlx::query_as(
            "SELECT page_count * page_size, freelist_count * page_size
               FROM pragma_page_count, pragma_freelist_count, pragma_page_size",
        )
        .fetch_one(&self.read)
        .await?;
        if free < 1_000_000 || free * 4 < size {
            return Ok(0);
        }
        sqlx::query("VACUUM").execute(&self.writer).await?;
        // The write-ahead log has all of it now, and would stay as large.
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&self.writer).await?;
        Ok(free)
    }

    /// Closes every connection, which empties the write-ahead log.
    pub async fn close(&self) {
        self.read.close().await;
        self.writer.close().await;
    }

    pub async fn ping(&self) -> Result<()> {
        sqlx::query("SELECT 1").execute(&self.read).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn titles_survive_the_change_of_their_table() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kronoir.db");
        let options =
            SqliteConnectOptions::new().filename(&path).create_if_missing(true).foreign_keys(true);
        let before = SqlitePoolOptions::new().max_connections(1).connect_with(options).await.unwrap();
        MIGRATIONS.run_to(5, &before).await.unwrap();
        sqlx::raw_sql(
            "INSERT INTO titles VALUES
                ('tv', 7, 'Later', NULL, NULL, NULL, NULL, 'tv', NULL, NULL, NULL, NULL, NULL, NULL, NULL,
                 NULL, '{}', NULL, NULL, NULL, NULL, 1),
                ('game', 7, 'A game', 'Original', 'image', 'source', 'format', 'steam', '2026-10-01',
                 '2026-10-02', 'airing', 'day', 'time', 'zone', 12, 440, '{\"a\":1}', '{\"b\":2}', 3, 'tint',
                 'tinted', 4);
             INSERT INTO library(media, external_id, status, added_at, updated_at)
                VALUES ('game', 7, 'finished', 1, 1);",
        )
        .execute(&before)
        .await
        .unwrap();
        let rows = "SELECT group_concat(concat_ws('|', media, external_id, title, original_title, image_url,
                source_url, format, category, released_on, ended_on, airing_status, broadcast_day, broadcast_time,
                broadcast_timezone, episodes, steam_app_id, meta, detail, detail_at, tint, tint_source,
                refreshed_at), ';' ORDER BY media) FROM titles";
        let old: String = sqlx::query_scalar(rows).fetch_one(&before).await.unwrap();
        before.close().await;

        let db = Db::open(&path).await.unwrap();
        let new: String = sqlx::query_scalar(rows).fetch_one(&db.read).await.unwrap();
        assert_eq!(new, old);
        assert!(new.starts_with("game|7|A game|Original|") && new.ends_with("|1"), "{new}");
        let finished: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM titles JOIN library USING (media, external_id)")
                .fetch_one(&db.read)
                .await
                .unwrap();
        assert_eq!(finished, 1);
        // The same title is still not stored twice.
        let mut tx = db.write().await.unwrap();
        let twice = sqlx::query(
            "INSERT INTO titles(media, external_id, title, category, refreshed_at)
                VALUES ('game', 7, 'Again', 'steam', 1)",
        )
        .execute(&mut *tx)
        .await;
        assert!(twice.unwrap_err().to_string().contains("UNIQUE"));
    }

    #[tokio::test]
    async fn a_file_that_is_mostly_empty_shrinks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kronoir.db");
        let db = Db::open(&path).await.unwrap();
        assert_eq!(db.shrink().await.unwrap(), 0);

        for query in [
            "WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 1000)
             INSERT INTO provider_cache SELECT n, printf('%.*c', 3000, 'x'), 1, n FROM numbers",
            "DELETE FROM provider_cache WHERE expires_at > 10",
        ] {
            let mut tx = db.write().await.unwrap();
            sqlx::query(query).execute(&mut *tx).await.unwrap();
            tx.commit().await.unwrap();
        }
        assert!(db.shrink().await.unwrap() > 3_000_000);
        let on_disk = |ending: &str| {
            std::fs::metadata(format!("{}{ending}", path.display())).map_or(0, |file| file.len())
        };
        assert!(on_disk("") < 1_000_000, "{}", on_disk(""));
        assert_eq!(on_disk("-wal"), 0);
        let left: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM provider_cache").fetch_one(&db.read).await.unwrap();
        assert_eq!(left, 10);
        assert_eq!(db.shrink().await.unwrap(), 0);
    }
}
