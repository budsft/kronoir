//! Steam review totals, stored per Steam app.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite};

use crate::{db::Db, error::Result};

/// All-time totals, in the store's own words.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct SteamSummary {
    pub app_id: i64,
    pub total: i64,
    /// Positive share in percent; `None` without reviews.
    pub percent: Option<i64>,
    /// Steam's own rating step, from 0 (none) and 1 (worst) to 9 (best).
    pub score: i64,
    pub label: String,
}

/// Exact counts for one time range.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct SteamPeriod {
    pub positive: i64,
    pub negative: i64,
    pub total: i64,
    pub score: i64,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct SteamExact {
    pub overall: SteamPeriod,
    /// The last 30 days.
    pub recent: SteamPeriod,
}

pub async fn summaries(db: &Db, app_ids: &[i64]) -> Result<HashMap<i64, SteamSummary>> {
    let mut found = HashMap::new();
    for chunk in app_ids.chunks(500) {
        let mut query = QueryBuilder::<Sqlite>::new(
            "SELECT steam_app_id, total, percent, score, label FROM steam_reviews WHERE steam_app_id IN (",
        );
        let mut list = query.separated(", ");
        for id in chunk {
            list.push_bind(*id);
        }
        query.push(")");
        let rows: Vec<(i64, i64, Option<i64>, i64, String)> =
            query.build_query_as().fetch_all(&db.read).await?;
        found.extend(rows.into_iter().map(|(app_id, total, percent, score, label)| {
            (app_id, SteamSummary { app_id, total, percent, score, label })
        }));
    }
    Ok(found)
}

pub async fn exact(db: &Db, app_id: i64) -> Result<Option<SteamExact>> {
    let stored: Option<Option<String>> =
        sqlx::query_scalar("SELECT exact FROM steam_reviews WHERE steam_app_id = ?1")
            .bind(app_id)
            .fetch_optional(&db.read)
            .await?;
    Ok(stored.flatten().and_then(|stored| serde_json::from_str(&stored).ok()))
}
