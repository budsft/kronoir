use std::collections::HashMap;

use serde::Serialize;
use sqlx::{QueryBuilder, Sqlite};

use crate::{db::Db, error::Result};

#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct ActivitySummary {
    pub app_id: i64,
    pub playtime_seconds: i64,
    pub last_played_at: Option<i64>,
    pub achievements: i64,
    pub unlocked: i64,
}

/// Totals for the given Steam apps. Apps without any activity are absent.
pub async fn summaries(db: &Db, app_ids: &[i64]) -> Result<HashMap<i64, ActivitySummary>> {
    let mut found = HashMap::new();
    for chunk in app_ids.chunks(500) {
        let mut query = QueryBuilder::<Sqlite>::new(
            "SELECT CAST(g.source_game_id AS INTEGER) AS app_id,
                    COALESCE((SELECT SUM(duration_seconds) FROM play_sessions s WHERE s.game_id = g.id), 0) AS playtime_seconds,
                    (SELECT MAX(ended_at) FROM play_sessions s WHERE s.game_id = g.id) AS last_played_at,
                    (SELECT COUNT(DISTINCT d.api_name) FROM achievement_definitions d
                       JOIN catalogs c ON c.id = d.catalog_id WHERE c.game_id = g.id) AS achievements,
                    (SELECT COUNT(*) FROM unlocks u WHERE u.game_id = g.id) AS unlocked
               FROM activity_games g WHERE g.source = 'steam' AND g.source_game_id IN (",
        );
        let mut list = query.separated(", ");
        for id in chunk {
            list.push_bind(id.to_string());
        }
        query.push(")");
        let rows: Vec<ActivitySummary> = query.build_query_as().fetch_all(&db.read).await?;
        found.extend(rows.into_iter().map(|summary| (summary.app_id, summary)));
    }
    Ok(found)
}

/// Finds the activity of each game, trying its possible Steam apps in order.
pub async fn attach(db: &Db, candidates: &[(i64, Vec<i64>)]) -> Result<HashMap<i64, ActivitySummary>> {
    let mut app_ids: Vec<i64> = candidates.iter().flat_map(|(_, ids)| ids.iter().copied()).collect();
    app_ids.sort_unstable();
    app_ids.dedup();
    let summaries = summaries(db, &app_ids).await?;
    Ok(candidates
        .iter()
        .filter_map(|(id, apps)| {
            let summary = apps.iter().find_map(|app| summaries.get(app))?;
            Some((*id, summary.clone()))
        })
        .collect())
}
