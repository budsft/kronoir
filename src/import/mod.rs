//! Takes over what the programs before this one kept: the Kronoir written in
//! TypeScript, and Krollect. Their databases are only read. Nothing that is
//! here already is changed, so an import can be repeated.

mod krollect;
mod kronoir;
mod settings;

use std::path::Path;

use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

pub use krollect::{Activity, Fingerprints, krollect};
pub use kronoir::{Shelf, kronoir};

use crate::error::{Error, Result};

fn refused(path: &Path, reason: &str) -> Error {
    Error::bad_request("unreadable_database", format!("{} {reason}", path.display()))
}

/// Whether nothing is left in the write-ahead log beside a database. Then it
/// can also be read from a folder that is not writable.
fn is_closed(path: &Path) -> bool {
    let mut log = path.as_os_str().to_owned();
    log.push("-wal");
    std::fs::metadata(log).map_or(true, |file| file.len() == 0)
}

/// Opens another program's database for reading, if it is what it should be.
async fn open(path: &Path, program: &str, tables: &[&str]) -> Result<SqliteConnection> {
    if !path.is_file() {
        return Err(refused(path, "does not exist"));
    }
    let options = SqliteConnectOptions::new().filename(path).read_only(true).immutable(is_closed(path));
    let mut database = SqliteConnection::connect_with(&options)
        .await
        .map_err(|_| refused(path, "could not be opened as a database"))?;
    for table in tables {
        let found: Option<i64> =
            sqlx::query_scalar("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?1")
                .bind(table)
                .fetch_optional(&mut database)
                .await
                .map_err(|_| refused(path, "could not be read as a database"))?;
        if found.is_none() {
            return Err(refused(path, &format!("is not a database of {program}")));
        }
    }
    Ok(database)
}

/// A missing table or column means that the program was not started again
/// after its last update.
fn outdated(program: &'static str) -> impl Fn(sqlx::Error) -> Error {
    move |error| match &error {
        sqlx::Error::Database(database) if database.message().contains("no such ") => {
            Error::bad_request(
                "outdated_database",
                format!(
                    "this database is from an older version; start the last version of {program} once, then copy it again"
                ),
            )
        }
        _ => error.into(),
    }
}
