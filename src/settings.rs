use serde_json::Value;

use crate::{
    clock::now_ms,
    db::Db,
    domain::{media::Media, settings::Settings},
    error::Result,
    events::{Event, Events},
};

/// The stored settings document.
#[derive(Clone)]
pub struct SettingsStore {
    db: Db,
    events: Events,
}

impl SettingsStore {
    pub fn new(db: Db, events: Events) -> Self {
        Self { db, events }
    }

    pub async fn load(&self) -> Result<Settings> {
        let stored: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE id = 1")
            .fetch_optional(&self.db.read)
            .await?;
        Ok(stored.as_deref().map(Settings::from_stored).unwrap_or_default())
    }

    /// Applies a merge patch. Reading and writing share one write transaction,
    /// so changes from two browsers both survive.
    pub async fn patch(&self, patch: &Value) -> Result<Settings> {
        let mut tx = self.db.write().await?;
        let stored: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE id = 1")
            .fetch_optional(&mut *tx)
            .await?;
        let current = stored.as_deref().map(Settings::from_stored).unwrap_or_default();
        let next = current.patched(patch)?;
        sqlx::query(
            "INSERT INTO settings(id, value, updated_at) VALUES (1, ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        )
        .bind(serde_json::to_string(&next)?)
        .bind(now_ms())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.events.send(Event::Settings);
        Ok(next)
    }

    /// Puts a shelf in the navigation the first time something is tracked on it.
    pub async fn enable_shelf(&self, media: Media) -> Result<()> {
        if self.load().await?.shelf(media).enabled {
            return Ok(());
        }
        let patch = serde_json::json!({ "shelves": { media.as_str(): { "enabled": true } } });
        self.patch(&patch).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[tokio::test]
    async fn concurrent_patches_to_different_settings_both_survive() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("test.db")).await.unwrap();
        let store = SettingsStore::new(db, Events::default());
        let theme = json!({ "theme": "paper" });
        let minimum = json!({ "timeline": { "steamMinimum": 250 } });
        let (theme, minimum) = tokio::join!(store.patch(&theme), store.patch(&minimum));
        theme.unwrap();
        minimum.unwrap();
        let settings = store.load().await.unwrap();
        assert_eq!(settings.theme.as_str(), "paper");
        assert_eq!(settings.timeline.steam_minimum, 250);
        assert!(store.patch(&json!({ "theme": "nope" })).await.is_err());
        assert_eq!(store.load().await.unwrap(), settings);
    }
}
