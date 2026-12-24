//! Anime from Tenrai, which mirrors MyAnimeList in Jikan's format.

use std::time::Duration;

use serde::Deserialize;

use super::{
    gate::{Lane, Limits},
    origin,
    transport::{ProviderError, Transport, lenient_list, or_default, text, web_address},
};
use crate::{
    clock::iso_date,
    details::{Audience, Detail, Trailer},
    domain::media::{Category, Media, Period},
    titles::Title,
};

/// Tenrai's maximum. Stored pages depend on it.
const PAGE_SIZE: u32 = 100;
/// Most anime in one `full` request.
pub const BATCH: usize = 25;

pub struct Tenrai {
    transport: Transport,
    base: String,
}

/// One page of a season, or `None` when it is unchanged since the given ETag.
pub struct SeasonPage {
    pub titles: Vec<Title>,
    pub has_next: bool,
    pub etag: Option<String>,
}

impl Tenrai {
    pub fn new(http: reqwest::Client, base: String) -> Self {
        let limits = Limits { spacing: Duration::from_millis(250), per_minute: Some(120), open: 2 };
        Self { transport: Transport::new("Tenrai", http, limits, Duration::from_secs(12)), base }
    }

    pub async fn season_page(
        &self,
        lane: Lane,
        period: Period,
        page: u32,
        etag: Option<&str>,
    ) -> Result<Option<SeasonPage>, ProviderError> {
        let url = format!("{}/seasons/{}/{}", self.base, period.year, period.season_name());
        let answer = self
            .transport
            .send(lane, || {
                let request =
                    self.transport.http.get(&url).query(&[("page", page), ("limit", PAGE_SIZE)]);
                match etag {
                    Some(etag) => request.header(reqwest::header::IF_NONE_MATCH, etag),
                    None => request,
                }
            })
            .await?;
        if answer.status == reqwest::StatusCode::NOT_MODIFIED {
            return Ok(None);
        }
        let list: List = self.transport.read(&answer.body)?;
        Ok(Some(SeasonPage {
            // A season also lists shows that keep running from earlier ones.
            titles: list
                .data
                .iter()
                .filter_map(Anime::title)
                .filter(|title| title.released_on.as_deref().is_some_and(|date| period.contains(date)))
                .collect(),
            has_next: list.pagination.has_next_page,
            etag: answer.etag,
        }))
    }

    pub async fn search(&self, lane: Lane, query: &str) -> Result<Vec<Title>, ProviderError> {
        let url = format!("{}/anime", self.base);
        let list: List = self
            .transport
            .json(lane, || {
                self.transport.http.get(&url).query(&[("q", query), ("limit", "25"), ("sfw", "true")])
            })
            .await?;
        Ok(list.data.iter().filter_map(Anime::title).collect())
    }

    /// Everything about one anime. Statistics and videos are extras: without
    /// them the rest still counts.
    pub async fn detail(&self, lane: Lane, id: i64) -> Result<(Title, Detail), ProviderError> {
        let url = format!("{}/anime/{id}", self.base);
        let (full, statistics, videos) = tokio::join!(
            self.transport.json::<Full>(lane, || self.transport.http.get(format!("{url}/full"))),
            self.transport
                .json::<Data<Statistics>>(lane, || self.transport.http.get(format!("{url}/statistics"))),
            self.transport
                .json::<Data<Videos>>(lane, || self.transport.http.get(format!("{url}/videos"))),
        );
        let anime = full?.data;
        let title = anime.title().ok_or(ProviderError::Unreadable("Tenrai"))?;
        let mut detail = anime.detail();
        detail.audience = statistics.ok().map(|statistics| statistics.data.into());
        if let Ok(videos) = videos {
            let main = std::mem::take(&mut detail.trailers);
            detail.trailers = videos.data.trailers(&title.title);
            detail.trailers.extend(main);
            let mut seen = std::collections::HashSet::new();
            detail.trailers.retain(|trailer| seen.insert(trailer.youtube_id.clone()));
        }
        Ok((title, detail))
    }

    /// Current facts about up to [`BATCH`] anime in one request. Unknown ones
    /// are left out.
    pub async fn batch(&self, lane: Lane, ids: &[i64]) -> Result<Vec<Title>, ProviderError> {
        let mut rest = &ids[..ids.len().min(BATCH)];
        while let Some((first, others)) = rest.split_first() {
            let url = format!("{}/anime/{first}/full", self.base);
            let list = others.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
            let result: Result<Full, _> = self
                .transport
                .json(lane, || {
                    let request = self.transport.http.get(&url);
                    if list.is_empty() { request } else { request.query(&[("ids", &list)]) }
                })
                .await;
            match result {
                Ok(full) => {
                    return Ok(std::iter::once(&full.data)
                        .chain(&full.included)
                        .filter_map(Anime::title)
                        .collect());
                }
                // The anime in the path decides the answer for the whole batch.
                Err(ProviderError::NotFound(_)) => rest = others,
                Err(error) => return Err(error),
            }
        }
        Ok(Vec::new())
    }
}

#[derive(Deserialize)]
struct List {
    #[serde(default, deserialize_with = "lenient_list")]
    data: Vec<Anime>,
    #[serde(default, deserialize_with = "or_default")]
    pagination: Pagination,
}

#[derive(Default, Deserialize)]
struct Pagination {
    #[serde(default)]
    has_next_page: bool,
}

#[derive(Deserialize)]
struct Data<T> {
    data: T,
}

#[derive(Deserialize)]
struct Full {
    data: Anime,
    #[serde(default, deserialize_with = "lenient_list")]
    included: Vec<Anime>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

fn names(list: &[Named]) -> Vec<String> {
    list.iter().map(|entry| entry.name.clone()).collect()
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Images {
    jpg: Option<Jpg>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Jpg {
    image_url: Option<String>,
    large_image_url: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Aired {
    from: Option<String>,
    to: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Broadcast {
    day: Option<String>,
    time: Option<String>,
    timezone: Option<String>,
    string: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Video {
    youtube_id: Option<String>,
    embed_url: Option<String>,
    url: Option<String>,
}

impl Video {
    /// Tenrai sometimes only knows the address the player is embedded from.
    fn youtube_id(&self) -> Option<String> {
        self.youtube_id.clone().or_else(|| {
            let url = url::Url::parse(self.embed_url.as_ref().or(self.url.as_ref())?).ok()?;
            let id = match url.path().strip_prefix("/embed/") {
                Some(id) => id.to_owned(),
                None => url.query_pairs().find(|(key, _)| key == "v")?.1.into_owned(),
            };
            (!id.is_empty()
                && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')))
            .then_some(id)
        })
    }
}

#[derive(Deserialize)]
struct Anime {
    mal_id: i64,
    url: Option<String>,
    #[serde(default, deserialize_with = "or_default")]
    images: Images,
    #[serde(default, deserialize_with = "or_default")]
    trailer: Video,
    title: Option<String>,
    title_english: Option<String>,
    title_japanese: Option<String>,
    #[serde(default, deserialize_with = "lenient_list")]
    title_synonyms: Vec<String>,
    #[serde(rename = "type")]
    format: Option<String>,
    source: Option<String>,
    episodes: Option<i64>,
    status: Option<String>,
    #[serde(default, deserialize_with = "or_default")]
    aired: Aired,
    duration: Option<String>,
    rating: Option<String>,
    score: Option<f64>,
    scored_by: Option<i64>,
    rank: Option<i64>,
    popularity: Option<i64>,
    members: Option<i64>,
    favorites: Option<i64>,
    synopsis: Option<String>,
    background: Option<String>,
    #[serde(default, deserialize_with = "or_default")]
    broadcast: Broadcast,
    #[serde(default, deserialize_with = "lenient_list")]
    producers: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    licensors: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    studios: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    genres: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    themes: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    demographics: Vec<Named>,
}

impl Anime {
    fn title(&self) -> Option<Title> {
        let name = text(self.title_english.clone()).or_else(|| text(self.title.clone()))?;
        if self.mal_id <= 0 {
            return None;
        }
        let format = text(self.format.clone());
        let category = match format.as_deref() {
            Some(format) if format.eq_ignore_ascii_case("movie") => Category::AnimeMovie,
            _ => Category::Series,
        };
        let native = text(self.title_japanese.clone());
        let companies = self.studios.iter().chain(&self.producers).chain(&self.licensors);
        let jpg = self.images.jpg.as_ref();
        let mut title = Title::new(Media::Anime, self.mal_id, name, category);
        title.meta.origin = origin::infer(
            native.as_deref().unwrap_or_default(),
            companies.map(|company| company.name.as_str()),
        );
        title.original_title = native;
        title.image_url = jpg
            .and_then(|jpg| text(jpg.large_image_url.clone()).or_else(|| text(jpg.image_url.clone())));
        title.source_url = web_address(self.url.clone());
        title.format = format;
        title.released_on = self.aired.from.as_deref().and_then(iso_date);
        title.ended_on = self.aired.to.as_deref().and_then(iso_date);
        title.airing_status = text(self.status.clone());
        title.broadcast_day = text(self.broadcast.day.clone());
        title.broadcast_time = text(self.broadcast.time.clone());
        title.broadcast_timezone = text(self.broadcast.timezone.clone());
        title.episodes = self.episodes.filter(|episodes| *episodes > 0);
        title.meta.score = self.score.filter(|score| *score > 0.0);
        title.meta.votes = self.scored_by.filter(|votes| *votes > 0);
        title.meta.synopsis = text(self.synopsis.clone());
        title.meta.genres = names(&self.genres);
        title.meta.themes = names(&self.themes);
        title.meta.demographics = names(&self.demographics);
        title.meta.audience = text(self.rating.clone());
        title.meta.credits = Some(names(&self.studios));
        Some(title)
    }

    fn detail(&self) -> Detail {
        let shown = text(self.title_english.clone());
        let also_known_as = text(self.title.clone())
            .into_iter()
            .filter(|romaji| shown.as_ref().is_some_and(|shown| shown != romaji))
            .chain(self.title_synonyms.iter().cloned())
            .collect();
        Detail {
            background: text(self.background.clone()),
            trailers: self
                .trailer
                .youtube_id()
                .map(|youtube_id| Trailer {
                    title: "Trailer".into(),
                    youtube_id,
                    kind: Some("Trailer".into()),
                })
                .into_iter()
                .collect(),
            also_known_as,
            studios: names(&self.studios),
            producers: names(&self.producers),
            source: text(self.source.clone()),
            broadcast: text(self.broadcast.string.clone()).filter(|slot| slot != "Unknown"),
            runtime_minutes: self.duration.as_deref().and_then(minutes),
            rank: self.rank.filter(|rank| *rank > 0),
            popularity_rank: self.popularity.filter(|rank| *rank > 0),
            members: self.members,
            favorites: self.favorites,
            ..Detail::default()
        }
    }
}

/// Reads "24 min per ep" and "1 hr 57 min".
fn minutes(duration: &str) -> Option<i64> {
    let words: Vec<&str> = duration.split_whitespace().collect();
    let amount = |unit: &str| {
        words
            .windows(2)
            .find(|pair| pair[1].starts_with(unit))
            .and_then(|pair| pair[0].parse::<i64>().ok())
    };
    let total = amount("hr").unwrap_or(0) * 60 + amount("min").unwrap_or(0);
    (total > 0).then_some(total)
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Statistics {
    watching: i64,
    completed: i64,
    on_hold: i64,
    dropped: i64,
    plan_to_watch: i64,
}

impl From<Statistics> for Audience {
    fn from(statistics: Statistics) -> Self {
        Self {
            watching: statistics.watching,
            completed: statistics.completed,
            on_hold: statistics.on_hold,
            dropped: statistics.dropped,
            planned: statistics.plan_to_watch,
        }
    }
}

#[derive(Default, Deserialize)]
struct Videos {
    #[serde(default, deserialize_with = "lenient_list")]
    promo: Vec<Promo>,
    #[serde(default, deserialize_with = "lenient_list")]
    music_videos: Vec<MusicVideo>,
}

#[derive(Deserialize)]
struct Promo {
    title: Option<String>,
    trailer: Video,
}

#[derive(Deserialize)]
struct MusicVideo {
    title: Option<String>,
    video: Video,
}

impl Videos {
    fn trailers(&self, name: &str) -> Vec<Trailer> {
        let trailer = |video: &Video, title: &Option<String>, kind: &str| {
            Some(Trailer {
                title: text(title.clone()).unwrap_or_else(|| name.to_owned()),
                youtube_id: video.youtube_id()?,
                kind: Some(kind.into()),
            })
        };
        let promos =
            self.promo.iter().filter_map(|promo| trailer(&promo.trailer, &promo.title, "Trailer"));
        let music = self
            .music_videos
            .iter()
            .filter_map(|music| trailer(&music.video, &music.title, "Music video"));
        promos.chain(music).collect()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::domain::media::Origin;

    fn anime(extra: serde_json::Value) -> Anime {
        let mut value = json!({
            "mal_id": 52991, "url": "https://myanimelist.net/anime/52991",
            "images": { "jpg": { "image_url": "https://img/s.jpg", "large_image_url": "https://img/l.jpg" } },
            "trailer": { "youtube_id": null, "embed_url": "https://www.youtube-nocookie.com/embed/ZEkwCGJ3o7M?autoplay=1" },
            "title": "Sousou no Frieren", "title_english": "Frieren", "title_japanese": "葬送のフリーレン",
            "title_synonyms": ["Frieren at the Funeral"], "type": "TV", "source": "Manga", "episodes": 28,
            "status": "Finished Airing",
            "aired": { "from": "2023-09-29T00:00:00+00:00", "to": "2024-03-22T00:00:00+00:00" },
            "duration": "24 min per ep", "rating": "PG-13", "score": 9.27, "scored_by": 700_000,
            "synopsis": "  A mage.  ", "background": null,
            "broadcast": { "day": "Fridays", "time": "23:00", "timezone": "Asia/Tokyo", "string": "Fridays at 23:00 (JST)" },
            "studios": [{ "name": "Madhouse" }], "producers": [{ "name": "Aniplex" }], "licensors": null,
            "genres": [{ "name": "Adventure" }], "themes": [], "demographics": [{ "name": "Shounen" }],
        });
        let (target, extra) = (value.as_object_mut().unwrap(), extra.as_object().unwrap().clone());
        target.extend(extra);
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn a_full_record_becomes_a_title_and_its_details() {
        let anime = anime(json!({}));
        let title = anime.title().unwrap();
        assert_eq!((title.external_id, title.title.as_str()), (52991, "Frieren"));
        assert_eq!(title.original_title.as_deref(), Some("葬送のフリーレン"));
        assert_eq!(title.image_url.as_deref(), Some("https://img/l.jpg"));
        assert_eq!(title.released_on.as_deref(), Some("2023-09-29"));
        assert_eq!(title.category, Category::Series);
        assert_eq!(title.meta.synopsis.as_deref(), Some("A mage."));
        assert_eq!(title.meta.credits, Some(vec!["Madhouse".to_owned()]));
        assert_eq!(title.meta.origin, None);

        let detail = anime.detail();
        assert_eq!(detail.also_known_as, ["Sousou no Frieren", "Frieren at the Funeral"]);
        assert_eq!(detail.runtime_minutes, Some(24));
        assert_eq!(detail.trailers[0].youtube_id, "ZEkwCGJ3o7M");
    }

    #[test]
    fn sparse_records_are_accepted_or_left_out() {
        let sparse: Anime = serde_json::from_value(
            json!({ "mal_id": 7, "title": "Seven", "images": null, "aired": null }),
        )
        .unwrap();
        let title = sparse.title().unwrap();
        assert_eq!((title.released_on, title.meta.score), (None, None));
        let nameless: Anime = serde_json::from_value(json!({ "mal_id": 8, "title": " " })).unwrap();
        assert!(nameless.title().is_none());
        assert_eq!(anime(json!({ "type": "Movie" })).title().unwrap().category, Category::AnimeMovie);
        let donghua = anime(json!({ "title_japanese": "仙逆", "licensors": [{ "name": "bilibili" }] }));
        assert_eq!(donghua.title().unwrap().meta.origin, Some(Origin::Chinese));
    }

    #[test]
    fn durations_and_videos_are_read() {
        assert_eq!(minutes("1 hr 57 min"), Some(117));
        assert_eq!(minutes("2 hr"), Some(120));
        assert_eq!(minutes("Unknown"), None);
        let videos: Videos = serde_json::from_value(json!({
            "promo": [{ "title": "PV 1", "trailer": { "youtube_id": "aaa" } }, { "title": "Broken" }],
            "music_videos": [{ "title": null, "video": { "url": "https://www.youtube.com/watch?v=bbb" } }],
        }))
        .unwrap();
        let trailers = videos.trailers("Frieren");
        assert_eq!(
            trailers.iter().map(|trailer| trailer.youtube_id.as_str()).collect::<Vec<_>>(),
            ["aaa", "bbb"]
        );
        assert_eq!(trailers[1].title, "Frieren");
    }
}
