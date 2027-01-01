//! Fills an empty data directory with invented titles, for working on the web
//! app and for its browser tests. No provider is contacted.
//!
//!     cargo run --example demo -- data/demo
//!
//! Sign in as `demo` with the password `demo demo demo`.

use std::path::PathBuf;

use jiff::{Timestamp, ToSpan, civil::Date, tz::TimeZone};
use kronoir::{
    clock::{DAY, HOUR, now_ms},
    config::Config,
    details::{Audience, Detail, ExternalRating, Season, Trailer},
    domain::{
        media::{Category, Media, Origin, Period, Status},
        settings::RatingSource,
    },
    error::{Error, Result},
    state::{App, AppState},
    steam_reviews::{SteamExact, SteamPeriod},
    titles::{self, Title},
};
use serde_json::json;
use sha2::{Digest, Sha256};

const FIRST: [&str; 16] = [
    "Paper", "Glass", "Salt", "Winter", "Copper", "Hollow", "Distant", "Velvet", "Northern", "Second",
    "Silent", "Burning", "Little", "Borrowed", "Midnight", "Last",
];
const SECOND: [&str; 15] = [
    "Orchard",
    "Harbour",
    "Season",
    "Garden",
    "Signal",
    "Archive",
    "Letters",
    "Kingdom",
    "Machine",
    "Tide",
    "Meridian",
    "Lantern",
    "Cartographer",
    "Ferry",
    "Choir",
];
const PEOPLE: [&str; 8] = [
    "Studio Aster",
    "Northlight",
    "Mira Okafor",
    "Halden & Voss",
    "Kite Works",
    "Lena Marsh",
    "Tidewater",
    "Oku Pictures",
];
const GENRES: [&str; 9] = [
    "Drama",
    "Mystery",
    "Adventure",
    "Slice of Life",
    "Science Fiction",
    "Comedy",
    "Thriller",
    "Fantasy",
    "Romance",
];

/// Every title has a name of its own; after 240 of them, sequels begin.
fn name(id: i64) -> String {
    let id = id as usize;
    let count = FIRST.len() * SECOND.len();
    let sequel = ["", " II", " III", " IV", " V"][(id / count) % 5];
    format!(
        "{} {}{sequel}",
        FIRST[(id * 7) % FIRST.len()],
        SECOND[(id + id / FIRST.len()) % SECOND.len()]
    )
}

fn hue(id: i64) -> i64 {
    (id * 137) % 360
}

/// An abstract cover, so the demo needs no artwork from anyone. Its name is not
/// on it, because a poster in Kronoir tells it at the same place.
fn cover(id: i64) -> String {
    let hue = hue(id);
    let other = (hue + 40 + (id % 5) * 25) % 360;
    let shape = match id % 6 {
        0 => format!(
            "<circle cx='{x}' cy='150' r='78' fill='hsl({other} 70% 72%)'/><path d='M0 300H300V450H0z' fill='hsl({hue} 45% 14%)'/><path d='M0 300h300' stroke='hsl({other} 60% 60%)' stroke-width='2'/>",
            x = 90 + (id * 31) % 130
        ),
        1 => (0..7)
            .map(|band| {
                format!(
                    "<path d='M{x} 450 L{y} 0 h26 L{z} 450z' fill='hsl({other} {s}% {l}%)'/>",
                    x = band * 62 - 80,
                    y = band * 62 + 40,
                    z = band * 62 - 40,
                    s = 40 + band * 6,
                    l = 26 + band * 7
                )
            })
            .collect(),
        2 => (0..9)
            .map(|ring| {
                format!(
                    "<circle cx='150' cy='330' r='{r}' fill='none' stroke='hsl({other} 55% {l}%)' stroke-width='{w}'/>",
                    r = 30 + ring * 34,
                    l = 78 - ring * 6,
                    w = 13 - ring
                )
            })
            .collect(),
        3 => (0..8)
            .map(|tower| {
                let height = 120 + (id * 53 + tower * 97) % 230;
                format!(
                    "<rect x='{x}' y='{y}' width='34' height='{height}' fill='hsl({hue} 40% {l}%)'/>",
                    x = tower * 38,
                    y = 450 - height,
                    l = 10 + (tower * 5) % 18
                )
            })
            .collect::<String>()
            + &format!("<circle cx='222' cy='92' r='34' fill='hsl({other} 85% 78%)'/>"),
        4 => (0..60)
            .map(|dot| {
                let (column, row) = (dot % 6, dot / 6);
                format!(
                    "<circle cx='{x}' cy='{y}' r='{r}' fill='hsl({other} 60% 70%)'/>",
                    x = 30 + column * 48,
                    y = 30 + row * 38,
                    r = 3 + (id + column * 3 + row * 2) % 11
                )
            })
            .collect(),
        _ => (0..6)
            .map(|wave| {
                let y = 170 + wave * 48;
                format!(
                    "<path d='M0 {y} q75 -{a} 150 0 t150 0 V450 H0z' fill='hsl({h} 50% {l}%)'/>",
                    a = 50 + (id % 4) * 12,
                    h = (hue + wave * 9) % 360,
                    l = 46 - wave * 7
                )
            })
            .collect(),
    };
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 450'><rect width='300' height='450' fill='hsl({hue} 42% 24%)'/>{shape}</svg>"
    );
    let encoded: String = svg
        .chars()
        .map(|character| match character {
            '#' => "%23".into(),
            '%' => "%25".into(),
            '<' => "%3C".into(),
            '>' => "%3E".into(),
            other => other.to_string(),
        })
        .collect();
    format!("data:image/svg+xml,{encoded}")
}

fn story(id: i64) -> String {
    format!(
        "When the {} closes for the last time, three people who have never met inherit the same key. \
         Following it leads them through a town that keeps rearranging itself, and to a promise somebody \
         made on their behalf {} years ago. A patient story about what is worth keeping.",
        SECOND[(id as usize * 4) % SECOND.len()].to_lowercase(),
        7 + id % 40
    )
}

fn title(media: Media, id: i64, category: Category) -> Title {
    let mut title = Title::new(media, id, name(id), category);
    title.image_url = Some(cover(id));
    title.meta.genres = vec![GENRES[(id % 9) as usize].into(), GENRES[((id + 4) % 9) as usize].into()];
    title.meta.credits = Some(vec![PEOPLE[(id % 8) as usize].into()]);
    title.meta.score = (id % 9 != 0).then_some(5.8 + ((id * 13) % 36) as f64 / 10.0);
    title.meta.votes = Some(400 + (id * 7919) % 90_000);
    title.meta.synopsis = Some(story(id));
    title
}

fn detail(media: Media, id: i64) -> Detail {
    let people = |offset: i64| vec![PEOPLE[((id + offset) % 8) as usize].to_owned()];
    let mut detail = Detail {
        story: Some(story(id)),
        trailers: vec![Trailer {
            title: format!("{} — Official trailer", name(id)),
            youtube_id: "aqz-KE-bpKQ".into(),
            kind: Some("Trailer".into()),
        }],
        also_known_as: vec![name(id + 3)],
        ..Detail::default()
    };
    match media {
        Media::Anime => {
            detail.studios = people(0);
            detail.producers = people(2);
            detail.source = Some("Manga".into());
            detail.broadcast = Some("Saturdays at 23:00 (JST)".into());
            detail.runtime_minutes = Some(24);
            detail.rank = Some(120 + id);
            detail.popularity_rank = Some(80 + id * 3);
            detail.members = Some(52_000 + id * 311);
            detail.favorites = Some(900 + id);
            detail.audience = Some(Audience {
                watching: 21_000,
                completed: 14_500,
                on_hold: 1_900,
                dropped: 1_100,
                planned: 13_800,
            });
        }
        Media::Tv => {
            detail.networks = people(1);
            detail.creators = people(3);
            detail.runtime_minutes = Some(52);
            detail.certification = Some("TV-MA".into());
            detail.countries = vec!["GB".into()];
            detail.languages = vec!["English".into()];
            detail.season_count = Some(2);
            detail.seasons = vec![
                Season { number: 1, released_on: "2024-10-04".into() },
                Season { number: 2, released_on: "2026-12-04".into() },
            ];
        }
        Media::Movie => {
            detail.tagline = Some("Some doors only open once.".into());
            detail.directors = people(5);
            detail.studios = people(2);
            detail.runtime_minutes = Some(97 + id % 50);
            detail.certification = Some("PG-13".into());
            detail.budget = Some(24_000_000);
            detail.revenue = Some(88_400_000);
        }
        Media::Game => {
            detail.developers = people(4);
            detail.publishers = people(6);
            detail.game_modes = vec!["Single player".into(), "Co-operative".into()];
            detail.perspectives = vec!["Third person".into()];
        }
    }
    detail
}

/// Titles of one period with the day of the period each one arrives on.
fn lineup(period: Period, first_id: i64, count: i64) -> Vec<(Title, Date)> {
    let (start, end) = period.bounds();
    let days = i64::from(start.until(end).map_or(30, |span| span.get_days()));
    (0..count)
        .map(|index| {
            let id = first_id + index;
            let categories = period.media.categories();
            let category = match index % 7 {
                5 if categories.len() > 1 => categories[1],
                6 if categories.len() > 2 => categories[2],
                _ => categories[0],
            };
            let mut title = title(period.media, id, category);
            // Premieres cluster around the start and the weekends.
            let day = (index * index * 3 + index * 5) % days;
            let day = if period.media == Media::Anime && index % 3 != 0 { day / 6 } else { day };
            let date = start.saturating_add(day.days());
            title.released_on = Some(date.to_string());
            (title, date)
        })
        .collect()
}

struct Demo {
    app: AppState,
    today: Date,
}

impl Demo {
    async fn add_period(&self, period: Period, first_id: i64, count: i64) -> Result<Vec<(i64, Date)>> {
        let now = now_ms();
        let mut entries = lineup(period, first_id, count);
        for (index, (title, date)) in entries.iter_mut().enumerate() {
            let id = title.external_id;
            match period.media {
                Media::Anime => {
                    let film = title.category == Category::AnimeMovie;
                    title.format = Some(if film { "Movie" } else { "TV" }.into());
                    title.episodes = Some(if film { 1 } else { 12 });
                    let ends = date.saturating_add(84.days());
                    let status = if ends < self.today {
                        title.ended_on = Some(ends.to_string());
                        "Finished Airing"
                    } else if *date > self.today {
                        "Not yet aired"
                    } else {
                        "Currently Airing"
                    };
                    title.airing_status = Some(status.into());
                    title.broadcast_day = Some(
                        ["Mondays", "Thursdays", "Fridays", "Saturdays", "Sundays"][index % 5].into(),
                    );
                    title.broadcast_time = Some("23:00".into());
                    title.broadcast_timezone = Some("Asia/Tokyo".into());
                    title.meta.audience = Some("PG-13 - Teens 13 or older".into());
                    if index % 17 == 16 {
                        title.meta.origin = Some(Origin::Korean);
                    }
                }
                Media::Tv => {
                    title.format = Some("TV".into());
                    title.episodes = Some(8);
                    title.airing_status = Some("Returning Series".into());
                    title.ended_on = Some(self.today.min(date.saturating_add(20.days())).to_string());
                    title.meta.imdb_id = Some(format!("tt{:07}", 1_000_000 + id));
                    title.meta.tvdb_id = Some(id);
                }
                Media::Movie => {
                    title.format = Some("Movie".into());
                    title.meta.imdb_id = Some(format!("tt{:07}", 1_000_000 + id));
                }
                Media::Game => {
                    title.format = Some("Main game".into());
                    title.meta.platforms = vec!["PC (Microsoft Windows)".into(), "PlayStation 5".into()];
                    if title.category == Category::Steam {
                        title.steam_app_id = Some(900_000 + id);
                        title.meta.steam_app_ids = vec![900_000 + id];
                    }
                }
            }
        }

        let mut tx = self.app.db.write().await?;
        let titles: Vec<_> = entries.iter().map(|(title, _)| title.clone()).collect();
        titles::upsert(&mut tx, &titles, now).await?;
        let parts: Vec<&str> = match period.media {
            Media::Tv => period.media.categories().iter().map(|category| category.as_str()).collect(),
            _ => vec![""],
        };
        for part in parts {
            let window: i64 = sqlx::query_scalar(
                "INSERT INTO windows(media, year, period, category, synced_at, expires_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
            )
            .bind(period.media)
            .bind(period.year)
            .bind(period.number)
            .bind(part)
            .bind(now)
            .bind(now + 365 * DAY)
            .fetch_one(&mut *tx)
            .await?;
            let chosen = entries
                .iter()
                .filter(|(title, _)| part.is_empty() || title.category.as_str() == part)
                .enumerate();
            for (position, (title, date)) in chosen {
                sqlx::query("INSERT INTO window_titles VALUES (?1, ?2, ?3, ?4, ?5)")
                    .bind(window)
                    .bind(title.external_id)
                    .bind(date.to_string())
                    .bind((period.media == Media::Tv).then_some(1 + title.external_id % 4))
                    .bind(position as i64)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        for (title, _) in &entries {
            sqlx::query("UPDATE titles SET detail = ?3, detail_at = ?4, tint = ?5 WHERE media = ?1 AND external_id = ?2")
                .bind(title.media)
                .bind(title.external_id)
                .bind(serde_json::to_string(&detail(title.media, title.external_id))?)
                .bind(now)
                .bind(format!("oklch(0.62 0.13 {})", hue(title.external_id)))
                .execute(&mut *tx)
                .await?;
            if title.media == Media::Tv {
                // Now and then a reality show is among the series. One that is followed
                // stays there whatever the settings say, so some are not in the library.
                let genre = if title.external_id % 9 == 1 { "Reality" } else { "Drama" };
                sqlx::query("INSERT INTO show_genres VALUES (?1, json_array(?2), ?3)")
                    .bind(title.external_id)
                    .bind(genre)
                    .bind(now)
                    .execute(&mut *tx)
                    .await?;
            }
            if let Some(app_id) = title.steam_app_id {
                add_steam_reviews(&mut tx, app_id, now).await?;
            }
            if let Some(imdb_id) = &title.meta.imdb_id {
                let ratings = [
                    ExternalRating {
                        source: RatingSource::Imdb,
                        value: "7.4".into(),
                        scale: 10,
                        votes: Some(18_220),
                    },
                    ExternalRating {
                        source: RatingSource::RottenTomatoes,
                        value: "88".into(),
                        scale: 100,
                        votes: None,
                    },
                    ExternalRating {
                        source: RatingSource::Metacritic,
                        value: "73".into(),
                        scale: 100,
                        votes: None,
                    },
                ];
                sqlx::query("INSERT INTO external_ratings VALUES (?1, ?2, ?3)")
                    .bind(imdb_id)
                    .bind(serde_json::to_string(&ratings)?)
                    .bind(now)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        tx.commit().await?;
        self.app.catalog.add(period).await?;
        Ok(entries.into_iter().map(|(title, date)| (title.external_id, date)).collect())
    }

    /// Puts a title in the library as if it had been tracked over time.
    async fn track(
        &self,
        media: Media,
        id: i64,
        status: Status,
        days_ago: i64,
        date: Date,
    ) -> Result<()> {
        let then = now_ms() - days_ago * DAY - (id % 11) * HOUR;
        let at = |wanted: Status| (status == wanted).then_some(then);
        let reviewed = status == Status::Finished && id % 2 == 0;
        let mut tx = self.app.db.write().await?;
        sqlx::query(
            "INSERT INTO library(media, external_id, status, timeline_on, added_at, started_at, finished_at,
                 dropped_at, liked, rating, impression, reviewed_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?5)",
        )
        .bind(media)
        .bind(id)
        .bind(status)
        .bind(date.to_string())
        .bind(then)
        .bind(at(Status::Watching).or(at(Status::Stashed)))
        .bind(at(Status::Finished))
        .bind(at(Status::Dropped))
        .bind(reviewed.then_some(true))
        .bind(if reviewed { 4.5 } else { 0.0 })
        .bind(if reviewed { "Quiet, strange and generous. The last ten minutes stay with you." } else { "" })
        .bind(reviewed.then_some(then))
        .execute(&mut *tx)
        .await?;
        tx.commit().await.map_err(Error::from)
    }

    /// Play sessions, and a list of achievements with their pictures. The last
    /// session was `days_ago`.
    async fn play(&self, id: i64, played: Played, days_ago: i64) -> Result<()> {
        let now = now_ms() - days_ago * DAY;
        let (sessions, achievements) = match played {
            Played::ForYears => (90_i64, 32_i64),
            Played::JustBegun => (4, 155),
            Played::NothingUnlocked => (6, 24),
            Played::WithoutAchievements => (12, 0),
            Played::Through => (40, 24),
        };
        let mut pictures = Vec::new();
        for index in 0..achievements.min(48) {
            let bytes = badge(index * 5 + id)?;
            let hash = hex::encode(Sha256::digest(&bytes));
            self.app.assets.store(&hash, "image/png", &bytes).await?;
            pictures.push(hash);
        }
        let mut tx = self.app.db.write().await?;
        let game: i64 = sqlx::query_scalar(
            "INSERT INTO activity_games(source, source_game_id, created_at) VALUES ('steam', ?1, ?2) RETURNING id",
        )
        .bind((900_000 + id).to_string())
        .bind(now)
        .fetch_one(&mut *tx)
        .await?;
        for index in 0..sessions {
            let ended = now - (index * index / 11 + index) * DAY - (index % 7) * HOUR;
            sqlx::query("INSERT INTO play_sessions VALUES (?1, ?2, ?3, ?4, ?4)")
                .bind(uuid::Uuid::new_v4().to_string())
                .bind(game)
                .bind(900 + (index * 1_733 + id * 97) % if sessions > 6 { 11_000 } else { 2_100 })
                .bind(ended)
                .execute(&mut *tx)
                .await?;
        }
        if achievements > 0 {
            let catalog: i64 = sqlx::query_scalar(
                "INSERT INTO catalogs(game_id, language, provider, fetched_at, complete, content_digest, revision)
                 VALUES (?1, 'english', 'official_steam', ?2, 1, '', 0) RETURNING id",
            )
            .bind(game)
            .bind(now)
            .fetch_one(&mut *tx)
            .await?;
            for index in 0..achievements {
                sqlx::query(
                    "INSERT INTO achievement_definitions(catalog_id, api_name, title, description, hidden, rarity,
                         unlocked_asset_hash, unlocked_asset_mime_type, image_source_refreshed_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, iif(?7 IS NULL, NULL, 'image/png'), ?8)",
                )
                .bind(catalog)
                .bind(format!("ACH_{index:02}"))
                .bind(name(index * 3 + id + 7))
                .bind(FEATS[index as usize % FEATS.len()])
                .bind(index % 9 == 8)
                .bind(SHARES[index as usize % SHARES.len()])
                .bind(pictures.get(index as usize))
                .bind(now)
                .execute(&mut *tx)
                .await?;
                // As if Steam had just been asked, so that nobody asks it for an invented game.
                sqlx::query(
                    "INSERT INTO achievement_image_sources(game_id, language, api_name, refreshed_at)
                     VALUES (?1, 'english', ?2, ?3)",
                )
                .bind(game)
                .bind(format!("ACH_{index:02}"))
                .bind(now + 365 * DAY)
                .execute(&mut *tx)
                .await?;
                let unlocked = match played {
                    Played::JustBegun => index == 2,
                    Played::NothingUnlocked => false,
                    Played::Through => true,
                    Played::ForYears | Played::WithoutAchievements => index % 5 < 3,
                };
                if unlocked {
                    sqlx::query("INSERT INTO unlocks VALUES (?1, ?2, ?3, ?3)")
                        .bind(game)
                        .bind(format!("ACH_{index:02}"))
                        .bind(now - index * 3 * DAY)
                        .execute(&mut *tx)
                        .await?;
                }
            }
        }
        tx.commit().await.map_err(Error::from)
    }
}

/// What achievements ask for, from a few words to more than two lines have room for.
const FEATS: [&str; 5] = [
    "Reach the far shore without lighting the lantern.",
    "Open the old gate.",
    "Cross the valley in winter, and come back with everything that you left there in autumn.",
    "Find the letters that the keeper of the lighthouse never sent, and read each of them aloud in the harbour before the first snow.",
    "Win without a sound.",
];

/// How many players have an achievement, in percent, with every kind of rare
/// among those that are seen first.
const SHARES: [f64; 16] =
    [2.5, 18.5, 7.5, 24.0, 88.0, 61.5, 41.5, 1.2, 33.0, 70.0, 28.5, 76.5, 5.0, 52.0, 12.5, 90.5];

/// How far somebody is with a game. The dialog of a game has to look right for
/// each of them.
#[derive(Clone, Copy)]
enum Played {
    ForYears,
    JustBegun,
    NothingUnlocked,
    WithoutAchievements,
    /// With everything unlocked.
    Through,
}

/// The picture of an invented achievement: a shape on a ground in two hues.
fn badge(seed: i64) -> Result<Vec<u8>> {
    const SIDE: u32 = 96;
    let ground = ((seed * 67) % 360) as f32;
    let picture = image::RgbImage::from_fn(SIDE, SIDE, |x, y| {
        let (x, y) = (x as f32 / 48.0 - 1.0, y as f32 / 48.0 - 1.0);
        let distance = x.hypot(y);
        let inside = match seed % 6 {
            0 => distance < 0.52,
            1 => x.abs() + y.abs() < 0.68,
            2 => distance < 0.62 && distance > 0.36,
            3 => y < 0.45 && y > 2.0 * x.abs() - 0.6,
            4 => distance < 0.34 + 0.26 * (5.0 * y.atan2(x)).cos().abs(),
            _ => distance < 0.6 && (x - 0.28).hypot(y + 0.12) > 0.48,
        };
        let (hue, saturation, lightness) =
            if inside { (ground + 45.0, 0.8, 0.8 - 0.12 * y) } else { (ground, 0.5, 0.3 - 0.13 * y) };
        image::Rgb(rgb(hue, saturation, lightness))
    });
    let mut bytes = std::io::Cursor::new(Vec::new());
    picture
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|error| Error::internal("could not draw a picture", error))?;
    Ok(bytes.into_inner())
}

fn rgb(hue: f32, saturation: f32, lightness: f32) -> [u8; 3] {
    let reach = saturation * lightness.min(1.0 - lightness);
    [0.0, 8.0, 4.0].map(|offset| {
        let step = (offset + hue / 30.0) % 12.0;
        ((lightness - reach * (step - 3.0).min(9.0 - step).clamp(-1.0, 1.0)) * 255.0) as u8
    })
}

async fn add_steam_reviews(
    connection: &mut sqlx::SqliteConnection,
    app_id: i64,
    now: i64,
) -> Result<()> {
    let steps = [
        (9, "Overwhelmingly Positive", 97),
        (8, "Very Positive", 88),
        (6, "Mostly Positive", 74),
        (5, "Mixed", 58),
        (4, "Mostly Negative", 31),
    ];
    let (score, label, percent) = steps[(app_id % 5) as usize];
    let total = 40 + (app_id * 7_907) % 61_000;
    let period =
        |total: i64| SteamPeriod { positive: total * percent / 100, total, score, label: label.into() };
    sqlx::query(
        "INSERT INTO steam_reviews(steam_app_id, total, percent, score, label, fetched_at, exact, exact_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?6)",
    )
    .bind(app_id)
    .bind(total)
    .bind(percent)
    .bind(score)
    .bind(label)
    .bind(now)
    .bind(serde_json::to_string(&SteamExact { overall: period(total), recent: period(total / 9 + 1) })?)
    .execute(connection)
    .await?;
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let data_dir = std::env::args().nth(1).map_or_else(|| PathBuf::from("data/demo"), PathBuf::from);
    if data_dir.join("kronoir.db").exists() {
        eprintln!("{} already holds a database; choose an empty directory.", data_dir.display());
        std::process::exit(1);
    }
    let code = "DEMO-DEMO";
    let config =
        Config { data_dir, setup_code: Some(code.into()), run_jobs: false, ..Config::default() };
    let app = App::new(config).await?;
    app.accounts.create_owner(code, "demo", "demo demo demo").await?;
    app.settings
        .patch(&json!({ "shelves": {
            "anime": { "enabled": true }, "tv": { "enabled": true },
            "movie": { "enabled": true }, "game": { "enabled": true },
        } }))
        .await?;

    let today = Timestamp::now().to_zoned_datetime(TimeZone::system()).date();
    let demo = Demo { app, today };
    let mut next_id = 1;
    for (media, count) in [(Media::Anime, 74), (Media::Tv, 34), (Media::Movie, 30), (Media::Game, 64)] {
        for back in 0..5_i32 {
            let months = if media.uses_seasons() { back * 3 } else { back };
            let date = today.saturating_sub(months.months());
            let period = Period::containing(media, date);
            let count = if back == 0 { count } else { count / 2 };
            let entries = demo.add_period(period, next_id, count).await?;
            next_id += count + 3;
            for (index, (id, date)) in entries.iter().enumerate() {
                // Older periods are nearly settled, the current one is not. Something
                // is in progress from the one before, or there would be next to nothing
                // while a period is young.
                let status = match (back, index % 10) {
                    (0, 0 | 4) => Status::Watching,
                    (0, 1 | 7) => Status::Skipped,
                    (0, 2) => Status::Stashed,
                    (0, 3) if *date <= today && index == 23 => Status::Dropped,
                    (0, 3) if *date <= today => Status::Finished,
                    (0, _) => continue,
                    (1, 1 | 4) => Status::Watching,
                    (1, 9) => continue,
                    (_, 0 | 3 | 6) => Status::Finished,
                    (_, 5) => Status::Dropped,
                    (2, 8) => Status::Watching,
                    _ => Status::Skipped,
                };
                let days_ago = i64::from(back) * 38 + (index as i64 * 7) % 30;
                demo.track(media, *id, status, days_ago, *date).await?;
                // Only what is out on Steam has play time.
                if media != Media::Game || index % 7 >= 5 || *date > today {
                    continue;
                }
                let played = match (status, back, index) {
                    (Status::Watching, 1, 1) | (Status::Dropped, ..) => Played::JustBegun,
                    (Status::Watching, 1, 4) | (Status::Finished, 1, 30) => Played::WithoutAchievements,
                    (Status::Watching, 1, 11) => Played::NothingUnlocked,
                    (Status::Finished, 1, 0) => Played::Through,
                    (Status::Watching | Status::Finished, ..) => Played::ForYears,
                    _ => continue,
                };
                let days_ago = if status == Status::Watching { 0 } else { days_ago };
                demo.play(*id, played, days_ago).await?;
            }
        }
    }
    println!("Demo data is ready. Sign in as `demo` with `demo demo demo`.");
    Ok(())
}
