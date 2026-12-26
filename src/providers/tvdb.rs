//! Genres of shows and the days on which their seasons start, from TheTVDB.

use std::time::Duration;

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::json;
use tokio::sync::Mutex;

use super::{
    gate::{Lane, Limits},
    transport::{ProviderError, Transport, lenient_list},
};
use crate::clock::iso_date;

const MISSING_KEY: &str = "Genres and season dates of TheTVDB need a TVDB_API_KEY on the server";

pub struct Tvdb {
    transport: Transport,
    base: String,
    key: Option<String>,
    /// Good for a month. It is only replaced when TheTVDB refuses it.
    token: Mutex<Option<String>>,
}

#[derive(Deserialize)]
struct Answer<T> {
    data: T,
}

#[derive(Deserialize)]
struct Granted {
    token: String,
}

#[derive(Deserialize)]
struct Series {
    #[serde(default, deserialize_with = "lenient_list")]
    genres: Vec<Genre>,
}

#[derive(Deserialize)]
struct Genre {
    name: String,
}

#[derive(Deserialize)]
struct Episodes {
    #[serde(default, deserialize_with = "lenient_list")]
    episodes: Vec<Episode>,
}

#[derive(Deserialize)]
struct Episode {
    aired: Option<String>,
}

impl Tvdb {
    pub fn new(http: reqwest::Client, base: String, key: Option<String>) -> Self {
        // TheTVDB names no limit. This rate was fine when it was tried.
        let limits = Limits { spacing: Duration::from_millis(30), per_minute: None, open: 8 };
        Self {
            transport: Transport::new("TheTVDB", http, limits, Duration::from_secs(10)),
            base,
            key,
            token: Mutex::new(None),
        }
    }

    /// Which key is needed first, if it is not set.
    pub fn missing(&self) -> Option<&'static str> {
        self.key.is_none().then_some(MISSING_KEY)
    }

    /// The lock makes sure that only one request signs in.
    async fn token(&self, lane: Lane) -> Result<String, ProviderError> {
        let key = self.key.as_ref().ok_or(ProviderError::NotConfigured(MISSING_KEY))?;
        let mut token = self.token.lock().await;
        if let Some(token) = token.as_ref() {
            return Ok(token.clone());
        }
        let url = format!("{}/login", self.base);
        let granted: Answer<Granted> = self
            .transport
            .json(lane, || self.transport.http.post(&url).json(&json!({ "apikey": key })))
            .await?;
        *token = Some(granted.data.token.clone());
        Ok(granted.data.token)
    }

    /// The names of a show's genres.
    pub async fn genres(&self, lane: Lane, series_id: i64) -> Result<Vec<String>, ProviderError> {
        // "Short" leaves out the cast and the pictures.
        let series: Series = self
            .read(lane, &format!("/series/{series_id}/extended"), &[("short", "true".into())])
            .await?;
        Ok(series.genres.into_iter().map(|genre| genre.name).collect())
    }

    /// The day of a season's first episode, in the order in which it aired.
    /// `None` if TheTVDB has no date for it.
    pub async fn premiere(
        &self,
        lane: Lane,
        series_id: i64,
        season: i64,
    ) -> Result<Option<String>, ProviderError> {
        let path = format!("/series/{series_id}/episodes/official");
        let query = [("page", "0".into()), ("season", season.to_string())];
        let season: Episodes = self.read(lane, &path, &query).await?;
        Ok(season.episodes.iter().filter_map(|episode| iso_date(episode.aired.as_deref()?)).min())
    }

    async fn read<T: DeserializeOwned>(
        &self,
        lane: Lane,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<T, ProviderError> {
        let url = format!("{}{path}", self.base);
        let mut renewed = false;
        loop {
            let token = self.token(lane).await?;
            let answer: Result<Answer<T>, _> = self
                .transport
                .json(lane, || self.transport.http.get(&url).query(query).bearer_auth(&token))
                .await;
            match answer {
                Err(ProviderError::Refused { status: 401, .. }) if !renewed => {
                    renewed = true;
                    // Somebody else may have signed in again already.
                    let mut current = self.token.lock().await;
                    if current.as_ref() == Some(&token) {
                        *current = None;
                    }
                }
                answer => return Ok(answer?.data),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{body_json, header, path, query_param},
    };

    use super::*;

    #[tokio::test]
    async fn it_signs_in_once_and_again_when_it_is_refused() {
        let server = MockServer::start().await;
        let sign_in = |token: &str| {
            Mock::given(path("/login")).and(body_json(json!({ "apikey": "key" }))).respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({ "status": "success", "data": { "token": token } })),
            )
        };
        sign_in("old").up_to_n_times(1).expect(1).mount(&server).await;
        sign_in("new").expect(1).mount(&server).await;
        Mock::given(header("authorization", "Bearer old"))
            .respond_with(ResponseTemplate::new(401))
            .mount(&server)
            .await;
        let season = |number: &str, episodes: serde_json::Value| {
            Mock::given(path("/series/7/episodes/official"))
                .and(query_param("season", number))
                .and(header("authorization", "Bearer new"))
                .respond_with(
                    ResponseTemplate::new(200)
                        .set_body_json(json!({ "data": { "episodes": episodes } })),
                )
        };
        let aired = json!([{ "aired": null }, { "aired": "2026-10-14" }, { "aired": "2026-10-07" }]);
        season("2", aired).mount(&server).await;
        season("3", json!([{ "aired": "" }])).mount(&server).await;

        let tvdb = Tvdb::new(reqwest::Client::new(), server.uri(), Some("key".into()));
        assert_eq!(tvdb.premiere(Lane::Page, 7, 2).await.unwrap().as_deref(), Some("2026-10-07"));
        assert_eq!(tvdb.premiere(Lane::Page, 7, 3).await.unwrap(), None);
        Mock::given(path("/series/7/extended"))
            .and(query_param("short", "true"))
            .respond_with(ResponseTemplate::new(200).set_body_json(
                json!({ "data": { "genres": [{ "id": 12, "name": "Drama" }, { "id": 11, "name": "Sport" }] } }),
            ))
            .mount(&server)
            .await;
        assert_eq!(tvdb.genres(Lane::Page, 7).await.unwrap(), ["Drama", "Sport"]);
        let unknown = tvdb.premiere(Lane::Page, 8, 1).await;
        assert_eq!(unknown, Err(ProviderError::NotFound("TheTVDB")));
    }
}
