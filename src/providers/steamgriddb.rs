//! Covers of games that people made or collected, from SteamGridDB.

use std::{collections::HashMap, time::Duration};

use serde::{Deserialize, Serialize};

use super::{
    gate::{Lane, Limits},
    transport::{ProviderError, Transport, lenient_list, text},
};

const PROVIDER: &str = "SteamGridDB";
const MISSING_KEY: &str = "Covers of SteamGridDB need a STEAMGRIDDB_API_KEY on the server";

/// Games asked about in one request. It names no limit, and took 100 when it was
/// tried.
pub const BATCH: usize = 50;

/// Upright covers that do not move and that anybody may see.
const WANTED: [(&str, &str); 5] = [
    ("dimensions", "600x900"),
    ("types", "static"),
    ("nsfw", "false"),
    ("humor", "false"),
    ("epilepsy", "false"),
];

pub struct SteamGridDb {
    transport: Transport,
    base: String,
    key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Picture {
    pub id: i64,
    /// Its name on the image host.
    pub file: String,
    /// The name of a version of 267 by 400 pixels.
    pub thumb: String,
    pub author: Option<String>,
}

#[derive(Deserialize)]
struct Grid {
    id: i64,
    url: String,
    thumb: String,
    author: Option<Author>,
}

#[derive(Deserialize)]
struct Author {
    name: Option<String>,
}

/// What it says about one game. In a batch every game has a status of its own.
#[derive(Deserialize)]
struct Grids {
    #[serde(default = "ok")]
    status: u16,
    #[serde(default, deserialize_with = "lenient_list")]
    data: Vec<Grid>,
}

const fn ok() -> u16 {
    200
}

#[derive(Deserialize)]
struct Batch {
    data: Vec<Grids>,
}

impl Grid {
    fn picture(self) -> Option<Picture> {
        Some(Picture {
            id: self.id,
            file: file_name(&self.url)?,
            thumb: file_name(&self.thumb)?,
            author: self.author.and_then(|author| text(author.name)),
        })
    }
}

/// The last part of an address. Only that is kept, so that nothing is ever read
/// from another host.
fn file_name(url: &str) -> Option<String> {
    let name = url.rsplit('/').next()?;
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_');
    (!name.is_empty() && !name.starts_with('.') && name.chars().all(plain)).then(|| name.to_owned())
}

impl SteamGridDb {
    pub fn new(http: reqwest::Client, base: String, key: Option<String>) -> Self {
        // It names no limit but asks not to be a burden. There are few requests,
        // and nobody waits for them.
        let limits = Limits { spacing: Duration::from_secs(1), per_minute: None, open: 1 };
        Self { transport: Transport::new(PROVIDER, http, limits, Duration::from_secs(15)), base, key }
    }

    /// Which key is needed first, if it is not set.
    pub fn missing(&self) -> Option<&'static str> {
        self.key.is_none().then_some(MISSING_KEY)
    }

    async fn read(&self, lane: Lane, app_ids: &str) -> Result<bytes::Bytes, ProviderError> {
        let key = self.key.as_ref().ok_or(ProviderError::NotConfigured(MISSING_KEY))?;
        let url = format!("{}/grids/steam/{app_ids}", self.base);
        let request = || self.transport.http.get(&url).bearer_auth(key).query(&WANTED);
        Ok(self.transport.send(lane, request).await?.body)
    }

    /// The covers of one game, best first, up to 50.
    pub async fn covers(&self, lane: Lane, app_id: i64) -> Result<Vec<Picture>, ProviderError> {
        let grids: Grids = match self.read(lane, &app_id.to_string()).await {
            Ok(body) => self.transport.read(&body)?,
            Err(ProviderError::NotFound(_)) => return Ok(Vec::new()),
            Err(error) => return Err(error),
        };
        Ok(grids.data.into_iter().filter_map(Grid::picture).collect())
    }

    /// The best cover of each game, or `None` if there is none. A game that
    /// could not be looked up this time is absent.
    pub async fn best(
        &self,
        lane: Lane,
        app_ids: &[i64],
    ) -> Result<HashMap<i64, Option<Picture>>, ProviderError> {
        // The answer about a single game has another form, and lists all covers.
        if let [app_id] = app_ids {
            return Ok(HashMap::from([(*app_id, self.covers(lane, *app_id).await?.into_iter().next())]));
        }
        let list = app_ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let batch: Batch = match self.read(lane, &list).await {
            Ok(body) => self.transport.read(&body)?,
            // It knows none of them.
            Err(ProviderError::NotFound(_)) => {
                return Ok(app_ids.iter().map(|app_id| (*app_id, None)).collect());
            }
            Err(error) => return Err(error),
        };
        // Answers do not name their game. They come in the order of the question.
        if batch.data.len() != app_ids.len() {
            return Err(ProviderError::Unreadable(PROVIDER));
        }
        Ok(app_ids
            .iter()
            .zip(batch.data)
            .filter(|(_, grids)| matches!(grids.status, 200 | 404))
            .map(|(app_id, grids)| (*app_id, grids.data.into_iter().find_map(Grid::picture)))
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_name_of_a_file_is_taken_from_an_address() {
        let name = |url: &str| file_name(url);
        assert_eq!(name("https://cdn2.steamgriddb.com/grid/76ab.png").as_deref(), Some("76ab.png"));
        for odd in ["", "https://host/grid/", "https://host/..", "https://host/a.png?to=http:%2f%2fx"] {
            assert_eq!(name(odd), None, "{odd}");
        }
    }
}
