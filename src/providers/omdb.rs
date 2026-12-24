//! IMDb, Rotten Tomatoes and Metacritic scores from OMDb.

use std::time::Duration;

use serde::Deserialize;

use super::{
    gate::{Lane, Limits},
    transport::{ProviderError, Transport, lenient_list},
};
use crate::{details::ExternalRating, domain::settings::RatingSource};

const MISSING_KEY: &str =
    "IMDb, Rotten Tomatoes and Metacritic scores need an OMDB_API_KEY on the server";

pub struct Omdb {
    transport: Transport,
    base: String,
    key: Option<String>,
}

impl Omdb {
    pub fn new(http: reqwest::Client, base: String, key: Option<String>) -> Self {
        let limits = Limits { spacing: Duration::from_millis(150), per_minute: None, open: 3 };
        Self { transport: Transport::new("OMDb", http, limits, Duration::from_secs(10)), base, key }
    }

    /// Which key is needed first, if it is not set.
    pub fn missing(&self) -> Option<&'static str> {
        self.key.is_none().then_some(MISSING_KEY)
    }

    pub async fn ratings(
        &self,
        lane: Lane,
        imdb_id: &str,
    ) -> Result<Vec<ExternalRating>, ProviderError> {
        let key = self.key.as_deref().ok_or(ProviderError::NotConfigured(MISSING_KEY))?;
        let query = [("apikey", key), ("i", imdb_id)];
        let answer: Answer =
            self.transport.json(lane, || self.transport.http.get(&self.base).query(&query)).await?;
        if answer.response.as_deref() == Some("False") {
            // OMDb reports a spent daily allowance and an unknown title alike.
            return match answer.error.as_deref() {
                Some(error) if error.contains("limit") || error.contains("key") => {
                    Err(ProviderError::Unavailable("OMDb"))
                }
                _ => Err(ProviderError::NotFound("OMDb")),
            };
        }
        Ok(answer.ratings())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Rating {
    source: String,
    value: String,
}

#[derive(Deserialize)]
struct Answer {
    #[serde(rename = "Response")]
    response: Option<String>,
    #[serde(rename = "Error")]
    error: Option<String>,
    #[serde(rename = "Ratings", default, deserialize_with = "lenient_list")]
    ratings: Vec<Rating>,
    #[serde(rename = "imdbVotes")]
    imdb_votes: Option<String>,
}

impl Answer {
    fn ratings(&self) -> Vec<ExternalRating> {
        let find = |name: &str, source, scale: i64| {
            let rating = self.ratings.iter().find(|rating| rating.source == name)?;
            // "8.1/10", "94%" or "73/100".
            let value = rating.value.split(['/', '%']).next()?.trim();
            let number: f64 = value.parse().ok()?;
            (0.0..=scale as f64).contains(&number).then(|| ExternalRating {
                source,
                value: value.to_owned(),
                scale,
                votes: None,
            })
        };
        let imdb =
            find("Internet Movie Database", RatingSource::Imdb, 10).map(|rating| ExternalRating {
                votes: self.imdb_votes.as_ref().and_then(|votes| votes.replace(',', "").parse().ok()),
                ..rating
            });
        [
            imdb,
            find("Rotten Tomatoes", RatingSource::RottenTomatoes, 100),
            find("Metacritic", RatingSource::Metacritic, 100),
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn scores_are_read_in_a_fixed_order() {
        let answer: Answer = serde_json::from_value(json!({
            "Response": "True", "imdbVotes": "2,345,678",
            "Ratings": [
                { "Source": "Metacritic", "Value": "74/100" },
                { "Source": "Internet Movie Database", "Value": "8.8/10" },
                { "Source": "Rotten Tomatoes", "Value": "87%" },
            ],
        }))
        .unwrap();
        let ratings = answer.ratings();
        let read: Vec<_> =
            ratings.iter().map(|rating| (rating.source, rating.value.as_str(), rating.scale)).collect();
        assert_eq!(
            read,
            [
                (RatingSource::Imdb, "8.8", 10),
                (RatingSource::RottenTomatoes, "87", 100),
                (RatingSource::Metacritic, "74", 100),
            ]
        );
        assert_eq!(ratings[0].votes, Some(2_345_678));
    }

    #[test]
    fn missing_and_odd_scores_are_left_out() {
        let answer: Answer = serde_json::from_value(json!({
            "Response": "True", "imdbVotes": "N/A",
            "Ratings": [{ "Source": "Internet Movie Database", "Value": "N/A" }, { "Source": "Metacritic", "Value": "740/100" }],
        }))
        .unwrap();
        assert!(answer.ratings().is_empty());
    }
}
