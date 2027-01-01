//! Reads play sessions and achievements.

use std::{cmp::Ordering, collections::BTreeMap};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::upload::GameRef;
use crate::{
    db::Db,
    error::{Error, Result},
};

/// Better sources of achievement texts come first.
const PROVIDER_ORDER: &str = "CASE c.provider WHEN 'official_steam' THEN 0 WHEN 'steam_hunters' THEN 1
    WHEN 'steam_community' THEN 2 WHEN 'local' THEN 3 WHEN 'krotrek' THEN 4 ELSE 5 END,
    c.complete DESC, c.fetched_at DESC, c.id DESC";

const SUMMARY: &str = "g.source, g.source_game_id,
    COALESCE((SELECT SUM(duration_seconds) FROM play_sessions s WHERE s.game_id = g.id), 0) AS total_playtime_seconds,
    (SELECT MAX(ended_at) FROM play_sessions s WHERE s.game_id = g.id) AS last_played_at,
    (SELECT COUNT(DISTINCT d.api_name) FROM achievement_definitions d
       JOIN catalogs c ON c.id = d.catalog_id WHERE c.game_id = g.id) AS achievement_count,
    (SELECT COUNT(*) FROM unlocks u WHERE u.game_id = g.id) AS unlocked_achievement_count";

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct GameSummary {
    pub source: String,
    pub source_game_id: String,
    pub total_playtime_seconds: i64,
    pub last_played_at: Option<i64>,
    pub achievement_count: i64,
    pub unlocked_achievement_count: i64,
}

/// An app on Steam that was played.
#[derive(Debug, sqlx::FromRow)]
pub struct Played {
    pub app_id: i64,
    /// When its first known session began.
    pub first_at: i64,
}

/// What was played since an instant.
pub async fn played_since(db: &Db, since: i64) -> Result<Vec<Played>> {
    Ok(sqlx::query_as(
        "SELECT CAST(g.source_game_id AS INTEGER) AS app_id,
                MIN(s.ended_at - s.duration_seconds * 1000) AS first_at
           FROM activity_games g JOIN play_sessions s ON s.game_id = g.id
          WHERE g.source = 'steam'
          GROUP BY g.id HAVING MAX(s.ended_at) >= ?1
          ORDER BY MAX(s.ended_at)",
    )
    .bind(since)
    .fetch_all(&db.read)
    .await?)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameList {
    pub games: Vec<GameSummary>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub duration_seconds: i64,
    pub ended_at: i64,
    pub received_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionList {
    pub sessions: Vec<Session>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    pub api_name: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub hidden: bool,
    /// Share of players who have it, in percent.
    pub rarity: Option<f64>,
    pub unlocked: bool,
    pub unlocked_at: Option<i64>,
    pub locked_asset_hash: Option<String>,
    pub locked_asset_mime_type: Option<String>,
    pub locked_asset_source_url: Option<String>,
    pub unlocked_asset_hash: Option<String>,
    pub unlocked_asset_mime_type: Option<String>,
    pub unlocked_asset_source_url: Option<String>,
    pub unlocked_asset_identifier: Option<String>,
    #[sqlx(default)]
    pub image_available: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AchievementList {
    pub achievements: Vec<Achievement>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct GameProgress {
    pub game: GameSummary,
    pub sessions: Vec<Session>,
    pub achievements: Vec<Achievement>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lock {
    Unlocked,
    Locked,
}

/// Which achievements are in a list, and what comes first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Order {
    /// Unlocked ones, the latest first.
    Latest,
    /// Locked ones, those that the fewest players have first.
    Rarest,
    /// Locked ones, those that the most players have first, because they are
    /// probably the next ones. Nothing may be said about hidden ones, so they
    /// come last.
    Easiest,
}

fn unknown_game() -> Error {
    Error::not_found("game_not_found", "game was not found")
}

fn invalid_cursor() -> Error {
    Error::bad_request("invalid_cursor", "cursor is invalid")
}

pub async fn games(db: &Db, limit: i64, cursor: Option<&str>) -> Result<GameList> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: i64,
        #[sqlx(flatten)]
        summary: GameSummary,
    }
    let after: i64 = cursor.map_or(Ok(0), str::parse).map_err(|_| invalid_cursor())?;
    let query =
        format!("SELECT g.id, {SUMMARY} FROM activity_games g WHERE g.id > ?1 ORDER BY g.id LIMIT ?2");
    let rows: Vec<Row> =
        sqlx::query_as(sqlx::AssertSqlSafe(query)).bind(after).bind(limit).fetch_all(&db.read).await?;
    let full = rows.len() as i64 == limit;
    Ok(GameList {
        next_cursor: rows.last().filter(|_| full).map(|row| row.id.to_string()),
        games: rows.into_iter().map(|row| row.summary).collect(),
    })
}

pub async fn summary(db: &Db, game: &GameRef) -> Result<GameSummary> {
    summaries(db, std::slice::from_ref(game)).await?.pop().ok_or_else(unknown_game)
}

/// Known games in the order they were asked for.
pub async fn summaries(db: &Db, games: &[GameRef]) -> Result<Vec<GameSummary>> {
    let query = format!(
        "SELECT {SUMMARY} FROM json_each(?1) r
           JOIN activity_games g ON g.source = r.value ->> '$.source'
                                AND g.source_game_id = r.value ->> '$.sourceGameId'
          ORDER BY r.key"
    );
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(serde_json::to_string(games)?)
        .fetch_all(&db.read)
        .await?)
}

async fn game_id(db: &Db, game: &GameRef) -> Result<i64> {
    sqlx::query_scalar("SELECT id FROM activity_games WHERE source = ?1 AND source_game_id = ?2")
        .bind(&game.source)
        .bind(&game.source_game_id)
        .fetch_optional(&db.read)
        .await?
        .ok_or_else(unknown_game)
}

/// Play sessions, latest first. The cursor is the last one returned.
pub async fn sessions(db: &Db, game: &GameRef, limit: i64, cursor: Option<&str>) -> Result<SessionList> {
    let game = game_id(db, game).await?;
    let (ended_at, id) = match cursor {
        None => (i64::MAX, String::new()),
        Some(cursor) => {
            let (ended_at, id) = cursor.split_once(':').ok_or_else(invalid_cursor)?;
            Uuid::parse_str(id).map_err(|_| invalid_cursor())?;
            (ended_at.parse().map_err(|_| invalid_cursor())?, id.to_owned())
        }
    };
    let sessions: Vec<Session> = sqlx::query_as(
        "SELECT id, duration_seconds, ended_at, received_at FROM play_sessions
          WHERE game_id = ?1 AND (ended_at < ?2 OR (ended_at = ?2 AND id < ?3))
          ORDER BY ended_at DESC, id DESC LIMIT ?4",
    )
    .bind(game)
    .bind(ended_at)
    .bind(id)
    .bind(limit)
    .fetch_all(&db.read)
    .await?;
    let full = sessions.len() as i64 == limit;
    Ok(SessionList {
        next_cursor: sessions
            .last()
            .filter(|_| full)
            .map(|session| format!("{}:{}", session.ended_at, session.id)),
        sessions,
    })
}

/// The start and end of every session, oldest first.
pub async fn session_spans(db: &Db, game: &GameRef) -> Result<Vec<(i64, i64)>> {
    Ok(sqlx::query_as(
        "SELECT ended_at - duration_seconds * 1000, ended_at FROM play_sessions
          WHERE game_id = ?1 ORDER BY ended_at",
    )
    .bind(game_id(db, game).await?)
    .fetch_all(&db.read)
    .await?)
}

/// The catalogue language to show: English when there is one.
pub async fn language(db: &Db, game: &GameRef) -> Result<String> {
    let language: Option<String> = sqlx::query_scalar(
        "SELECT language FROM catalogs WHERE game_id = ?1
          ORDER BY language = 'english' DESC, complete DESC, fetched_at DESC LIMIT 1",
    )
    .bind(game_id(db, game).await?)
    .fetch_optional(&db.read)
    .await?;
    Ok(language.unwrap_or_else(|| "english".into()))
}

/// Combines what every provider knows about an achievement; better providers
/// win and the others fill the gaps.
fn merge(known: &mut Achievement, other: Achievement) {
    let fill = |known: &mut Option<String>, other: Option<String>| {
        if known.is_none() {
            *known = other;
        }
    };
    known.image_available |= other.image_available;
    known.rarity = known.rarity.or(other.rarity);
    fill(&mut known.title, other.title);
    fill(&mut known.description, other.description);
    fill(&mut known.locked_asset_hash, other.locked_asset_hash);
    fill(&mut known.locked_asset_mime_type, other.locked_asset_mime_type);
    fill(&mut known.locked_asset_source_url, other.locked_asset_source_url);
    fill(&mut known.unlocked_asset_hash, other.unlocked_asset_hash);
    fill(&mut known.unlocked_asset_mime_type, other.unlocked_asset_mime_type);
    fill(&mut known.unlocked_asset_source_url, other.unlocked_asset_source_url);
    fill(&mut known.unlocked_asset_identifier, other.unlocked_asset_identifier);
}

/// Every achievement of a game by key, including unlocked ones that no
/// catalogue describes.
async fn achievements(db: &Db, game_id: i64, language: &str) -> Result<Vec<Achievement>> {
    let query = format!(
        "SELECT d.api_name, d.title, d.description, d.hidden, d.rarity, 0 AS unlocked, NULL AS unlocked_at,
                d.locked_asset_hash, d.locked_asset_mime_type, d.locked_asset_source_url,
                d.unlocked_asset_hash, d.unlocked_asset_mime_type, d.unlocked_asset_source_url,
                d.unlocked_asset_identifier,
                COALESCE(d.unlocked_asset_hash, d.unlocked_asset_source_url, d.unlocked_asset_identifier)
                    IS NOT NULL AS image_available
           FROM catalogs c JOIN achievement_definitions d ON d.catalog_id = c.id
          WHERE c.game_id = ?1 AND c.language = ?2 ORDER BY {PROVIDER_ORDER}"
    );
    let described: Vec<Achievement> = sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(game_id)
        .bind(language)
        .fetch_all(&db.read)
        .await?;
    let mut merged: BTreeMap<String, Achievement> = BTreeMap::new();
    for achievement in described {
        match merged.get_mut(&achievement.api_name) {
            Some(known) => merge(known, achievement),
            None => {
                merged.insert(achievement.api_name.clone(), achievement);
            }
        }
    }
    let unlocks: Vec<(String, Option<i64>)> =
        sqlx::query_as("SELECT achievement_key, unlocked_at FROM unlocks WHERE game_id = ?1")
            .bind(game_id)
            .fetch_all(&db.read)
            .await?;
    for (key, unlocked_at) in unlocks {
        let achievement = merged
            .entry(key)
            .or_insert_with_key(|key| Achievement { api_name: key.clone(), ..Achievement::default() });
        achievement.unlocked = true;
        achievement.unlocked_at = unlocked_at;
    }
    Ok(merged.into_values().collect())
}

pub async fn progress(db: &Db, game: &GameRef, language: &str) -> Result<GameProgress> {
    Ok(GameProgress {
        game: summary(db, game).await?,
        sessions: sessions(db, game, 100, None).await?.sessions,
        achievements: achievements(db, game_id(db, game).await?, language).await?,
    })
}

/// What a look at a game says about its achievements.
pub struct Overview {
    /// How many players have each of the unlocked ones, in percent.
    pub rarities: Vec<Option<f64>>,
    /// Locked ones that the most players have, and so probably the next ones.
    pub next: Vec<Achievement>,
}

pub async fn overview(db: &Db, game: &GameRef, language: &str, next: usize) -> Result<Overview> {
    let found = achievements(db, game_id(db, game).await?, language).await?;
    let rarities = found.iter().filter(|one| one.unlocked).map(|one| one.rarity).collect();
    Ok(Overview { rarities, next: easiest_locked(found, next) })
}

fn easiest_locked(mut achievements: Vec<Achievement>, limit: usize) -> Vec<Achievement> {
    achievements.retain(|one| !one.unlocked);
    achievements.sort_by(|left, right| Position::of(left).compare(&Position::of(right), Order::Easiest));
    achievements.truncate(limit);
    achievements
}

pub async fn achievement_page(
    db: &Db,
    game: &GameRef,
    language: &str,
    order: Order,
    limit: usize,
    cursor: Option<&str>,
) -> Result<AchievementList> {
    let mut found = achievements(db, game_id(db, game).await?, language).await?;
    found.retain(|achievement| achievement.unlocked == (order == Order::Latest));
    found.sort_by(|left, right| Position::of(left).compare(&Position::of(right), order));
    let start = match cursor {
        None => 0,
        // Cursors of older clients count achievements.
        Some(cursor) if cursor.starts_with("a1-") => usize::from_str_radix(&cursor[3..], 16)
            .ok()
            .filter(|offset| *offset <= found.len())
            .ok_or_else(invalid_cursor)?,
        Some(cursor) => {
            let last = Position::decode(cursor, order).ok_or_else(invalid_cursor)?;
            found.partition_point(|achievement| Position::of(achievement).compare(&last, order).is_le())
        }
    };
    let end = found.len().min(start.saturating_add(limit));
    Ok(AchievementList {
        next_cursor: (end < found.len()).then(|| Position::of(&found[end - 1]).encode(order)),
        achievements: found.drain(start..end).collect(),
    })
}

/// Where an achievement stands in its list. A cursor holds the last position
/// that was returned, so pages stay right when achievements are added.
#[derive(Debug, PartialEq)]
struct Position {
    unlocked_at: i64,
    hidden: bool,
    rarity: Option<f64>,
    api_name: String,
}

impl Position {
    fn of(achievement: &Achievement) -> Self {
        Self {
            unlocked_at: achievement.unlocked_at.unwrap_or(-1),
            hidden: achievement.hidden,
            rarity: achievement.rarity,
            api_name: achievement.api_name.clone(),
        }
    }

    fn compare(&self, other: &Self, order: Order) -> Ordering {
        // Those that nobody knows the rarity of come after the others.
        let known = other.rarity.is_some().cmp(&self.rarity.is_some());
        let share = |one: &Self| one.rarity.unwrap_or_default();
        let ordering = match order {
            Order::Latest => other.unlocked_at.cmp(&self.unlocked_at),
            Order::Rarest => known.then_with(|| share(self).total_cmp(&share(other))),
            Order::Easiest => {
                let shown = self.hidden.cmp(&other.hidden);
                shown.then(known).then_with(|| share(other).total_cmp(&share(self)))
            }
        };
        ordering.then_with(|| self.api_name.cmp(&other.api_name))
    }

    fn encode(&self, order: Order) -> String {
        let name = hex::encode(&self.api_name);
        let rarity = self.rarity.map_or_else(|| "n".into(), |rarity| format!("{:x}", rarity.to_bits()));
        match order {
            Order::Latest => format!("a2.u.{}.{name}", self.unlocked_at),
            Order::Rarest => format!("a2.l.{rarity}.{name}"),
            Order::Easiest if self.hidden => format!("a2.h.{rarity}.{name}"),
            Order::Easiest => format!("a2.e.{rarity}.{name}"),
        }
    }

    fn decode(cursor: &str, order: Order) -> Option<Self> {
        let parts: Vec<&str> = cursor.splitn(4, '.').collect();
        let (kind, key, name) = match parts[..] {
            ["a2", kind, key, name] => (kind, key, name),
            _ => return None,
        };
        let api_name = String::from_utf8(hex::decode(name).ok()?).ok()?;
        match (order, kind) {
            (Order::Latest, "u") => {
                Some(Self { unlocked_at: key.parse().ok()?, hidden: false, rarity: None, api_name })
            }
            (Order::Rarest, "l") | (Order::Easiest, "e" | "h") => {
                let rarity = match key {
                    "n" => None,
                    bits => Some(f64::from_bits(u64::from_str_radix(bits, 16).ok()?)),
                };
                let hidden = kind == "h";
                rarity.is_none_or(f64::is_finite).then_some(Self {
                    unlocked_at: -1,
                    hidden,
                    rarity,
                    api_name,
                })
            }
            _ => None,
        }
    }
}

/// Where to get the picture of an achievement.
#[derive(Debug, Default, sqlx::FromRow)]
pub struct ImageSource {
    /// An uploaded picture, used when Steam has none.
    pub asset_hash: Option<String>,
    pub uploaded_url: Option<String>,
    pub uploaded_identifier: Option<String>,
    pub uploaded_at: Option<i64>,
    /// What this server found out itself.
    pub found_identifier: Option<String>,
    pub found_at: Option<i64>,
}

pub async fn image_source(db: &Db, game: &GameRef, language: &str, key: &str) -> Result<ImageSource> {
    let query = format!(
        "SELECT d.unlocked_asset_hash AS asset_hash, d.unlocked_asset_source_url AS uploaded_url,
                d.unlocked_asset_identifier AS uploaded_identifier, d.image_source_refreshed_at AS uploaded_at,
                s.identifier AS found_identifier, s.refreshed_at AS found_at
           FROM activity_games g JOIN catalogs c ON c.game_id = g.id
           JOIN achievement_definitions d ON d.catalog_id = c.id
           LEFT JOIN achievement_image_sources s
             ON s.game_id = g.id AND s.language = c.language AND s.api_name = d.api_name
          WHERE g.source = ?1 AND g.source_game_id = ?2 AND c.language = ?3 AND d.api_name = ?4
          ORDER BY {PROVIDER_ORDER} LIMIT 1"
    );
    sqlx::query_as(sqlx::AssertSqlSafe(query))
        .bind(&game.source)
        .bind(&game.source_game_id)
        .bind(language)
        .bind(key)
        .fetch_optional(&db.read)
        .await?
        .ok_or_else(|| Error::not_found("achievement_not_found", "achievement was not found"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_next_achievements_are_those_that_most_players_have_with_hidden_ones_last() {
        let locked =
            |name: &str, rarity| Achievement { api_name: name.into(), rarity, ..Achievement::default() };
        let next = easiest_locked(
            vec![
                Achievement { hidden: true, ..locked("hidden", Some(95.0)) },
                locked("unknown", None),
                locked("rare", Some(3.0)),
                locked("common", Some(81.0)),
                Achievement { unlocked: true, ..locked("done", Some(99.0)) },
                Achievement { hidden: true, ..locked("secret", None) },
            ],
            4,
        );
        let names: Vec<_> = next.iter().map(|one| one.api_name.as_str()).collect();
        assert_eq!(names, ["common", "rare", "unknown", "hidden"]);
    }

    #[test]
    fn a_cursor_continues_where_the_page_ended() {
        let one = |hidden, rarity| {
            Position::of(&Achievement {
                api_name: "A.B".into(),
                hidden,
                rarity,
                ..Achievement::default()
            })
        };
        for last in [one(false, Some(41.5)), one(false, None), one(true, Some(3.0)), one(true, None)] {
            let cursor = last.encode(Order::Easiest);
            let read = Position::decode(&cursor, Order::Easiest).unwrap();
            assert_eq!(read.compare(&last, Order::Easiest), Ordering::Equal, "{cursor}");
            assert_eq!(Position::decode(&cursor, Order::Rarest), None, "{cursor}");
        }
    }
}
