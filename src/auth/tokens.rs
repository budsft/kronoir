use axum::{
    extract::{FromRef, FromRequestParts},
    http::{header, request::Parts},
};
use serde::Serialize;

use super::{digest, random_secret};
use crate::{
    clock::{MINUTE, now_ms},
    db::Db,
    domain::media::text_enum,
    error::{Error, Result},
    state::AppState,
};

text_enum! {
    /// What an API token may do. `admin` includes the other two.
    Scope { Ingest = "ingest", Read = "read", Admin = "admin" }
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts", rename = "ApiToken"))]
#[serde(rename_all = "camelCase")]
pub struct TokenView {
    pub id: i64,
    pub name: String,
    pub scope: Scope,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

#[derive(Clone)]
pub struct Tokens {
    db: Db,
}

impl Tokens {
    pub fn new(db: Db) -> Self {
        Self { db }
    }

    /// Creates a token. The secret is returned once and never stored.
    pub async fn create(&self, name: &str, scope: Scope) -> Result<(TokenView, String)> {
        let secret = random_secret();
        let view = self.insert(name, scope, &digest(&secret)).await?;
        Ok((view, secret))
    }

    /// Accepts a token that another server already issued, by its SHA-256.
    pub async fn adopt(&self, name: &str, scope: Scope, fingerprint: &str) -> Result<TokenView> {
        let hash: [u8; 32] = hex::decode(fingerprint.trim())
            .ok()
            .and_then(|bytes| bytes.try_into().ok())
            .ok_or_else(|| {
                Error::bad_request("invalid_fingerprint", "a fingerprint is 64 hexadecimal characters")
            })?;
        self.insert(name, scope, &hash).await
    }

    async fn insert(&self, name: &str, scope: Scope, hash: &[u8; 32]) -> Result<TokenView> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err(Error::bad_request(
                "invalid_name",
                "give the token a name of up to 80 characters",
            ));
        }
        let created_at = now_ms();
        let mut tx = self.db.write().await?;
        let result = sqlx::query(
            "INSERT INTO api_tokens(name, scope, token_hash, created_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(token_hash) DO NOTHING",
        )
        .bind(name)
        .bind(scope)
        .bind(&hash[..])
        .bind(created_at)
        .execute(&mut *tx)
        .await?;
        if result.rows_affected() == 0 {
            return Err(Error::conflict("token_exists", "that token already exists"));
        }
        tx.commit().await?;
        Ok(TokenView {
            id: result.last_insert_rowid(),
            name: name.to_owned(),
            scope,
            created_at,
            last_used_at: None,
        })
    }

    pub async fn list(&self) -> Result<Vec<TokenView>> {
        let rows: Vec<(i64, String, Scope, i64, Option<i64>)> = sqlx::query_as(
            "SELECT id, name, scope, created_at, last_used_at FROM api_tokens ORDER BY created_at DESC, id DESC",
        )
        .fetch_all(&self.db.read)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(id, name, scope, created_at, last_used_at)| TokenView {
                id,
                name,
                scope,
                created_at,
                last_used_at,
            })
            .collect())
    }

    pub async fn revoke(&self, id: i64) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query("DELETE FROM api_tokens WHERE id = ?1").bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Looked up by hash, so response timing reveals nothing about the secret.
    async fn authenticate(&self, secret: &str) -> Result<Option<Scope>> {
        let row: Option<(i64, Scope, Option<i64>)> =
            sqlx::query_as("SELECT id, scope, last_used_at FROM api_tokens WHERE token_hash = ?1")
                .bind(&digest(secret)[..])
                .fetch_optional(&self.db.read)
                .await?;
        let Some((id, scope, last_used_at)) = row else { return Ok(None) };
        let now = now_ms();
        if last_used_at.is_none_or(|used| now - used > MINUTE) {
            let mut tx = self.db.write().await?;
            sqlx::query("UPDATE api_tokens SET last_used_at = ?1 WHERE id = ?2")
                .bind(now)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
        }
        Ok(Some(scope))
    }
}

/// A valid bearer token of any scope. Handlers then require the one they need.
#[derive(Debug, Clone, Copy)]
pub struct Bearer {
    scope: Scope,
}

impl Bearer {
    pub fn require(self, scope: Scope) -> Result<()> {
        if self.scope == Scope::Admin || self.scope == scope {
            Ok(())
        } else {
            Err(Error::Forbidden("the token does not have the required scope"))
        }
    }
}

impl<S> FromRequestParts<S> for Bearer
where
    S: Send + Sync,
    AppState: FromRef<S>,
{
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self> {
        // The scheme name is case-insensitive (RFC 9110).
        let secret = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split_once(' '))
            .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
            .map(|(_, secret)| secret)
            .filter(|secret| !secret.is_empty() && secret.len() <= 512)
            .ok_or(Error::Unauthorized)?;
        let scope =
            AppState::from_ref(state).tokens.authenticate(secret).await?.ok_or(Error::Unauthorized)?;
        Ok(Self { scope })
    }
}
