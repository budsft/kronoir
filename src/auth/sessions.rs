use axum::{
    extract::{FromRef, FromRequestParts},
    http::{HeaderMap, HeaderValue, header, request::Parts},
};
use serde::Serialize;

use super::{digest, random_secret};
use crate::{
    clock::{DAY, MINUTE, now_ms},
    db::Db,
    error::{Error, Result},
    state::AppState,
};

const COOKIE: &str = "kronoir_session";
/// A session ends 30 days after it was last used.
const LIFETIME: i64 = 30 * DAY;
const TOUCH_INTERVAL: i64 = 5 * MINUTE;

/// The signed-in owner. Extracting it rejects requests without a session.
#[derive(Debug, Clone)]
pub struct Owner {
    pub user_id: i64,
    pub username: String,
    pub session_id: i64,
}

/// A signed-in device, as listed in Settings.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts", rename = "Device"))]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: i64,
    pub user_agent: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub current: bool,
}

#[derive(Clone)]
pub struct Sessions {
    db: Db,
}

impl Sessions {
    pub fn new(db: Db) -> Self {
        Self { db }
    }

    /// Starts a session and returns the `Set-Cookie` value.
    pub async fn start(&self, user_id: i64, headers: &HeaderMap) -> Result<HeaderValue> {
        let token = random_secret();
        let now = now_ms();
        let user_agent: String = headers
            .get(header::USER_AGENT)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .chars()
            .take(300)
            .collect();
        let mut tx = self.db.write().await?;
        sqlx::query(
            "INSERT INTO sessions(user_id, token_hash, user_agent, created_at, last_seen_at, expires_at)
             VALUES (?1, ?2, ?3, ?4, ?4, ?5)",
        )
        .bind(user_id)
        .bind(&digest(&token)[..])
        .bind(user_agent)
        .bind(now)
        .bind(now + LIFETIME)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(cookie(&token, LIFETIME / 1000, is_https(headers)))
    }

    pub async fn authenticate(&self, headers: &HeaderMap) -> Result<Option<Owner>> {
        let Some(token) = session_token(headers) else { return Ok(None) };
        let now = now_ms();
        let row: Option<(i64, i64, String, i64)> = sqlx::query_as(
            "SELECT s.id, s.user_id, u.username, s.last_seen_at
               FROM sessions s JOIN users u ON u.id = s.user_id
              WHERE s.token_hash = ?1 AND s.expires_at > ?2",
        )
        .bind(&digest(token)[..])
        .bind(now)
        .fetch_optional(&self.db.read)
        .await?;
        let Some((session_id, user_id, username, last_seen_at)) = row else { return Ok(None) };
        if now - last_seen_at > TOUCH_INTERVAL {
            let mut tx = self.db.write().await?;
            sqlx::query("UPDATE sessions SET last_seen_at = ?1, expires_at = ?2 WHERE id = ?3")
                .bind(now)
                .bind(now + LIFETIME)
                .bind(session_id)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
        }
        Ok(Some(Owner { user_id, username, session_id }))
    }

    pub async fn list(&self, owner: &Owner) -> Result<Vec<SessionView>> {
        let rows: Vec<(i64, String, i64, i64)> = sqlx::query_as(
            "SELECT id, user_agent, created_at, last_seen_at FROM sessions
              WHERE user_id = ?1 AND expires_at > ?2 ORDER BY last_seen_at DESC",
        )
        .bind(owner.user_id)
        .bind(now_ms())
        .fetch_all(&self.db.read)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(id, user_agent, created_at, last_seen_at)| SessionView {
                id,
                user_agent,
                created_at,
                last_seen_at,
                current: id == owner.session_id,
            })
            .collect())
    }

    pub async fn end(&self, owner: &Owner, session_id: i64) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query("DELETE FROM sessions WHERE id = ?1 AND user_id = ?2")
            .bind(session_id)
            .bind(owner.user_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn end_others(&self, owner: &Owner) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query("DELETE FROM sessions WHERE user_id = ?1 AND id <> ?2")
            .bind(owner.user_id)
            .bind(owner.session_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// `Secure` only when the browser reached us over HTTPS: a home network
/// without TLS would otherwise never get its cookie back.
fn is_https(headers: &HeaderMap) -> bool {
    headers.get("x-forwarded-proto").is_some_and(|value| value.as_bytes() == b"https")
}

fn cookie(token: &str, max_age: i64, secure: bool) -> HeaderValue {
    let secure = if secure { "; Secure" } else { "" };
    HeaderValue::try_from(format!(
        "{COOKIE}={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}"
    ))
    .expect("the token is hexadecimal")
}

pub fn clear_cookie(headers: &HeaderMap) -> HeaderValue {
    cookie("", 0, is_https(headers))
}

fn session_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(name, _)| *name == COOKIE)
        .map(|(_, token)| token)
        .filter(|token| token.len() == 64)
}

impl<S> FromRequestParts<S> for Owner
where
    S: Send + Sync,
    AppState: FromRef<S>,
{
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self> {
        AppState::from_ref(state).sessions.authenticate(&parts.headers).await?.ok_or(Error::Unauthorized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookies_are_parsed_and_marked_secure_behind_https() {
        let token = "a".repeat(64);
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("theme=dark; {COOKIE}={token}")).unwrap(),
        );
        assert_eq!(session_token(&headers), Some(token.as_str()));
        assert!(!cookie(&token, 1, is_https(&headers)).to_str().unwrap().contains("Secure"));
        headers.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert!(cookie(&token, 1, is_https(&headers)).to_str().unwrap().ends_with("; Secure"));
        headers.insert(header::COOKIE, HeaderValue::from_static("kronoir_session=short"));
        assert_eq!(session_token(&headers), None);
    }
}
