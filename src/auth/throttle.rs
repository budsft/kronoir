use std::{
    collections::HashMap,
    convert::Infallible,
    net::{IpAddr, SocketAddr},
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    extract::{ConnectInfo, FromRequestParts},
    http::request::Parts,
};

use crate::error::{Error, Result};

const FREE_ATTEMPTS: u32 = 5;
const MAX_DELAY: Duration = Duration::from_secs(5 * 60);
const FORGET_AFTER: Duration = Duration::from_secs(30 * 60);

/// Who is trying to sign in: the peer address plus what the nearest proxy
/// reported, so one visitor behind a proxy cannot lock out the others.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ClientKey {
    peer: Option<IpAddr>,
    forwarded: Option<String>,
}

impl<S: Send + Sync> FromRequestParts<S> for ClientKey {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Infallible> {
        let peer =
            parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|ConnectInfo(address)| address.ip());
        let forwarded = parts
            .headers
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit(',').next())
            .map(|value| value.trim().chars().take(64).collect());
        Ok(Self { peer, forwarded })
    }
}

struct Attempts {
    failures: u32,
    last: Instant,
}

/// Slows down guessing: after five misses the wait doubles, up to five minutes.
#[derive(Default)]
pub struct Throttle {
    clients: Mutex<HashMap<ClientKey, Attempts>>,
}

fn delay(failures: u32) -> Duration {
    match failures.checked_sub(FREE_ATTEMPTS) {
        None => Duration::ZERO,
        Some(extra) => Duration::from_secs(1 << extra.min(9)).min(MAX_DELAY),
    }
}

impl Throttle {
    pub fn check(&self, client: &ClientKey) -> Result<()> {
        let clients = self.clients.lock().map_err(|_| Error::Internal)?;
        let Some(attempts) = clients.get(client) else { return Ok(()) };
        let wait = delay(attempts.failures).saturating_sub(attempts.last.elapsed());
        if wait.is_zero() {
            Ok(())
        } else {
            Err(Error::TooManyRequests { retry_after: wait.as_secs().max(1) })
        }
    }

    pub fn failed(&self, client: ClientKey) {
        let Ok(mut clients) = self.clients.lock() else { return };
        clients.retain(|_, attempts| attempts.last.elapsed() < FORGET_AFTER);
        let attempts = clients.entry(client).or_insert(Attempts { failures: 0, last: Instant::now() });
        attempts.failures += 1;
        attempts.last = Instant::now();
    }

    pub fn succeeded(&self, client: &ClientKey) {
        if let Ok(mut clients) = self.clients.lock() {
            clients.remove(client);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_failures_wait_longer_and_success_clears_them() {
        let throttle = Throttle::default();
        let client = ClientKey { peer: None, forwarded: Some("203.0.113.9".into()) };
        let other = ClientKey { peer: None, forwarded: Some("203.0.113.10".into()) };
        for _ in 0..FREE_ATTEMPTS - 1 {
            throttle.failed(client.clone());
            throttle.check(&client).unwrap();
        }
        throttle.failed(client.clone());
        assert!(matches!(throttle.check(&client), Err(Error::TooManyRequests { .. })));
        throttle.check(&other).unwrap();
        throttle.succeeded(&client);
        throttle.check(&client).unwrap();
        assert_eq!(delay(FREE_ATTEMPTS + 2), Duration::from_secs(4));
        assert_eq!(delay(u32::MAX), MAX_DELAY);
    }
}
