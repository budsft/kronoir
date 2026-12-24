//! Copies of the database, and the way back to one.

use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
    time::Duration,
};

use jiff::tz::TimeZone;
use sqlx::{
    Connection, SqliteConnection,
    sqlite::{SqliteConnectOptions, SqliteLockingMode},
};

use crate::{
    clock::{now_ms, today},
    config::Config,
    db::Db,
    error::{Error, Result},
};

/// Backups kept, one a day.
const KEPT: usize = 7;

fn failed(error: std::io::Error) -> Error {
    Error::internal("a backup file could not be written", error)
}

/// The backups in a folder, oldest first. Their names sort by date.
fn list(folder: &Path) -> Vec<PathBuf> {
    let mut backups: Vec<PathBuf> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            name.starts_with("kronoir-") && name.ends_with(".db")
        })
        .collect();
    backups.sort();
    backups
}

/// Writes today's backup and removes old ones. The copy is made under another
/// name, so a file with the final name is always whole.
pub async fn create(db: &Db, folder: &Path) -> Result<PathBuf> {
    std::fs::create_dir_all(folder).map_err(failed)?;
    let target = folder.join(format!("kronoir-{}.db", today(&TimeZone::system())));
    let partial = target.with_extension("db.partial");
    match std::fs::remove_file(&partial) {
        Err(error) if error.kind() != ErrorKind::NotFound => return Err(failed(error)),
        _ => {}
    }
    let path = partial.to_str().ok_or_else(|| Error::internal("the backup path is not text", folder))?;
    sqlx::query("VACUUM INTO ?1").bind(path).execute(&db.read).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // It holds the same private data as the database itself.
        std::fs::set_permissions(&partial, std::fs::Permissions::from_mode(0o600)).map_err(failed)?;
    }
    std::fs::rename(&partial, &target).map_err(failed)?;
    for old in list(folder).iter().rev().skip(KEPT) {
        std::fs::remove_file(old).map_err(failed)?;
    }
    Ok(target)
}

/// Refuses a file that is damaged or something else.
async fn check(backup: &Path) -> Result<()> {
    let refused =
        || Error::bad_request("damaged_backup", format!("{} is not a whole backup", backup.display()));
    let options = SqliteConnectOptions::new().filename(backup).read_only(true).immutable(true);
    let mut database = SqliteConnection::connect_with(&options).await.map_err(|_| refused())?;
    let state: String = sqlx::query_scalar("PRAGMA integrity_check(1)")
        .fetch_one(&mut database)
        .await
        .map_err(|_| refused())?;
    let library: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'library'")
            .fetch_optional(&mut database)
            .await?;
    if state == "ok" && library.is_some() { Ok(()) } else { Err(refused()) }
}

/// A running server would go on writing to the file that is replaced. Closing
/// this connection also empties the write-ahead log into the database.
async fn ensure_unused(database: &Path) -> Result<()> {
    let options = SqliteConnectOptions::new()
        .filename(database)
        .locking_mode(SqliteLockingMode::Exclusive)
        .busy_timeout(Duration::from_secs(1));
    let used = async {
        let mut connection = SqliteConnection::connect_with(&options).await?;
        sqlx::query("SELECT COUNT(*) FROM sqlite_schema").execute(&mut connection).await?;
        connection.close().await
    }
    .await;
    match used.map_err(Error::from) {
        Err(Error::Busy) => {
            Err(Error::conflict("in_use", "Kronoir is still running; stop it first, then try again"))
        }
        // A damaged database is a good reason to be here.
        _ => Ok(()),
    }
}

/// Puts a backup in the place of the database. Returns where the database
/// that was there is kept.
pub async fn restore(config: &Config, backup: &Path) -> Result<Option<PathBuf>> {
    let folder = config.backup_dir();
    let source = if backup.is_file() { backup.to_owned() } else { folder.join(backup) };
    if !source.is_file() {
        let names: Vec<_> = list(&folder)
            .iter()
            .filter_map(|path| Some(path.file_name()?.to_string_lossy().into_owned()))
            .collect();
        let known = if names.is_empty() { "there are none yet".into() } else { names.join(", ") };
        return Err(Error::not_found(
            "unknown_backup",
            format!("there is no backup {}; available: {known}", backup.display()),
        ));
    }
    check(&source).await?;

    let database = config.database_path();
    let beside = |ending: &str| {
        let mut path = database.clone().into_os_string();
        path.push(ending);
        PathBuf::from(path)
    };
    let fresh = beside(".restored");
    std::fs::copy(&source, &fresh).map_err(failed)?;
    let mut replaced = None;
    if database.exists() {
        ensure_unused(&database).await?;
        std::fs::create_dir_all(&folder).map_err(failed)?;
        let aside = folder.join(format!("replaced-{}.db", now_ms()));
        std::fs::rename(&database, &aside).map_err(failed)?;
        replaced = Some(aside);
    }
    // They belong to the database that was replaced.
    for ending in ["-wal", "-shm"] {
        match std::fs::remove_file(beside(ending)) {
            Err(error) if error.kind() != ErrorKind::NotFound => return Err(failed(error)),
            _ => {}
        }
    }
    std::fs::rename(&fresh, &database).map_err(failed)?;
    Ok(replaced)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn note(db: &Db, value: &str) {
        let mut tx = db.write().await.unwrap();
        sqlx::query("INSERT INTO provider_cache VALUES (?1, '', 1, 1)")
            .bind(value)
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();
    }

    async fn notes(path: &Path) -> Vec<String> {
        let db = Db::open(path).await.unwrap();
        sqlx::query_scalar("SELECT key FROM provider_cache ORDER BY key")
            .fetch_all(&db.read)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_backup_takes_the_place_of_the_database() {
        let dir = tempfile::tempdir().unwrap();
        let config = Config { data_dir: dir.path().to_owned(), ..Config::default() };
        let db = Db::open(&config.database_path()).await.unwrap();
        note(&db, "before").await;
        let backup = create(&db, &config.backup_dir()).await.unwrap();
        note(&db, "after").await;
        let name = Path::new(backup.file_name().unwrap());

        // The database is still open here, as in a running server.
        let refused = restore(&config, name).await.unwrap_err();
        assert!(refused.to_string().contains("still running"), "{refused}");
        db.close().await;

        let aside = restore(&config, name).await.unwrap().unwrap();
        assert_eq!(notes(&config.database_path()).await, ["before"]);
        assert_eq!(notes(&aside).await, ["after", "before"]);

        let unknown = restore(&config, Path::new("kronoir-1999-01-01.db")).await.unwrap_err();
        assert!(unknown.to_string().contains(&name.display().to_string()), "{unknown}");
        let damaged = dir.path().join("damaged.db");
        std::fs::write(&damaged, "nothing like a database, but long enough").unwrap();
        assert!(
            restore(&config, &damaged).await.unwrap_err().to_string().contains("not a whole backup")
        );
    }
}
