//! Games from IGDB.

use std::{
    cmp::Ordering,
    collections::{HashMap, HashSet},
    time::Duration,
};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use tokio::{sync::Mutex, time::Instant};

use super::{
    gate::{Lane, Limits},
    transport::{ProviderError, Transport, lenient_list, or_default, text, web_address},
};
use crate::{
    catalog::GAMES_PER_DAY,
    clock::date_from_seconds,
    details::{Detail, Trailer},
    domain::media::{Category, Media, Period},
    titles::Title,
};

const MISSING_KEYS: &str = "Games need IGDB_CLIENT_ID and IGDB_CLIENT_SECRET on the server";
/// Games to ask the details of at once.
pub const BATCH: usize = 100;
/// IGDB's maximum per request.
const PAGE_SIZE: usize = 500;
/// Most queries in one multi-query.
const QUERIES: usize = 10;
const POPULARITY_CHUNK: usize = 250;
const SEARCH_LIMIT: usize = 25;

const LIST_FIELDS: &str = "id,name,slug,url,first_release_date,release_dates.date,release_dates.d,\
    release_dates.date_format.format,cover.image_id,total_rating,total_rating_count,platforms.name,\
    game_type.type,version_parent,external_games.external_game_source.name,external_games.name,external_games.uid";

const DETAIL_FIELDS: &str = "id,name,slug,url,summary,storyline,first_release_date,cover.image_id,\
    total_rating,total_rating_count,genres.name,themes.name,game_modes.name,\
    player_perspectives.name,platforms.name,game_type.type,version_parent,videos.name,videos.video_id,\
    external_games.external_game_source.name,external_games.name,external_games.uid,\
    involved_companies.developer,involved_companies.publisher,involved_companies.company.name";

struct Token {
    value: String,
    expires: Instant,
}

pub struct Igdb {
    transport: Transport,
    base: String,
    token_url: String,
    credentials: Option<(String, String)>,
    token: Mutex<Option<Token>>,
}

impl Igdb {
    pub fn new(
        http: reqwest::Client,
        base: String,
        token_url: String,
        credentials: Option<(String, String)>,
    ) -> Self {
        let limits = Limits { spacing: Duration::from_millis(250), per_minute: None, open: 8 };
        Self {
            transport: Transport::new("IGDB", http, limits, Duration::from_secs(12)),
            base,
            token_url,
            credentials,
            token: Mutex::new(None),
        }
    }

    /// Which key is needed first, if it is not set.
    pub fn missing(&self) -> Option<&'static str> {
        self.credentials.is_none().then_some(MISSING_KEYS)
    }

    /// One token serves everyone until it runs out; the lock makes sure that
    /// only one request asks for the next.
    async fn token(&self) -> Result<String, ProviderError> {
        #[derive(Deserialize)]
        struct Granted {
            access_token: String,
            expires_in: u64,
        }
        let (id, secret) =
            self.credentials.as_ref().ok_or(ProviderError::NotConfigured(MISSING_KEYS))?;
        let mut token = self.token.lock().await;
        if let Some(token) = token.as_ref().filter(|token| token.expires > Instant::now()) {
            return Ok(token.value.clone());
        }
        let form = [
            ("client_id", id.as_str()),
            ("client_secret", secret),
            ("grant_type", "client_credentials"),
        ];
        let answer = self
            .transport
            .http
            .post(&self.token_url)
            .query(&form)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|_| ProviderError::Unavailable("Twitch, which signs in to IGDB,"))?;
        if !answer.status().is_success() {
            return Err(ProviderError::Refused {
                provider: "Twitch, which signs in to IGDB,",
                status: answer.status().as_u16(),
            });
        }
        let granted: Granted = answer.json().await.map_err(|_| ProviderError::Unreadable("Twitch"))?;
        let lifetime = Duration::from_secs(granted.expires_in.saturating_sub(60).max(60));
        *token = Some(Token { value: granted.access_token.clone(), expires: Instant::now() + lifetime });
        Ok(granted.access_token)
    }

    async fn query<T: DeserializeOwned>(
        &self,
        lane: Lane,
        endpoint: &str,
        body: String,
    ) -> Result<T, ProviderError> {
        let client_id = self.credentials.as_ref().map(|(id, _)| id.clone()).unwrap_or_default();
        let url = format!("{}/{endpoint}", self.base);
        let mut renewed = false;
        loop {
            let token = self.token().await?;
            let result = self
                .transport
                .json(lane, || {
                    self.transport
                        .http
                        .post(&url)
                        .header("Client-ID", &client_id)
                        .bearer_auth(&token)
                        .body(body.clone())
                })
                .await;
            match result {
                // A token can be withdrawn before it runs out.
                Err(ProviderError::Refused { status: 401, .. }) if !renewed => {
                    renewed = true;
                    *self.token.lock().await = None;
                }
                result => return result,
            }
        }
    }

    /// The notable releases of a month, best first within each day and store.
    /// The position runs through the stores in turn.
    pub async fn month(
        &self,
        lane: Lane,
        period: Period,
        today: &str,
    ) -> Result<Vec<Title>, ProviderError> {
        let (start, end) = period.bounds();
        let seconds = |date: jiff::civil::Date| {
            date.to_zoned_datetime(jiff::tz::TimeZone::UTC)
                .map(|zoned| zoned.timestamp().as_second())
                .unwrap_or(0)
        };
        let mut games: Vec<Game> = Vec::new();
        for page in 0.. {
            let rows: Vec<Value> = self
                .query(
                    lane,
                    "games",
                    format!(
                        "fields {LIST_FIELDS}; where first_release_date >= {} & first_release_date < {}; \
                         sort id asc; limit {PAGE_SIZE}; offset {};",
                        seconds(start),
                        seconds(end),
                        page * PAGE_SIZE
                    ),
                )
                .await?;
            let count = rows.len();
            games.extend(rows.into_iter().filter_map(|row| serde_json::from_value(row).ok()));
            if count < PAGE_SIZE {
                break;
            }
        }
        games.retain(|game| game.is_listed() && game.has_exact_date());
        let listed: Vec<Title> = games.iter().filter_map(Game::title).collect();
        if listed.is_empty() {
            return Ok(listed);
        }
        let ids: Vec<i64> = listed.iter().map(|title| title.external_id).collect();
        let popularity = self.popularity(lane, &ids).await?;
        Ok(notable(listed, &popularity, today))
    }

    async fn popularity(&self, lane: Lane, ids: &[i64]) -> Result<Popularity, ProviderError> {
        #[derive(Deserialize)]
        struct Kind {
            id: i64,
            name: String,
            external_popularity_source: Option<Named>,
        }
        #[derive(Deserialize)]
        struct Page {
            name: String,
            #[serde(default, deserialize_with = "lenient_list")]
            result: Vec<Primitive>,
        }
        #[derive(Deserialize)]
        struct Primitive {
            game_id: i64,
            popularity_type: i64,
            value: f64,
        }

        let fields = "fields id,name,external_popularity_source.name; sort id asc; limit 500;";
        let kinds: Vec<Kind> = self.query(lane, "popularity_types", fields.into()).await?;
        let signals: HashMap<i64, Signal> = kinds
            .iter()
            .filter_map(|kind| {
                let source = kind.external_popularity_source.as_ref()?;
                Some((kind.id, Signal::parse(&source.name, &kind.name)?))
            })
            .collect();
        if signals.is_empty() {
            return Err(ProviderError::Unreadable("IGDB"));
        }
        let kinds = join(signals.keys().copied());

        let mut popularity = Popularity::new();
        let mut pending: Vec<(String, usize)> =
            ids.chunks(POPULARITY_CHUNK).map(|chunk| (join(chunk.iter().copied()), 0)).collect();
        while !pending.is_empty() {
            let batch: Vec<_> = pending.drain(..pending.len().min(QUERIES)).collect();
            let body: String = batch
                .iter()
                .enumerate()
                .map(|(index, (games, offset))| {
                    format!(
                        "query popularity_primitives \"{index}\" {{ fields game_id,value,popularity_type; \
                         where game_id = ({games}) & popularity_type = ({kinds}); sort id asc; \
                         limit {PAGE_SIZE}; offset {offset}; }}; "
                    )
                })
                .collect();
            let mut pages: Vec<Page> = self.query(lane, "multiquery", body).await?;
            for (index, (games, offset)) in batch.into_iter().enumerate() {
                let position = pages.iter().position(|page| page.name == index.to_string());
                let page = pages.swap_remove(position.ok_or(ProviderError::Unreadable("IGDB"))?);
                if page.result.len() == PAGE_SIZE {
                    pending.push((games, offset + PAGE_SIZE));
                }
                for row in page.result {
                    if let Some(signal) = signals.get(&row.popularity_type) {
                        popularity.insert((row.game_id, *signal), row.value);
                    }
                }
            }
        }
        Ok(popularity)
    }

    /// Everything about up to 500 games.
    pub async fn details(&self, lane: Lane, ids: &[i64]) -> Result<Vec<(Title, Detail)>, ProviderError> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let ids = &ids[..ids.len().min(PAGE_SIZE)];
        let body = format!(
            "fields {DETAIL_FIELDS}; where id = ({}); limit {PAGE_SIZE};",
            join(ids.iter().copied())
        );
        let rows: Vec<Value> = self.query(lane, "games", body).await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| serde_json::from_value::<Game>(row).ok())
            .filter_map(|game| Some((game.title()?, game.detail())))
            .collect())
    }

    /// The game that is an app on Steam, if IGDB knows it.
    pub async fn by_steam_app(
        &self,
        lane: Lane,
        app_id: i64,
    ) -> Result<Option<(Title, Detail)>, ProviderError> {
        // 1 is Steam. The two conditions may be met by different stores of a game,
        // so what comes back is looked at again.
        let body = format!(
            "fields {DETAIL_FIELDS}; where external_games.uid = \"{app_id}\" \
             & external_games.external_game_source = 1; limit {SEARCH_LIMIT};"
        );
        let rows: Vec<Value> = self.query(lane, "games", body).await?;
        let mut games: Vec<Game> = rows
            .into_iter()
            .filter_map(|row| serde_json::from_value::<Game>(row).ok())
            .filter(|game| game.steam_apps().any(|(id, _)| id == app_id))
            .collect();
        // The game itself goes before a bundle or an edition with the same app.
        games.sort_by_key(|game| !game.is_listed());
        Ok(games.into_iter().find_map(|game| Some((game.title()?, game.detail()))))
    }

    pub async fn search(&self, lane: Lane, query: &str) -> Result<Vec<(Title, Detail)>, ProviderError> {
        // JSON's string syntax is also the query language's.
        let text = Value::from(query);
        let body = format!(
            "fields {DETAIL_FIELDS}; search {text}; where version_parent = null; limit {SEARCH_LIMIT};"
        );
        let rows: Vec<Value> = self.query(lane, "games", body).await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| serde_json::from_value::<Game>(row).ok())
            .filter(Game::is_listed)
            .filter_map(|game| Some((game.title()?, game.detail())))
            .collect())
    }
}

fn join(ids: impl Iterator<Item = i64>) -> String {
    ids.map(|id| id.to_string()).collect::<Vec<_>>().join(",")
}

/// How much attention a game gets, by where that was counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Signal {
    SteamReviews,
    SteamWishlists,
    SteamSellers,
    SteamPlayers,
    WantToPlay,
    Playing,
    Played,
    Visits,
}

type Popularity = HashMap<(i64, Signal), f64>;

impl Signal {
    const STEAM: [Self; 4] =
        [Self::SteamReviews, Self::SteamWishlists, Self::SteamSellers, Self::SteamPlayers];
    const IGDB: [Self; 4] = [Self::WantToPlay, Self::Playing, Self::Played, Self::Visits];

    fn parse(source: &str, name: &str) -> Option<Self> {
        let name: String =
            name.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase();
        match (source.to_ascii_lowercase().as_str(), name.as_str()) {
            ("steam", "24hrpeakplayers") => Some(Self::SteamPlayers),
            ("steam", "totalreviews") => Some(Self::SteamReviews),
            ("steam", "globaltopsellers") => Some(Self::SteamSellers),
            ("steam", "mostwishlistedupcoming" | "mostwishlistupcoming") => Some(Self::SteamWishlists),
            ("igdb", "wanttoplay") => Some(Self::WantToPlay),
            ("igdb", "playing") => Some(Self::Playing),
            ("igdb", "played") => Some(Self::Played),
            ("igdb", name) if name.ends_with("visits") => Some(Self::Visits),
            _ => None,
        }
    }
}

/// Picks each store's most noticed games of every day, best first.
///
/// The signals use unrelated scales, so games are ranked within each signal
/// and then compared by their best rank: leading in one signal beats trailing
/// in several. A game without any signal is left out.
fn notable(games: Vec<Title>, popularity: &Popularity, today: &str) -> Vec<Title> {
    let mut days: HashMap<(String, Category), Vec<Title>> = HashMap::new();
    for game in games {
        let Some(date) = game.released_on.clone() else { continue };
        days.entry((date, game.category)).or_default().push(game);
    }
    let mut chosen: Vec<(String, usize, Category, Title)> = Vec::new();
    for ((date, store), games) in days {
        let signals = if store == Category::Steam { Signal::STEAM } else { Signal::IGDB };
        let value = |game: &Title, signal: Signal| {
            // Steam keeps a game on the wishlist chart after its release,
            // when that no longer says anything.
            if signal == Signal::SteamWishlists && date.as_str() <= today {
                return 0.0;
            }
            popularity.get(&(game.external_id, signal)).copied().unwrap_or(0.0)
        };
        let ranks = |game: &Title| {
            let mut ranks = signals.map(|signal| {
                let own = value(game, signal);
                if own <= 0.0 {
                    return usize::MAX;
                }
                games.iter().filter(|other| value(other, signal) > own).count()
            });
            ranks.sort_unstable();
            ranks
        };
        let mut ranked: Vec<_> = games.iter().map(|game| (ranks(game), game)).collect();
        ranked.retain(|(ranks, _)| ranks[0] != usize::MAX);
        ranked.sort_by(|(left, one), (right, other)| match left.cmp(right) {
            Ordering::Equal => one.title.cmp(&other.title),
            order => order,
        });
        for (rank, (_, game)) in ranked.into_iter().take(GAMES_PER_DAY).enumerate() {
            chosen.push((date.clone(), rank, store, game.clone()));
        }
    }
    chosen.sort_by(|left, right| (&left.0, left.1, left.2).cmp(&(&right.0, right.1, right.2)));
    chosen.into_iter().map(|(.., game)| game).collect()
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

fn names(list: &[Named]) -> Vec<String> {
    let mut seen = HashSet::new();
    list.iter().filter(|entry| seen.insert(&entry.name)).map(|entry| entry.name.clone()).collect()
}

#[derive(Deserialize)]
struct Picture {
    image_id: String,
}

fn image(picture: &Picture, size: &str) -> String {
    format!("https://images.igdb.com/igdb/image/upload/t_{size}/{}.jpg", picture.image_id)
}

#[derive(Deserialize)]
struct GameType {
    #[serde(rename = "type")]
    name: String,
}

#[derive(Deserialize)]
struct DateFormat {
    format: String,
}

#[derive(Deserialize)]
struct Release {
    date: Option<i64>,
    d: Option<i64>,
    date_format: Option<DateFormat>,
}

#[derive(Deserialize)]
struct StoreEntry {
    external_game_source: Option<Named>,
    name: Option<String>,
    uid: Option<String>,
}

#[derive(Deserialize)]
struct GameVideo {
    name: Option<String>,
    video_id: String,
}

#[derive(Deserialize)]
struct Company {
    company: Named,
    #[serde(default)]
    developer: bool,
    #[serde(default)]
    publisher: bool,
}

#[derive(Deserialize)]
struct Game {
    id: i64,
    name: String,
    slug: Option<String>,
    url: Option<String>,
    summary: Option<String>,
    storyline: Option<String>,
    first_release_date: Option<i64>,
    #[serde(default, deserialize_with = "lenient_list")]
    release_dates: Vec<Release>,
    cover: Option<Picture>,
    total_rating: Option<f64>,
    total_rating_count: Option<i64>,
    #[serde(default, deserialize_with = "lenient_list")]
    platforms: Vec<Named>,
    game_type: Option<GameType>,
    #[serde(default, deserialize_with = "or_default")]
    version_parent: Value,
    #[serde(default, deserialize_with = "lenient_list")]
    external_games: Vec<StoreEntry>,
    #[serde(default, deserialize_with = "lenient_list")]
    genres: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    themes: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    game_modes: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    player_perspectives: Vec<Named>,
    #[serde(default, deserialize_with = "lenient_list")]
    videos: Vec<GameVideo>,
    #[serde(default, deserialize_with = "lenient_list")]
    involved_companies: Vec<Company>,
}

/// A title reduced to what identifies it, for comparing names.
pub(super) fn plain(name: &str) -> String {
    name.chars().flat_map(char::to_lowercase).filter(|c| c.is_alphanumeric()).collect()
}

impl Game {
    /// Editions, bundles, seasons and add-ons are not games of their own.
    fn is_listed(&self) -> bool {
        self.version_parent.is_null()
            && self.game_type.as_ref().is_some_and(|kind| {
                ["main game", "remake", "remaster", "standalone expansion"]
                    .contains(&kind.name.to_lowercase().as_str())
            })
    }

    /// IGDB writes "sometime in October" as its last day.
    fn has_exact_date(&self) -> bool {
        self.first_release_date.is_some()
            && self.release_dates.iter().any(|release| {
                let exact = release.d.is_some_and(|day| day > 0)
                    || release.date_format.as_ref().is_some_and(|format| format.format == "YYYYMMDD");
                release.date == self.first_release_date && exact
            })
    }

    /// The store a game is listed under. Consoles only claim games that were
    /// released on that family alone.
    fn store(&self) -> Option<Category> {
        if self.steam_apps().next().is_some() {
            return Some(Category::Steam);
        }
        let all = |family: &[&str]| {
            !self.platforms.is_empty()
                && self.platforms.iter().all(|platform| {
                    let name = platform.name.to_lowercase();
                    family.iter().any(|part| name.contains(part))
                })
        };
        if all(&["nintendo", "wii", "game boy"]) {
            Some(Category::Nintendo)
        } else if all(&["playstation", "psp", "ps vita"]) {
            Some(Category::Playstation)
        } else {
            None
        }
    }

    fn steam_apps(&self) -> impl Iterator<Item = (i64, Option<&str>)> {
        self.external_games
            .iter()
            .filter(|entry| {
                entry
                    .external_game_source
                    .as_ref()
                    .is_some_and(|source| source.name.eq_ignore_ascii_case("steam"))
            })
            .filter_map(|entry| {
                let id = entry.uid.as_ref()?.parse::<u32>().ok().filter(|id| *id > 0)?;
                Some((id.into(), entry.name.as_deref()))
            })
    }

    /// Entries that carry the game's own name first: others are often demos,
    /// soundtracks or regional editions.
    fn steam_app_ids(&self) -> Vec<i64> {
        let own = plain(&self.name);
        let mut apps: Vec<(bool, i64)> = Vec::new();
        for (id, name) in self.steam_apps() {
            if !apps.iter().any(|(_, known)| *known == id) {
                apps.push((name.map(plain).as_ref() != Some(&own), id));
            }
        }
        apps.sort_by_key(|(other_name, _)| *other_name);
        apps.into_iter().map(|(_, id)| id).collect()
    }

    fn title(&self) -> Option<Title> {
        let name = text(Some(self.name.clone()))?;
        // Tracked games may run on anything, so the shelf's first store stands in.
        let store = self.store().unwrap_or(Category::Steam);
        let steam = self.steam_app_ids();
        let mut title = Title::new(Media::Game, self.id, name, store);
        title.image_url = self.cover.as_ref().map(|cover| image(cover, "cover_big_2x"));
        title.source_url = web_address(self.url.clone())
            .or_else(|| self.slug.as_ref().map(|slug| format!("https://www.igdb.com/games/{slug}")));
        title.format = self.game_type.as_ref().map(|kind| kind.name.clone());
        title.released_on = self.first_release_date.and_then(date_from_seconds);
        title.steam_app_id = steam.first().copied();
        title.meta.steam_app_ids = steam;
        title.meta.votes = self.total_rating_count.filter(|count| *count > 0);
        title.meta.score = self.total_rating.filter(|rating| *rating > 0.0).map(|rating| rating / 10.0);
        title.meta.synopsis = text(self.summary.clone());
        title.meta.genres = names(&self.genres);
        title.meta.themes = names(&self.themes);
        title.meta.platforms = names(&self.platforms);
        let developers = self.companies(|company| company.developer);
        title.meta.credits = (!developers.is_empty()).then_some(developers);
        Some(title)
    }

    fn companies(&self, role: impl Fn(&Company) -> bool) -> Vec<String> {
        let mut found: Vec<String> = Vec::new();
        for company in self.involved_companies.iter().filter(|company| role(company)) {
            if !found.contains(&company.company.name) {
                found.push(company.company.name.clone());
            }
        }
        found
    }

    fn detail(&self) -> Detail {
        Detail {
            background: text(self.storyline.clone()),
            trailers: self
                .videos
                .iter()
                .map(|video| Trailer {
                    title: text(video.name.clone()).unwrap_or_else(|| "Trailer".into()),
                    youtube_id: video.video_id.clone(),
                    kind: None,
                })
                .collect(),
            developers: self.companies(|company| company.developer),
            publishers: self.companies(|company| company.publisher),
            game_modes: names(&self.game_modes),
            perspectives: names(&self.player_perspectives),
            ..Detail::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn game(extra: Value) -> Game {
        let mut value = json!({
            "id": 7, "name": "Dead Cells", "slug": "dead-cells", "url": "https://www.igdb.com/games/dead-cells",
            "first_release_date": 1_533_600_000, "game_type": { "type": "Main Game" },
            "release_dates": [{ "date": 1_533_600_000, "d": 7 }],
            "cover": { "image_id": "co7jfv" }, "total_rating": 86.4, "total_rating_count": 900,
            "platforms": [{ "name": "PC (Microsoft Windows)" }, { "name": "Nintendo Switch" }],
            "external_games": [
                { "external_game_source": { "name": "Steam" }, "name": "Dead Cells Soundtrack", "uid": "1087210" },
                { "external_game_source": { "name": "Steam" }, "name": "Dead Cells", "uid": "588650" },
                { "external_game_source": { "name": "GOG" }, "name": "Dead Cells", "uid": "123" },
            ],
        });
        value.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn a_game_becomes_a_title() {
        let title = game(json!({})).title().unwrap();
        assert_eq!(title.released_on.as_deref(), Some("2018-08-07"));
        assert_eq!(title.category, Category::Steam);
        assert_eq!(title.meta.steam_app_ids, [588_650, 1_087_210]);
        assert_eq!(title.steam_app_id, Some(588_650));
        assert!((title.meta.score.unwrap() - 8.64).abs() < 1e-9);
        assert_eq!(
            title.image_url.as_deref(),
            Some("https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co7jfv.jpg")
        );
    }

    #[test]
    fn only_real_games_with_a_real_date_are_listed() {
        assert!(game(json!({})).is_listed() && game(json!({})).has_exact_date());
        assert!(!game(json!({ "game_type": { "type": "DLC" } })).is_listed());
        assert!(!game(json!({ "version_parent": 3 })).is_listed());
        let vague = json!({ "release_dates": [{ "date": 1_533_600_000, "date_format": { "format": "YYYYMMMM" } }] });
        assert!(!game(vague).has_exact_date());
        let exact = json!({ "release_dates": [{ "date": 1_533_600_000, "date_format": { "format": "YYYYMMDD" } }] });
        assert!(game(exact).has_exact_date());
    }

    #[test]
    fn consoles_claim_only_their_own_games() {
        let store = |platforms: &[&str]| {
            let platforms: Vec<_> = platforms.iter().map(|name| json!({ "name": name })).collect();
            game(json!({ "external_games": [], "platforms": platforms })).store()
        };
        assert_eq!(store(&["Nintendo Switch", "Nintendo Switch 2"]), Some(Category::Nintendo));
        assert_eq!(store(&["PlayStation 5", "PlayStation 4"]), Some(Category::Playstation));
        assert_eq!(store(&["Nintendo Switch", "PlayStation 5"]), None);
        assert_eq!(store(&[]), None);
    }

    fn listed(id: i64, date: &str, store: Category) -> Title {
        let mut title = Title::new(Media::Game, id, format!("Game {id}"), store);
        title.released_on = Some(date.into());
        title
    }

    #[test]
    fn leading_one_signal_beats_trailing_in_several() {
        let day = "2026-10-07";
        let games: Vec<_> = (1..=4).map(|id| listed(id, day, Category::Steam)).collect();
        let popularity = Popularity::from([
            ((1, Signal::SteamReviews), 10.0),
            ((1, Signal::SteamSellers), 10.0),
            ((2, Signal::SteamReviews), 90.0),
            ((3, Signal::SteamReviews), 50.0),
            ((3, Signal::SteamSellers), 5.0),
            // Game 4 only has a wishlist rank.
            ((4, Signal::SteamWishlists), 1.0),
        ]);
        let order = |today: &str| {
            notable(games.clone(), &popularity, today)
                .iter()
                .map(|game| game.external_id)
                .collect::<Vec<_>>()
        };
        // Wishlists count before the release and not after it. Games 1 and 2
        // both lead a signal; 1 is also ranked in another.
        assert_eq!(order("2026-10-01"), [1, 2, 4, 3]);
        assert_eq!(order("2026-10-07"), [1, 2, 3]);
    }

    #[test]
    fn every_store_fills_its_own_day() {
        let day = "2026-10-07";
        let mut games: Vec<_> = (1..=20).map(|id| listed(id, day, Category::Steam)).collect();
        games.push(listed(50, day, Category::Nintendo));
        games.push(listed(60, "2026-10-08", Category::Steam));
        let popularity: Popularity = games
            .iter()
            .map(|game| {
                let signal = if game.category == Category::Steam {
                    Signal::SteamReviews
                } else {
                    Signal::WantToPlay
                };
                ((game.external_id, signal), 1000.0 - game.external_id as f64)
            })
            .collect();
        let chosen = notable(games, &popularity, "2026-12-01");
        let ids: Vec<_> = chosen.iter().map(|game| game.external_id).collect();
        assert_eq!(ids.len(), 14);
        assert_eq!(ids[..3], [1, 50, 2]);
        assert_eq!(ids.last(), Some(&60));
    }

    #[test]
    fn signals_are_recognised_by_name() {
        assert_eq!(Signal::parse("Steam", "24hr Peak Players"), Some(Signal::SteamPlayers));
        assert_eq!(Signal::parse("Steam", "Most Wishlisted Upcoming"), Some(Signal::SteamWishlists));
        assert_eq!(Signal::parse("IGDB", "Visits"), Some(Signal::Visits));
        assert_eq!(Signal::parse("IGDB", "24hr Peak Players"), None);
    }
}
