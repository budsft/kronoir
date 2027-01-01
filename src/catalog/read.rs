use std::collections::{HashMap, HashSet};

use serde::Serialize;

use super::{Catalog, Part};
use crate::{
    activity, covers,
    domain::{
        media::{Category, Media, Origin, Period, Status},
        series::{Genre, is_series},
        settings::{Settings, TimelineSettings},
    },
    error::Result,
    steam_reviews,
    titles::{TITLE_COLUMNS, TitleCard, TitleRow},
};

/// Untracked games shown per store and day.
pub(crate) const GAMES_PER_DAY: usize = 12;

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct TimelinePage {
    pub media: Media,
    pub year: i16,
    pub period: u8,
    pub starts_on: String,
    /// The first day after the period.
    pub ends_on: String,
    /// When the oldest part was last read from its provider. `None` until
    /// every part has been read once.
    pub synced_at: Option<i64>,
    pub syncing: bool,
    /// Why the last attempt failed, if it did.
    pub error: Option<String>,
    pub items: Vec<TitleCard>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct PeriodState {
    pub period: u8,
    /// On the shelf, so jobs keep it current.
    pub added: bool,
    pub synced: bool,
    /// Titles that count toward completion, and how many are settled.
    pub total: usize,
    pub settled: usize,
    pub complete: bool,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
pub struct TimelineYear {
    pub year: i16,
    pub periods: Vec<PeriodState>,
    pub complete: bool,
}

#[derive(sqlx::FromRow)]
struct WindowRow {
    id: i64,
    synced_at: Option<i64>,
    error: Option<String>,
}

#[derive(sqlx::FromRow)]
struct ListedRow {
    window_released_on: String,
    season_number: Option<i64>,
    position: i64,
    status: Option<Status>,
    tvdb_genres: Option<String>,
    #[sqlx(flatten)]
    title: TitleRow,
}

struct Listed {
    card: TitleCard,
    position: i64,
    tracked: bool,
    steam_candidates: Vec<i64>,
    established: bool,
    tvdb_genres: Vec<String>,
}

impl Listed {
    /// Moves what is no series to the other shows. One that you follow stays
    /// where you found it.
    fn sort_out(&mut self, chosen: &[Genre]) {
        let followed = self.tracked && self.card.status != Status::Skipped;
        if self.card.category == Category::TvSeries
            && !followed
            && !(self.established && is_series(&self.tvdb_genres, &self.card.genres, chosen))
        {
            self.card.category = Category::TvOther;
        }
    }
}

fn has(names: &[String], wanted: &str) -> bool {
    names.iter().any(|name| name.eq_ignore_ascii_case(wanted))
}

/// Whether the owner wants this kind of title at all. Hidden titles neither
/// show nor count toward completion.
fn allowed(card: &TitleCard, timeline: &TimelineSettings) -> bool {
    let kids = has(&card.demographics, "Kids");
    let adult = has(&card.genres, "Hentai")
        || card
            .audience
            .as_deref()
            .is_some_and(|text| text.trim().to_ascii_uppercase().starts_with("RX"));
    (timeline.show_kids || !kids)
        && (timeline.show_adult || !adult)
        && match card.origin {
            Some(Origin::Korean) => timeline.show_korean,
            Some(Origin::Chinese) => timeline.show_chinese,
            None => true,
        }
}

/// Keeps every tracked game and fills each store's day up to the limit with
/// the most popular others.
fn limit_games(listed: Vec<Listed>) -> Vec<Listed> {
    let key = |item: &Listed| (item.card.released_on.clone(), item.card.category);
    let mut taken: HashMap<(Option<String>, Category), usize> = HashMap::new();
    for item in listed.iter().filter(|item| item.tracked) {
        *taken.entry(key(item)).or_default() += 1;
    }
    listed
        .into_iter()
        .filter(|item| {
            if item.tracked {
                return true;
            }
            let count = taken.entry(key(item)).or_default();
            *count += 1;
            *count <= GAMES_PER_DAY
        })
        .collect()
}

impl Catalog {
    pub async fn page(&self, period: Period) -> Result<TimelinePage> {
        let settings = self.settings.load().await?;
        self.page_with(period, &settings).await
    }

    async fn page_with(&self, period: Period, settings: &Settings) -> Result<TimelinePage> {
        let parts = Part::of(period, settings);
        let mut windows = Vec::with_capacity(parts.len());
        for part in &parts {
            windows.push(self.window(part).await?);
        }
        // Every part has to be known before the period as a whole is.
        let synced_at = windows
            .iter()
            .map(|window| window.as_ref().and_then(|window| window.synced_at))
            .min()
            .flatten();
        let error = windows.iter().flatten().find_map(|window| window.error.clone());

        let mut listed = Vec::new();
        for window in windows.iter().flatten() {
            listed.extend(self.listed(period.media, window.id).await?);
        }
        let mut seen: HashSet<i64> = HashSet::new();
        listed.retain(|item| seen.insert(item.card.id));
        for item in self.tracked_elsewhere(period).await? {
            if seen.insert(item.card.id) {
                listed.push(item);
            }
        }
        for item in &mut listed {
            item.sort_out(&settings.timeline.series_genres);
        }
        let shelf = settings.shelf(period.media);
        listed.retain(|item| {
            shelf.categories.contains(&item.card.category) && allowed(&item.card, &settings.timeline)
        });
        listed.sort_by(|left, right| {
            left.card
                .released_on
                .cmp(&right.card.released_on)
                .then(left.position.cmp(&right.position))
                .then_with(|| left.card.title.cmp(&right.card.title))
        });
        if period.media == Media::Game {
            listed = limit_games(listed);
            self.add_game_facts(&mut listed).await?;
        }
        let (starts_on, ends_on) = period.bounds();
        Ok(TimelinePage {
            media: period.media,
            year: period.year,
            period: period.number,
            starts_on: starts_on.to_string(),
            ends_on: ends_on.to_string(),
            synced_at,
            syncing: false,
            error,
            items: listed.into_iter().map(|item| item.card).collect(),
        })
    }

    async fn window(&self, part: &Part) -> Result<Option<WindowRow>> {
        Ok(sqlx::query_as(
            "SELECT id, synced_at, error FROM windows
              WHERE media = ?1 AND year = ?2 AND period = ?3 AND category = ?4 AND filter = ?5",
        )
        .bind(part.period.media)
        .bind(part.period.year)
        .bind(part.period.number)
        .bind(part.category)
        .bind(&part.filter)
        .fetch_optional(&self.db.read)
        .await?)
    }

    async fn listed(&self, media: Media, window_id: i64) -> Result<Vec<Listed>> {
        let query = format!(
            "SELECT w.released_on AS window_released_on, w.season_number, w.position, l.status,
                    g.genres AS tvdb_genres, {TITLE_COLUMNS}
               FROM window_titles w
               JOIN titles t ON t.media = ?1 AND t.external_id = w.external_id
               LEFT JOIN library l ON l.media = t.media AND l.external_id = t.external_id
               LEFT JOIN show_genres g ON t.media = 'tv' AND g.show_id = t.external_id
              WHERE w.window_id = ?2"
        );
        let rows: Vec<ListedRow> = sqlx::query_as(sqlx::AssertSqlSafe(query))
            .bind(media)
            .bind(window_id)
            .fetch_all(&self.db.read)
            .await?;
        Ok(rows.into_iter().map(Listed::from).collect())
    }

    /// Library titles dated in this period that the provider's list left out,
    /// for example because they were not popular enough.
    async fn tracked_elsewhere(&self, period: Period) -> Result<Vec<Listed>> {
        let (start, end) = period.bounds();
        let date = if period.media == Media::Tv {
            "COALESCE(l.timeline_on, t.released_on)"
        } else {
            "t.released_on"
        };
        let query = format!(
            "SELECT {date} AS window_released_on, l.season_number, {} AS position, l.status,
                    g.genres AS tvdb_genres, {TITLE_COLUMNS}
               FROM library l JOIN titles t ON t.media = l.media AND t.external_id = l.external_id
               LEFT JOIN show_genres g ON t.media = 'tv' AND g.show_id = t.external_id
              WHERE l.media = ?1 AND {date} >= ?2 AND {date} < ?3",
            i64::MAX
        );
        let rows: Vec<ListedRow> = sqlx::query_as(sqlx::AssertSqlSafe(query))
            .bind(period.media)
            .bind(start.to_string())
            .bind(end.to_string())
            .fetch_all(&self.db.read)
            .await?;
        Ok(rows.into_iter().map(Listed::from).collect())
    }

    async fn add_game_facts(&self, listed: &mut [Listed]) -> Result<()> {
        let candidates: Vec<_> =
            listed.iter().map(|item| (item.card.id, item.steam_candidates.clone())).collect();
        let app_ids: Vec<i64> =
            candidates.iter().filter_map(|(_, apps)| apps.first().copied()).collect();
        let reviews = steam_reviews::summaries(&self.db, &app_ids).await?;
        let mut activity = activity::attach(&self.db, &candidates).await?;
        covers::dress(&self.db, listed.iter_mut().map(|item| &mut item.card)).await?;
        for item in listed {
            item.card.steam = item.steam_candidates.first().and_then(|app| reviews.get(app)).cloned();
            item.card.activity = activity.remove(&item.card.id);
        }
        Ok(())
    }

    /// How far every season or month of a year has come. Only periods that
    /// were read from the provider can be complete.
    pub async fn year(&self, media: Media, year: i16) -> Result<TimelineYear> {
        let settings = self.settings.load().await?;
        let added: HashSet<u8> = self
            .added(media)
            .await?
            .into_iter()
            .filter(|period| period.year == year)
            .map(|period| period.number)
            .collect();
        let mut periods = Vec::with_capacity(media.periods().into());
        for number in 1..=media.periods() {
            let page = self.page_with(Period::new(media, year, number)?, &settings).await?;
            let synced = page.synced_at.is_some();
            let settled = page.items.iter().filter(|item| item.status.is_settled()).count();
            let total = page.items.len();
            periods.push(PeriodState {
                period: number,
                added: added.contains(&number),
                synced,
                total,
                settled,
                complete: synced && total > 0 && settled == total,
            });
        }
        let complete = periods.iter().all(|period| period.complete);
        Ok(TimelineYear { year, periods, complete })
    }
}

impl From<ListedRow> for Listed {
    fn from(row: ListedRow) -> Self {
        let steam_candidates = row.title.steam_candidates();
        let established = row.title.meta().is_established();
        let genres = row.tvdb_genres.and_then(|genres| serde_json::from_str(&genres).ok());
        let mut card = TitleCard::new(row.title, row.status.unwrap_or(Status::Planned));
        card.released_on = Some(row.window_released_on);
        card.season_number = row.season_number;
        // Timelines list hundreds of titles; the text is loaded when one opens.
        card.synopsis = None;
        Self {
            card,
            position: row.position,
            tracked: row.status.is_some(),
            steam_candidates,
            established,
            tvdb_genres: genres.unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::{
        clock::now_ms,
        db::Db,
        events::Events,
        genres,
        library::{Library, StatusChange, TimelineSpot},
        settings::SettingsStore,
        titles::{Title, upsert},
    };

    struct Fixture {
        _dir: tempfile::TempDir,
        db: Db,
        catalog: Catalog,
        library: Library,
        settings: SettingsStore,
    }

    async fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("test.db")).await.unwrap();
        let events = Events::default();
        let settings = SettingsStore::new(db.clone(), events.clone());
        Fixture {
            _dir: dir,
            catalog: Catalog::new(db.clone(), settings.clone()),
            library: Library::new(db.clone(), events, settings.clone()),
            settings,
            db,
        }
    }

    impl Fixture {
        async fn window(&self, period: Period, category: &str, titles: Vec<(Title, &str)>) {
            let mut tx = self.db.write().await.unwrap();
            let id: i64 = sqlx::query_scalar(
                "INSERT INTO windows(media, year, period, category, synced_at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id",
            )
            .bind(period.media)
            .bind(period.year)
            .bind(period.number)
            .bind(category)
            .bind(now_ms())
            .fetch_one(&mut *tx)
            .await
            .unwrap();
            for (position, (title, date)) in titles.into_iter().enumerate() {
                upsert(&mut tx, std::slice::from_ref(&title), 1).await.unwrap();
                sqlx::query("INSERT INTO window_titles VALUES (?1, ?2, ?3, NULL, ?4)")
                    .bind(id)
                    .bind(title.external_id)
                    .bind(date)
                    .bind(position as i64)
                    .execute(&mut *tx)
                    .await
                    .unwrap();
            }
            tx.commit().await.unwrap();
        }

        async fn track(&self, media: Media, id: i64, to: Status, date: Option<&str>) {
            let from = self
                .library
                .entry(media, id)
                .await
                .unwrap()
                .map_or(Status::Planned, |entry| entry.status);
            let spot = TimelineSpot { released_on: date.map(Into::into), season_number: None };
            self.library.change_status(media, id, StatusChange { from, to, spot }).await.unwrap();
        }

        async fn ids(&self, period: Period) -> Vec<i64> {
            self.catalog.page(period).await.unwrap().items.iter().map(|item| item.id).collect()
        }
    }

    /// A show with everything that a series has.
    fn show(id: i64, category: Category) -> Title {
        let mut show = Title::new(Media::Tv, id, format!("Show {id}"), category);
        show.meta.imdb_id = Some(format!("tt000000{id}"));
        show.meta.tvdb_id = Some(id);
        show.meta.credits = Some(vec!["Channel".into()]);
        show.meta.genres = vec!["Drama".into()];
        show
    }

    fn anime(id: i64) -> Title {
        Title::new(Media::Anime, id, format!("Anime {id}"), Category::Series)
    }

    #[tokio::test]
    async fn hidden_content_neither_shows_nor_blocks_completion() {
        let fixture = fixture().await;
        let fall = Period::new(Media::Anime, 2026, 4).unwrap();
        let mut kids = anime(2);
        kids.meta.demographics = vec!["Kids".into()];
        let mut adult = anime(3);
        adult.meta.audience = Some("Rx - Hentai".into());
        let mut korean = anime(4);
        korean.meta.origin = Some(Origin::Korean);
        let titles = [anime(1), kids, adult, korean].into_iter().map(|title| (title, "2026-10-03"));
        fixture.window(fall, "", titles.collect()).await;

        assert_eq!(fixture.ids(fall).await, [1]);
        fixture.track(Media::Anime, 1, Status::Skipped, None).await;
        let year = fixture.catalog.year(Media::Anime, 2026).await.unwrap();
        assert!(year.periods[3].complete && !year.complete);

        fixture.settings.patch(&json!({ "timeline": { "showKorean": true } })).await.unwrap();
        assert_eq!(fixture.ids(fall).await, [1, 4]);
        assert!(!fixture.catalog.year(Media::Anime, 2026).await.unwrap().periods[3].complete);
    }

    #[tokio::test]
    async fn a_period_is_known_only_when_every_category_was_read() {
        let fixture = fixture().await;
        let october = Period::new(Media::Tv, 2026, 10).unwrap();
        fixture.window(october, "tv-series", vec![(show(1, Category::TvSeries), "2026-10-05")]).await;
        let page = fixture.catalog.page(october).await.unwrap();
        assert_eq!((page.items.len(), page.synced_at), (1, None));
        fixture
            .window(october, "tv-documentary", vec![(show(2, Category::TvDocumentary), "2026-10-02")])
            .await;
        let page = fixture.catalog.page(october).await.unwrap();
        assert!(page.synced_at.is_some());
        assert_eq!(page.items.iter().map(|item| item.id).collect::<Vec<_>>(), [2, 1]);
    }

    #[tokio::test]
    async fn the_owner_decides_what_counts_as_a_series() {
        let fixture = fixture().await;
        let october = Period::new(Media::Tv, 2026, 10).unwrap();
        let mut clip = show(3, Category::TvSeries);
        clip.meta.credits = None;
        let mut titles: Vec<_> = (1..=2).map(|id| show(id, Category::TvSeries)).collect();
        titles.extend([clip, show(4, Category::TvSeries), show(5, Category::TvSeries)]);
        let titles = titles.into_iter().map(|title| (title, "2026-10-05")).collect();
        fixture.window(october, "tv-series", titles).await;
        // Show 5 has none at TheTVDB, so those of TMDB decide.
        for (id, name) in [(1, "Crime"), (2, "Sport"), (3, "Drama"), (4, "Reality")] {
            genres::store(&fixture.db, id, &[name.to_owned()]).await.unwrap();
        }
        assert_eq!(fixture.ids(october).await, [1, 5]);

        let patch = json!({ "timeline": { "seriesGenres": ["Reality"] } });
        fixture.settings.patch(&patch).await.unwrap();
        assert_eq!(fixture.ids(october).await, [4, 5]);

        // Everything else is among the other shows, for whoever wants them.
        let patch = json!({ "shelves": { "tv": { "categories": ["tv-other"] } } });
        fixture.settings.patch(&patch).await.unwrap();
        assert_eq!(fixture.ids(october).await, [1, 2, 3]);

        // What you follow stays a series, and what you skip does not.
        let patch = json!({ "shelves": { "tv": { "categories": ["tv-series"] } } });
        fixture.settings.patch(&patch).await.unwrap();
        fixture.track(Media::Tv, 2, Status::Watching, None).await;
        fixture.track(Media::Tv, 3, Status::Skipped, None).await;
        assert_eq!(fixture.ids(october).await, [2, 4, 5]);
    }

    #[tokio::test]
    async fn tracked_titles_stay_on_their_date() {
        let fixture = fixture().await;
        let mut show = Title::new(Media::Tv, 9, "Long Running", Category::TvSeries);
        show.released_on = Some("2019-03-01".into());
        let mut tx = fixture.db.write().await.unwrap();
        upsert(&mut tx, &[show], 1).await.unwrap();
        tx.commit().await.unwrap();
        // Tracked from its fourth season's premiere.
        fixture.track(Media::Tv, 9, Status::Watching, Some("2026-10-20")).await;
        assert_eq!(fixture.ids(Period::new(Media::Tv, 2026, 10).unwrap()).await, [9]);
        assert!(fixture.ids(Period::new(Media::Tv, 2019, 3).unwrap()).await.is_empty());
    }

    #[tokio::test]
    async fn popular_games_fill_the_day_around_tracked_ones() {
        let fixture = fixture().await;
        let october = Period::new(Media::Game, 2026, 10).unwrap();
        let game = |id: i64, category| Title::new(Media::Game, id, format!("Game {id}"), category);
        let mut titles: Vec<_> = (1..=14).map(|id| (game(id, Category::Steam), "2026-10-07")).collect();
        titles.push((game(50, Category::Nintendo), "2026-10-07"));
        fixture.window(october, "", titles).await;
        assert_eq!(fixture.ids(october).await, [(1..=12).collect::<Vec<_>>(), vec![50]].concat());

        fixture.track(Media::Game, 14, Status::Watching, None).await;
        assert_eq!(fixture.ids(october).await, [(1..=11).collect::<Vec<_>>(), vec![14, 50]].concat());

        fixture
            .settings
            .patch(&json!({ "shelves": { "game": { "categories": ["nintendo"] } } }))
            .await
            .unwrap();
        assert_eq!(fixture.ids(october).await, [50]);
    }
}
