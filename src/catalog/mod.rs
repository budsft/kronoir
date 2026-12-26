//! The timeline catalogue: which titles arrive in a season or month.

mod read;
mod store;

pub(crate) use read::GAMES_PER_DAY;
pub use read::{PeriodState, TimelinePage, TimelineYear};
pub(crate) use store::{Entry, Page, Window, lifetime};

use crate::{
    clock::now_ms,
    db::Db,
    domain::{
        media::{Category, Media, Period},
        settings::Settings,
    },
    error::Result,
    settings::SettingsStore,
};

/// One provider query that contributes to a period.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct Part {
    pub period: Period,
    /// A TV category, or empty.
    pub category: &'static str,
    /// Country and language filters, or empty.
    pub filter: String,
}

impl Part {
    /// The queries needed to show a period with the current settings.
    pub fn of(period: Period, settings: &Settings) -> Vec<Self> {
        let shelf = settings.shelf(period.media);
        let part = |category, filter| Self { period, category, filter };
        match period.media {
            Media::Anime | Media::Game => vec![part("", String::new())],
            Media::Movie => vec![part("", shelf.filter_key())],
            // What turns out to be no series was listed among them, so whoever
            // wants to see the rest needs that list as well.
            Media::Tv => Category::ALL
                .iter()
                .filter(|category| {
                    shelf.categories.contains(category)
                        || **category == Category::TvSeries
                            && shelf.categories.contains(&Category::TvOther)
                })
                .map(|category| part(category.as_str(), shelf.filter_key()))
                .collect(),
        }
    }

    /// The countries and languages in the filter.
    pub fn locale(&self) -> (Vec<String>, Vec<String>) {
        let list =
            |codes: &str| codes.split('|').filter(|code| !code.is_empty()).map(str::to_owned).collect();
        self.filter
            .split_once(':')
            .map_or_else(Default::default, |(countries, languages)| (list(countries), list(languages)))
    }
}

#[derive(Clone)]
pub struct Catalog {
    db: Db,
    settings: SettingsStore,
}

impl Catalog {
    pub fn new(db: Db, settings: SettingsStore) -> Self {
        Self { db, settings }
    }

    /// Seasons or months the owner opened, newest first.
    pub async fn added(&self, media: Media) -> Result<Vec<Period>> {
        let rows: Vec<(i16, u8)> = sqlx::query_as(
            "SELECT year, period FROM shelf_windows WHERE media = ?1 ORDER BY year DESC, period DESC",
        )
        .bind(media)
        .fetch_all(&self.db.read)
        .await?;
        Ok(rows.into_iter().map(|(year, number)| Period { media, year, number }).collect())
    }

    /// Keeps a period on the shelf, so jobs refresh it from now on.
    pub async fn add(&self, period: Period) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query(
            "INSERT INTO shelf_windows(media, year, period, added_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT DO NOTHING",
        )
        .bind(period.media)
        .bind(period.year)
        .bind(period.number)
        .bind(now_ms())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn remove(&self, period: Period) -> Result<()> {
        let mut tx = self.db.write().await?;
        sqlx::query("DELETE FROM shelf_windows WHERE media = ?1 AND year = ?2 AND period = ?3")
            .bind(period.media)
            .bind(period.year)
            .bind(period.number)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
