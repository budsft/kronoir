//! Sends requests to one provider: paced, retried and bounded.

use std::time::Duration;

use bytes::Bytes;
use rand::RngExt;
use reqwest::{RequestBuilder, StatusCode, header};
use serde::{Deserialize, de::DeserializeOwned};

use super::gate::{Gate, Lane, Limits};

const ATTEMPTS: u32 = 3;
const MAX_ANSWER: usize = 24 * 1024 * 1024;
/// A page does not wait out a longer pause; it shows what is stored instead.
const LONGEST_PAGE_WAIT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ProviderError {
    /// Credentials are missing.
    #[error("{0}")]
    NotConfigured(&'static str),
    #[error("{0} does not know this title")]
    NotFound(&'static str),
    #[error("{provider} refused the request (status {status})")]
    Refused { provider: &'static str, status: u16 },
    /// Unreachable, slow, overloaded or rate limited. Trying later may help.
    #[error("{0} is not answering right now")]
    Unavailable(&'static str),
    #[error("{0} sent an answer that could not be read")]
    Unreadable(&'static str),
}

impl From<ProviderError> for crate::error::Error {
    fn from(error: ProviderError) -> Self {
        match error {
            ProviderError::NotConfigured(message) => Self::NotConfigured(message),
            ProviderError::NotFound(_) => Self::not_found("unknown_title", error.to_string()),
            _ => Self::Upstream(error.to_string()),
        }
    }
}

pub struct Answer {
    pub status: StatusCode,
    pub etag: Option<String>,
    pub body: Bytes,
}

pub struct Transport {
    pub provider: &'static str,
    pub http: reqwest::Client,
    gate: Gate,
    timeout: Duration,
}

impl Transport {
    pub fn new(
        provider: &'static str,
        http: reqwest::Client,
        limits: Limits,
        timeout: Duration,
    ) -> Self {
        Self { provider, http, gate: Gate::new(limits), timeout }
    }

    pub async fn json<T: DeserializeOwned>(
        &self,
        lane: Lane,
        build: impl Fn() -> RequestBuilder,
    ) -> Result<T, ProviderError> {
        self.read(&self.send(lane, build).await?.body)
    }

    pub fn read<T: DeserializeOwned>(&self, body: &[u8]) -> Result<T, ProviderError> {
        serde_json::from_slice(body).map_err(|error| {
            tracing::warn!(provider = self.provider, %error, "a provider's answer could not be read");
            ProviderError::Unreadable(self.provider)
        })
    }

    /// Sends a request and retries what may be temporary. Answers of 200, 207
    /// and 304 are returned; everything else is an error.
    pub async fn send(
        &self,
        lane: Lane,
        build: impl Fn() -> RequestBuilder,
    ) -> Result<Answer, ProviderError> {
        for attempt in 1..=ATTEMPTS {
            if lane == Lane::Page && self.gate.cooldown() > LONGEST_PAGE_WAIT {
                break;
            }
            let permit = self.gate.enter(lane).await;
            let outcome = tokio::time::timeout(self.timeout, fetch(build())).await;
            drop(permit);
            let wait = match outcome {
                Ok(Ok(answer))
                    if matches!(
                        answer.status,
                        StatusCode::OK | StatusCode::MULTI_STATUS | StatusCode::NOT_MODIFIED
                    ) =>
                {
                    return Ok(Answer { status: answer.status, etag: answer.etag, body: answer.body });
                }
                Ok(Ok(answer)) if answer.status == StatusCode::NOT_FOUND => {
                    return Err(ProviderError::NotFound(self.provider));
                }
                Ok(Ok(answer)) => {
                    let status = answer.status.as_u16();
                    let limited = answer.status == StatusCode::TOO_MANY_REQUESTS;
                    tracing::warn!(
                        provider = self.provider,
                        status,
                        attempt,
                        "a provider refused a request"
                    );
                    if !limited && !answer.status.is_server_error() {
                        return Err(ProviderError::Refused { provider: self.provider, status });
                    }
                    let wait = answer.retry_after.unwrap_or_else(|| backoff(attempt));
                    if limited {
                        self.gate.cool_down(wait);
                    }
                    wait
                }
                Ok(Err(error)) => {
                    let error = error.without_url();
                    tracing::warn!(
                        provider = self.provider,
                        attempt,
                        ?error,
                        "a provider could not be reached"
                    );
                    backoff(attempt)
                }
                Err(_) => {
                    tracing::warn!(provider = self.provider, attempt, "a provider was too slow");
                    backoff(attempt)
                }
            };
            if attempt < ATTEMPTS && !(lane == Lane::Page && wait > LONGEST_PAGE_WAIT) {
                tokio::time::sleep(wait).await;
            } else {
                break;
            }
        }
        Err(ProviderError::Unavailable(self.provider))
    }
}

struct RawAnswer {
    status: StatusCode,
    etag: Option<String>,
    retry_after: Option<Duration>,
    body: Bytes,
}

async fn fetch(request: RequestBuilder) -> Result<RawAnswer, reqwest::Error> {
    let mut response = request.send().await?;
    let text = |name| {
        response
            .headers()
            .get(name)
            .and_then(|value: &header::HeaderValue| value.to_str().ok())
            .map(str::to_owned)
    };
    let (status, etag) = (response.status(), text(header::ETAG));
    let retry_after = text(header::RETRY_AFTER).and_then(|value| parse_retry_after(&value));
    let mut body = Vec::new();
    if status.is_success() {
        while let Some(chunk) = response.chunk().await? {
            if body.len() + chunk.len() > MAX_ANSWER {
                // Cut short, so it fails to parse instead of filling memory.
                break;
            }
            body.extend_from_slice(&chunk);
        }
    }
    Ok(RawAnswer { status, etag, retry_after, body: body.into() })
}

/// Seconds or an HTTP date. At least a second, at most an hour.
fn parse_retry_after(value: &str) -> Option<Duration> {
    let seconds = match value.trim().parse::<f64>() {
        Ok(seconds) if seconds.is_finite() => seconds,
        Ok(_) => return None,
        Err(_) => {
            let date = jiff::fmt::rfc2822::DateTimeParser::new().parse_timestamp(value).ok()?;
            (date.as_millisecond() - crate::clock::now_ms()) as f64 / 1000.0
        }
    };
    Some(Duration::from_secs_f64(seconds.clamp(1.0, 3600.0)))
}

fn backoff(attempt: u32) -> Duration {
    let jitter = rand::rng().random_range(0..350);
    Duration::from_millis(1000 * 2_u64.pow(attempt - 1) + jitter)
}

/// Providers write `null` for "none" in lists and objects.
pub fn or_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

/// Reads the entries that make sense and leaves out the others, so one odd
/// record never costs a whole page.
pub fn lenient_list<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: DeserializeOwned,
{
    let values = Option::<Vec<serde_json::Value>>::deserialize(deserializer)?.unwrap_or_default();
    Ok(values.into_iter().filter_map(|value| serde_json::from_value(value).ok()).collect())
}

/// A text with content; providers send empty strings for missing values.
pub fn text(value: Option<String>) -> Option<String> {
    let value = value?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else if trimmed.len() == value.len() {
        Some(value)
    } else {
        Some(trimmed.to_owned())
    }
}

/// An address that is safe to link to.
pub fn web_address(value: Option<String>) -> Option<String> {
    text(value).filter(|address| address.starts_with("https://"))
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use wiremock::{Mock, MockServer, ResponseTemplate, matchers::path};

    use super::*;

    fn transport() -> Transport {
        let limits = Limits { spacing: Duration::ZERO, per_minute: None, open: 4 };
        Transport::new("Example", reqwest::Client::new(), limits, Duration::from_secs(2))
    }

    #[test]
    fn retry_after_understands_seconds_and_dates() {
        assert_eq!(parse_retry_after("7"), Some(Duration::from_secs(7)));
        assert_eq!(parse_retry_after("0"), Some(Duration::from_secs(1)));
        assert_eq!(parse_retry_after("999999"), Some(Duration::from_secs(3600)));
        assert_eq!(parse_retry_after("Wed, 21 Oct 2015 07:28:00 GMT"), Some(Duration::from_secs(1)));
        assert_eq!(parse_retry_after("soon"), None);
    }

    #[tokio::test]
    async fn temporary_failures_are_retried_and_others_are_not() {
        let server = MockServer::start().await;
        Mock::given(path("/flaky"))
            .respond_with(ResponseTemplate::new(429).insert_header("retry-after", "0"))
            .up_to_n_times(1)
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/flaky"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "ok": true })))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/refused"))
            .respond_with(ResponseTemplate::new(403))
            .expect(1)
            .mount(&server)
            .await;
        Mock::given(path("/moved"))
            .respond_with(ResponseTemplate::new(302).insert_header("location", "/refused"))
            .expect(1)
            .mount(&server)
            .await;

        let transport = Transport {
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
            ..transport()
        };
        let get = |path: &str| {
            let request = transport.http.get(format!("{}{path}", server.uri()));
            move || request.try_clone().unwrap()
        };
        let answer: serde_json::Value = transport.json(Lane::Page, get("/flaky")).await.unwrap();
        assert_eq!(answer["ok"], true);
        let refused = transport.send(Lane::Page, get("/refused")).await.err().unwrap();
        assert_eq!(refused, ProviderError::Refused { provider: "Example", status: 403 });
        // A retired address must fail, not quietly return some other page.
        assert!(transport.send(Lane::Page, get("/moved")).await.is_err());
        let missing = transport.send(Lane::Page, get("/missing")).await.err().unwrap();
        assert_eq!(missing, ProviderError::NotFound("Example"));
    }

    #[tokio::test]
    async fn a_page_does_not_wait_out_a_long_pause() {
        let transport = transport();
        transport.gate.cool_down(Duration::from_secs(120));
        let started = std::time::Instant::now();
        let answer =
            transport.send(Lane::Page, || reqwest::Client::new().get("http://127.0.0.1:9/")).await;
        assert_eq!(answer.err().unwrap(), ProviderError::Unavailable("Example"));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn odd_records_are_left_out() {
        #[derive(serde::Deserialize)]
        struct List {
            #[serde(default, deserialize_with = "lenient_list")]
            items: Vec<i64>,
        }
        let list: List = serde_json::from_value(json!({ "items": [1, "two", 3] })).unwrap();
        assert_eq!(list.items, [1, 3]);
        let none: List = serde_json::from_value(json!({ "items": null })).unwrap();
        assert!(none.items.is_empty());
        assert_eq!(text(Some("  ".into())), None);
        assert_eq!(text(Some(" a ".into())).as_deref(), Some("a"));
    }
}
