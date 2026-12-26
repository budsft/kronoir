//! TV and movies from TMDB.

use std::{collections::HashSet, pin::pin, time::Duration};

use futures_util::{StreamExt, stream};
use reqwest::RequestBuilder;
use serde::{Deserialize, Serialize};

use super::{
    gate::{Lane, Limits},
    transport::{ProviderError, Transport, lenient_list, or_default, text},
};
use crate::{
    clock::iso_date,
    details::{Detail, Season, Trailer},
    domain::media::{Category, Media, Period},
    titles::Title,
};

const MISSING_TOKEN: &str = "TV and movies need a TMDB_ACCESS_TOKEN on the server";
/// Most movies kept for one month.
const MOVIES: usize = 60;
/// Most shows of one month and category that are checked for a premiere. Of
/// those that return, only about one in four starts a season.
const NEW_SHOWS: usize = 200;
const RETURNING_SHOWS: usize = 300;
const MAX_PAGES: u32 = 20;
/// How many pages of a list are read at the same time.
const PARALLEL: usize = 5;
const SEARCH_LIMIT: usize = 20;
const MAX_TRAILERS: usize = 8;

const ANIMATION: i64 = 16;
const DOCUMENTARY: i64 = 99;
/// News, reality, soaps and talk. They have episodes all year, so they would
/// crowd out the series that return with a season.
const ALWAYS_ON: [i64; 4] = [10763, 10764, 10766, 10767];

pub struct Tmdb {
    transport: Transport,
    base: String,
    token: Option<String>,
}

/// Where titles come from. Empty lists mean anywhere.
#[derive(Debug, Clone, Copy)]
pub struct Locale<'a> {
    pub countries: &'a [String],
    pub languages: &'a [String],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct LocaleOption {
    pub code: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct LocaleOptions {
    pub countries: Vec<LocaleOption>,
    pub languages: Vec<LocaleOption>,
}

impl Tmdb {
    pub fn new(http: reqwest::Client, base: String, token: Option<String>) -> Self {
        // TMDB stops clients at about 40 requests a second.
        let limits = Limits { spacing: Duration::from_millis(33), per_minute: None, open: 10 };
        Self { transport: Transport::new("TMDB", http, limits, Duration::from_secs(10)), base, token }
    }

    /// Which key is needed first, if it is not set.
    pub fn missing(&self) -> Option<&'static str> {
        self.token.is_none().then_some(MISSING_TOKEN)
    }

    fn get(&self, path: &str) -> Result<RequestBuilder, ProviderError> {
        let token = self.token.as_ref().ok_or(ProviderError::NotConfigured(MISSING_TOKEN))?;
        Ok(self.transport.http.get(format!("{}{path}", self.base)).bearer_auth(token))
    }

    async fn json<T: serde::de::DeserializeOwned>(
        &self,
        lane: Lane,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<T, ProviderError> {
        let request = self.get(path)?.query(query);
        self.transport.json(lane, || request.try_clone().expect("the request has no body")).await
    }

    /// The month's most popular movies.
    pub async fn movies(
        &self,
        lane: Lane,
        period: Period,
        locale: Locale<'_>,
    ) -> Result<Vec<Title>, ProviderError> {
        let query = vec![
            ("primary_release_date.gte", first_day(period)),
            ("primary_release_date.lte", last_day(period)),
        ];
        let movies = self.discover(lane, Media::Movie, query, locale, MOVIES).await?;
        Ok(movies.into_iter().map(|movie| movie.title).collect())
    }

    /// Shows of one category that may start a season in the month, most
    /// popular first.
    ///
    /// TMDB finds shows by the date of their first episode or of any episode,
    /// not by the start of a season. New shows are asked for separately, because
    /// few of them are as popular as those that have been running for years.
    pub async fn shows(
        &self,
        lane: Lane,
        period: Period,
        category: Category,
        locale: Locale<'_>,
    ) -> Result<Vec<Title>, ProviderError> {
        // Miniseries and scripted; news, reality, talk shows and videos.
        let kind = match category {
            Category::TvDocumentary => ("with_genres", DOCUMENTARY.to_string()),
            Category::TvSeries => ("with_type", "2|4".to_owned()),
            _ => ("with_type", "1|3|5|6".to_owned()),
        };
        let mut hidden =
            if category == Category::TvDocumentary { Vec::new() } else { vec![DOCUMENTARY] };
        let new = vec![
            kind.clone(),
            ("without_genres", genre_list(&hidden)),
            ("first_air_date.gte", first_day(period)),
            ("first_air_date.lte", last_day(period)),
        ];
        if category == Category::TvSeries {
            hidden.extend(ALWAYS_ON);
        }
        let returning = vec![
            kind,
            ("without_genres", genre_list(&hidden)),
            ("air_date.gte", first_day(period)),
            ("air_date.lte", last_day(period)),
        ];
        let (mut shows, returning) = tokio::try_join!(
            self.discover(lane, Media::Tv, new, locale, NEW_SHOWS),
            self.discover(lane, Media::Tv, returning, locale, RETURNING_SHOWS),
        )?;
        let new: HashSet<i64> = shows.iter().map(|show| show.title.external_id).collect();
        shows.extend(returning.into_iter().filter(|show| !new.contains(&show.title.external_id)));
        shows.sort_by(|left, right| right.popularity.total_cmp(&left.popularity));
        Ok(shows.into_iter().map(|show| Title { category, ..show.title }).collect())
    }

    /// The most popular titles that match a query, up to a limit.
    async fn discover(
        &self,
        lane: Lane,
        media: Media,
        mut query: Vec<(&'static str, String)>,
        locale: Locale<'_>,
        limit: usize,
    ) -> Result<Vec<Listed>, ProviderError> {
        query.retain(|(_, value)| !value.is_empty());
        query.push(("sort_by", "popularity.desc".to_owned()));
        query.push(("include_adult", "false".to_owned()));
        query.push(("language", "en-US".to_owned()));
        if !locale.countries.is_empty() {
            query.push(("with_origin_country", locale.countries.join("|")));
        }
        if !locale.languages.is_empty() {
            query.push(("with_original_language", locale.languages.join("|")));
        }
        let path = if media == Media::Movie { "/discover/movie" } else { "/discover/tv" };
        let page = |number: u32| {
            let mut query = query.clone();
            query.push(("page", number.to_string()));
            async move { self.json::<Results>(lane, path, &query).await }
        };

        let first = page(1).await?;
        let pages = first.total_pages.unwrap_or(1).min(MAX_PAGES);
        let others = stream::iter(2..=pages).map(page).buffered(PARALLEL);
        let mut results = pin!(stream::once(async { Ok(first) }).chain(others));
        let mut seen = HashSet::new();
        let mut titles = Vec::new();
        while let Some(results) = results.next().await {
            for item in results?.results {
                let Some(title) = item.title(media) else { continue };
                if item.is_excluded(media) || !seen.insert(item.id) {
                    continue;
                }
                titles.push(Listed { title, popularity: item.popularity.unwrap_or(0.0) });
                if titles.len() == limit {
                    return Ok(titles);
                }
            }
        }
        Ok(titles)
    }

    pub async fn search(
        &self,
        lane: Lane,
        media: Media,
        query: &str,
    ) -> Result<Vec<Title>, ProviderError> {
        let path = if media == Media::Movie { "/search/movie" } else { "/search/tv" };
        let query = [
            ("query", query.to_owned()),
            ("include_adult", "false".to_owned()),
            ("language", "en-US".to_owned()),
        ];
        let results: Results = self.json(lane, path, &query).await?;
        Ok(results
            .results
            .iter()
            .filter(|item| !item.is_excluded(media))
            .filter_map(|item| item.title(media))
            .take(SEARCH_LIMIT)
            .collect())
    }

    pub async fn detail(
        &self,
        lane: Lane,
        media: Media,
        id: i64,
    ) -> Result<(Title, Detail), ProviderError> {
        let (path, extras) = if media == Media::Movie {
            (format!("/movie/{id}"), "videos,credits,release_dates,external_ids")
        } else {
            (format!("/tv/{id}"), "videos,content_ratings,external_ids")
        };
        let query = [("append_to_response", extras.to_owned()), ("language", "en-US".to_owned())];
        let item: Item = self.json(lane, &path, &query).await?;
        let title = item.title(media).ok_or(ProviderError::Unreadable("TMDB"))?;
        Ok((title, item.detail(media)))
    }

    /// Every country and language a shelf can be narrowed to.
    pub async fn locales(&self, lane: Lane) -> Result<LocaleOptions, ProviderError> {
        #[derive(Deserialize)]
        struct Country {
            iso_3166_1: String,
            english_name: String,
        }
        #[derive(Deserialize)]
        struct Language {
            iso_639_1: String,
            english_name: String,
            #[serde(default)]
            name: String,
        }
        let query = [("language", "en-US".to_owned())];
        let (countries, languages) = tokio::try_join!(
            self.json::<Vec<Country>>(lane, "/configuration/countries", &query),
            self.json::<Vec<Language>>(lane, "/configuration/languages", &[]),
        )?;
        let mut options = LocaleOptions {
            countries: countries
                .into_iter()
                .map(|country| LocaleOption { code: country.iso_3166_1, label: country.english_name })
                .collect(),
            languages: languages
                .into_iter()
                .map(|language| {
                    let distinct = !language.name.is_empty() && language.name != language.english_name;
                    let label = if distinct {
                        format!("{} ({})", language.english_name, language.name)
                    } else {
                        language.english_name
                    };
                    LocaleOption { code: language.iso_639_1, label }
                })
                .collect(),
        };
        for list in [&mut options.countries, &mut options.languages] {
            list.retain(|option| option.code.len() == 2 && !option.label.is_empty());
            list.sort_by(|left, right| left.label.cmp(&right.label));
        }
        Ok(options)
    }
}

/// A title from a list.
struct Listed {
    title: Title,
    popularity: f64,
}

fn first_day(period: Period) -> String {
    period.bounds().0.to_string()
}

fn last_day(period: Period) -> String {
    let (_, end) = period.bounds();
    end.yesterday().unwrap_or(end).to_string()
}

fn genre_list(ids: &[i64]) -> String {
    ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",")
}

#[derive(Deserialize)]
struct Results {
    #[serde(default, deserialize_with = "lenient_list")]
    results: Vec<Item>,
    total_pages: Option<u32>,
}

#[derive(Deserialize)]
#[serde(bound = "")]
struct ListOf<T: serde::de::DeserializeOwned> {
    #[serde(default, deserialize_with = "lenient_list")]
    results: Vec<T>,
}

impl<T: serde::de::DeserializeOwned> Default for ListOf<T> {
    fn default() -> Self {
        Self { results: Vec::new() }
    }
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
struct Genre {
    id: i64,
    name: String,
}

#[derive(Deserialize)]
struct Country {
    iso_3166_1: String,
}

#[derive(Deserialize)]
struct Language {
    english_name: Option<String>,
    name: Option<String>,
}

#[derive(Deserialize)]
struct Crew {
    job: String,
    name: String,
}

#[derive(Default, Deserialize)]
struct Credits {
    #[serde(default, deserialize_with = "lenient_list")]
    crew: Vec<Crew>,
}

#[derive(Default, Deserialize)]
struct ExternalIds {
    imdb_id: Option<String>,
    tvdb_id: Option<i64>,
}

#[derive(Deserialize)]
struct Video {
    key: String,
    name: String,
    site: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    official: bool,
}

#[derive(Deserialize)]
struct SeasonItem {
    season_number: i64,
    air_date: Option<String>,
}

#[derive(Deserialize)]
struct Episode {
    air_date: Option<String>,
    runtime: Option<i64>,
}

#[derive(Deserialize)]
struct ContentRating {
    iso_3166_1: String,
    rating: String,
}

#[derive(Deserialize)]
struct ReleaseDates {
    iso_3166_1: String,
    #[serde(default, deserialize_with = "lenient_list")]
    release_dates: Vec<Certification>,
}

#[derive(Deserialize)]
struct Certification {
    #[serde(default)]
    certification: String,
}

/// A movie or show, from a list or in full. Movies say "title" where shows
/// say "name".
#[derive(Deserialize)]
struct Item {
    id: i64,
    #[serde(alias = "name")]
    title: Option<String>,
    #[serde(alias = "original_name")]
    original_title: Option<String>,
    #[serde(alias = "first_air_date")]
    release_date: Option<String>,
    poster_path: Option<String>,
    overview: Option<String>,
    original_language: Option<String>,
    vote_average: Option<f64>,
    vote_count: Option<i64>,
    popularity: Option<f64>,
    #[serde(default, deserialize_with = "or_default")]
    genre_ids: Vec<i64>,

    #[serde(default, deserialize_with = "lenient_list")]
    genres: Vec<Genre>,
    status: Option<String>,
    tagline: Option<String>,
    imdb_id: Option<String>,
    #[serde(default, deserialize_with = "or_default")]
    external_ids: ExternalIds,
    #[serde(default, deserialize_with = "or_default")]
    videos: ListOf<Video>,
    #[serde(default, deserialize_with = "lenient_list")]
    production_companies: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    production_countries: Vec<Country>,
    #[serde(default, deserialize_with = "lenient_list")]
    spoken_languages: Vec<Language>,

    // Movies.
    runtime: Option<i64>,
    budget: Option<i64>,
    revenue: Option<i64>,
    belongs_to_collection: Option<Named>,
    #[serde(default, deserialize_with = "or_default")]
    credits: Credits,
    #[serde(default, deserialize_with = "or_default")]
    release_dates: ListOf<ReleaseDates>,

    // Shows.
    #[serde(rename = "type")]
    show_type: Option<String>,
    last_air_date: Option<String>,
    next_episode_to_air: Option<Episode>,
    last_episode_to_air: Option<Episode>,
    number_of_episodes: Option<i64>,
    number_of_seasons: Option<i64>,
    #[serde(default, deserialize_with = "or_default")]
    episode_run_time: Vec<i64>,
    #[serde(default, deserialize_with = "lenient_list")]
    networks: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    created_by: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    origin_country: Vec<String>,
    #[serde(default, deserialize_with = "or_default")]
    content_ratings: ListOf<ContentRating>,
    #[serde(default, deserialize_with = "lenient_list")]
    seasons: Vec<SeasonItem>,
}

fn names(list: &[Named]) -> Vec<String> {
    list.iter().map(|entry| entry.name.clone()).collect()
}

fn image(path: &Option<String>, size: &str) -> Option<String> {
    let path = path.as_deref().filter(|path| path.starts_with('/'))?;
    Some(format!("https://image.tmdb.org/t/p/{size}{path}"))
}

fn positive(value: Option<i64>) -> Option<i64> {
    value.filter(|value| *value > 0)
}

fn genre_name(id: i64) -> Option<&'static str> {
    Some(match id {
        12 => "Adventure",
        14 => "Fantasy",
        16 => "Animation",
        18 => "Drama",
        27 => "Horror",
        28 => "Action",
        35 => "Comedy",
        36 => "History",
        37 => "Western",
        53 => "Thriller",
        80 => "Crime",
        99 => "Documentary",
        878 => "Science Fiction",
        9648 => "Mystery",
        10402 => "Music",
        10749 => "Romance",
        10751 => "Family",
        10752 => "War",
        10759 => "Action & Adventure",
        10762 => "Kids",
        10763 => "News",
        10764 => "Reality",
        10765 => "Sci-Fi & Fantasy",
        10766 => "Soap",
        10767 => "Talk",
        10768 => "War & Politics",
        10770 => "TV Movie",
        _ => return None,
    })
}

impl Item {
    fn has_genre(&self, id: i64) -> bool {
        self.genre_ids.contains(&id) || self.genres.iter().any(|genre| genre.id == id)
    }

    /// Animation from Japan belongs on the anime shelf. TMDB's other foreign
    /// animation is mostly dubbed children's programmes.
    fn is_excluded(&self, media: Media) -> bool {
        let language = self.original_language.as_deref();
        self.has_genre(ANIMATION)
            && if media == Media::Movie { language == Some("ja") } else { language != Some("en") }
    }

    fn category(&self, media: Media) -> Category {
        if media == Media::Movie {
            return Category::Movie;
        }
        if self.has_genre(DOCUMENTARY) {
            return Category::TvDocumentary;
        }
        match self.show_type.as_deref() {
            Some("Documentary") => Category::TvDocumentary,
            Some("Scripted" | "Miniseries") => Category::TvSeries,
            Some(_) => Category::TvOther,
            // Lists have no type, but news, reality and talk are genres too.
            None if [10763, 10764, 10767].iter().any(|genre| self.has_genre(*genre)) => {
                Category::TvOther
            }
            None => Category::TvSeries,
        }
    }

    fn title(&self, media: Media) -> Option<Title> {
        let name = text(self.title.clone())?;
        if self.id <= 0 {
            return None;
        }
        let kind = if media == Media::Movie { "movie" } else { "tv" };
        let mut title = Title::new(media, self.id, name, self.category(media));
        title.original_title = text(self.original_title.clone());
        title.image_url = image(&self.poster_path, "w500");
        title.source_url = Some(format!("https://www.themoviedb.org/{kind}/{}", self.id));
        title.format = match self.show_type.as_deref() {
            _ if media == Media::Movie => Some("Movie".into()),
            // TMDB's word for a show that is neither reality, news nor talk.
            Some("Scripted") => Some("Series".into()),
            _ => text(self.show_type.clone()),
        };
        title.released_on = self.release_date.as_deref().and_then(iso_date);
        title.ended_on = self.last_air_date.as_deref().and_then(iso_date);
        title.airing_status = text(self.status.clone());
        title.episodes = positive(self.number_of_episodes);
        title.meta.votes = positive(self.vote_count);
        title.meta.score = title.meta.votes.and(self.vote_average).filter(|score| *score > 0.0);
        title.meta.synopsis = text(self.overview.clone());
        title.meta.genres = if self.genres.is_empty() {
            self.genre_ids.iter().filter_map(|id| genre_name(*id)).map(str::to_owned).collect()
        } else {
            self.genres.iter().map(|genre| genre.name.clone()).collect()
        };
        title.meta.imdb_id = [&self.imdb_id, &self.external_ids.imdb_id]
            .into_iter()
            .flatten()
            .find(|id| is_imdb_id(id))
            .cloned();
        title.meta.tvdb_id = positive(self.external_ids.tvdb_id);
        title.meta.next_on =
            self.next_episode_to_air.as_ref().and_then(|episode| iso_date(episode.air_date.as_deref()?));
        let credits = if media == Media::Movie { self.directors() } else { names(&self.networks) };
        title.meta.credits = (!credits.is_empty()).then_some(credits);
        Some(title)
    }

    fn directors(&self) -> Vec<String> {
        let mut directors: Vec<String> = Vec::new();
        for crew in self.credits.crew.iter().filter(|crew| crew.job == "Director") {
            if !directors.contains(&crew.name) {
                directors.push(crew.name.clone());
            }
        }
        directors
    }

    fn certification(&self, media: Media) -> Option<String> {
        if media == Media::Movie {
            let american = self.release_dates.results.iter().find(|entry| entry.iso_3166_1 == "US")?;
            american
                .release_dates
                .iter()
                .map(|release| release.certification.trim())
                .find(|certification| !certification.is_empty())
                .map(str::to_owned)
        } else {
            let ratings = &self.content_ratings.results;
            let rating = ratings.iter().find(|rating| rating.iso_3166_1 == "US").or(ratings.first())?;
            text(Some(rating.rating.clone()))
        }
    }

    fn trailers(&self) -> Vec<Trailer> {
        let mut videos: Vec<&Video> = self
            .videos
            .results
            .iter()
            .filter(|video| {
                video.site == "YouTube" && matches!(video.kind.as_str(), "Trailer" | "Teaser")
            })
            .collect();
        videos.sort_by_key(|video| (!video.official, video.kind != "Trailer"));
        videos
            .into_iter()
            .take(MAX_TRAILERS)
            .map(|video| Trailer {
                title: video.name.clone(),
                youtube_id: video.key.clone(),
                kind: Some(video.kind.clone()),
            })
            .collect()
    }

    fn detail(&self, media: Media) -> Detail {
        let mut seasons: Vec<Season> = self
            .seasons
            .iter()
            // Season 0 holds specials.
            .filter(|season| season.season_number > 0)
            .filter_map(|season| {
                let released_on = iso_date(season.air_date.as_deref()?)?;
                Some(Season { number: season.season_number, released_on })
            })
            .collect();
        seasons.sort_by_key(|season| season.number);
        let episode_runtime = self.last_episode_to_air.as_ref().and_then(|episode| episode.runtime);
        Detail {
            tagline: text(self.tagline.clone()),
            trailers: self.trailers(),
            studios: names(&self.production_companies),
            networks: names(&self.networks),
            creators: names(&self.created_by),
            directors: self.directors(),
            runtime_minutes: positive(
                self.runtime.or_else(|| self.episode_run_time.first().copied()).or(episode_runtime),
            ),
            certification: self.certification(media),
            collection: self.belongs_to_collection.as_ref().map(|collection| collection.name.clone()),
            countries: if self.origin_country.is_empty() {
                self.production_countries.iter().map(|country| country.iso_3166_1.clone()).collect()
            } else {
                self.origin_country.clone()
            },
            languages: self
                .spoken_languages
                .iter()
                .filter_map(|language| {
                    text(language.english_name.clone()).or_else(|| text(language.name.clone()))
                })
                .collect(),
            budget: positive(self.budget),
            revenue: positive(self.revenue),
            season_count: positive(self.number_of_seasons),
            seasons,
            ..Detail::default()
        }
    }
}

fn is_imdb_id(id: &str) -> bool {
    id.strip_prefix("tt").is_some_and(|digits| {
        (7..=10).contains(&digits.len()) && digits.bytes().all(|byte| byte.is_ascii_digit())
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn item(value: serde_json::Value) -> Item {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn a_show_in_full() {
        let show = item(json!({
            "id": 1396, "name": "Breaking Bad", "original_name": "Breaking Bad", "first_air_date": "2008-01-20",
            "last_air_date": "2013-09-29", "status": "Ended", "type": "Scripted", "poster_path": "/p.jpg",
            "original_language": "en", "vote_average": 8.9, "vote_count": 14000, "overview": "Chemistry.",
            "genres": [{ "id": 18, "name": "Drama" }], "episode_run_time": [], "number_of_episodes": 62,
            "number_of_seasons": 5, "last_episode_to_air": { "air_date": "2013-09-29", "runtime": 56 },
            "next_episode_to_air": null, "origin_country": ["US"], "networks": [{ "name": "AMC" }],
            "created_by": [{ "name": "Vince Gilligan" }], "external_ids": { "imdb_id": "tt0903747", "tvdb_id": 81189 },
            "content_ratings": { "results": [{ "iso_3166_1": "DE", "rating": "16" }, { "iso_3166_1": "US", "rating": "TV-MA" }] },
            "seasons": [
                { "season_number": 0, "air_date": "2009-02-17" }, { "season_number": 2, "air_date": "2009-03-08" },
                { "season_number": 1, "air_date": "2008-01-20" }, { "season_number": 9, "air_date": null },
            ],
            "videos": { "results": [
                { "key": "tease", "name": "Teaser", "site": "YouTube", "type": "Teaser", "official": true },
                { "key": "main", "name": "Trailer", "site": "YouTube", "type": "Trailer", "official": true },
                { "key": "fan", "name": "Fan cut", "site": "YouTube", "type": "Trailer" },
                { "key": "clip", "name": "Clip", "site": "Vimeo", "type": "Trailer" },
            ] },
        }));
        let title = show.title(Media::Tv).unwrap();
        assert_eq!((title.category, title.episodes), (Category::TvSeries, Some(62)));
        assert_eq!(title.format.as_deref(), Some("Series"));
        assert_eq!(title.ended_on.as_deref(), Some("2013-09-29"));
        assert_eq!(
            (title.meta.imdb_id.as_deref(), title.meta.tvdb_id),
            (Some("tt0903747"), Some(81189))
        );
        assert_eq!(title.meta.credits, Some(vec!["AMC".to_owned()]));
        assert_eq!(title.image_url.as_deref(), Some("https://image.tmdb.org/t/p/w500/p.jpg"));
        let detail = show.detail(Media::Tv);
        assert_eq!(detail.seasons.iter().map(|season| season.number).collect::<Vec<_>>(), [1, 2]);
        assert_eq!((detail.runtime_minutes, detail.certification.as_deref()), (Some(56), Some("TV-MA")));
        let order: Vec<_> = detail.trailers.iter().map(|trailer| trailer.youtube_id.as_str()).collect();
        assert_eq!(order, ["main", "tease", "fan"]);
    }

    #[test]
    fn a_movie_in_full_and_from_a_list() {
        let movie = item(json!({
            "id": 27205, "title": "Inception", "original_title": "Inception", "release_date": "2010-07-15",
            "imdb_id": "tt1375666", "runtime": 148, "budget": 160000000, "revenue": 0, "status": "Released",
            "genres": [{ "id": 878, "name": "Science Fiction" }], "vote_average": 8.4, "vote_count": 36000,
            "production_countries": [{ "iso_3166_1": "GB" }], "belongs_to_collection": null,
            "credits": { "crew": [{ "job": "Director", "name": "Christopher Nolan" }, { "job": "Writer", "name": "X" }] },
            "release_dates": { "results": [{ "iso_3166_1": "US", "release_dates": [{ "certification": "" }, { "certification": "PG-13" }] }] },
        }));
        let detail = movie.detail(Media::Movie);
        assert_eq!(
            movie.title(Media::Movie).unwrap().meta.credits,
            Some(vec!["Christopher Nolan".to_owned()])
        );
        assert_eq!((detail.budget, detail.revenue), (Some(160_000_000), None));
        assert_eq!(
            (detail.certification.as_deref(), detail.countries),
            (Some("PG-13"), vec!["GB".to_owned()])
        );

        let listed = item(
            json!({ "id": 9, "title": "Nine", "release_date": "", "genre_ids": [28, 1], "vote_average": 0.0, "vote_count": 0 }),
        );
        let title = listed.title(Media::Movie).unwrap();
        assert_eq!((title.released_on, title.meta.score), (None, None));
        assert_eq!(title.meta.genres, ["Action"]);
        assert_eq!(title.meta.credits, None);
    }

    #[test]
    fn foreign_animation_is_left_to_the_anime_shelf() {
        let animated = |language: &str| {
            item(json!({ "id": 1, "title": "A", "genre_ids": [16], "original_language": language }))
        };
        assert!(animated("ja").is_excluded(Media::Movie) && !animated("fr").is_excluded(Media::Movie));
        assert!(animated("fr").is_excluded(Media::Tv) && !animated("en").is_excluded(Media::Tv));
        let drama = item(json!({ "id": 1, "name": "A", "genre_ids": [18], "original_language": "ja" }));
        assert!(!drama.is_excluded(Media::Tv));
    }

    #[test]
    fn show_categories_follow_type_then_genre() {
        let category = |value| item(value).category(Media::Tv);
        assert_eq!(category(json!({ "id": 1, "type": "Reality" })), Category::TvOther);
        assert_eq!(
            category(
                json!({ "id": 1, "type": "Scripted", "genres": [{ "id": 99, "name": "Documentary" }] })
            ),
            Category::TvDocumentary
        );
        assert_eq!(category(json!({ "id": 1, "genre_ids": [10767] })), Category::TvOther);
        assert_eq!(category(json!({ "id": 1, "genre_ids": [18] })), Category::TvSeries);
        assert!(is_imdb_id("tt0903747") && !is_imdb_id("tt1") && !is_imdb_id("nm0903747"));
    }
}
