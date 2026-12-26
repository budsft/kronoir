use crate::error::Error;

/// Implements the text form shared by the database, URLs and JSON.
macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($(#[$variant_meta:meta])* $variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(
            Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord,
            serde::Serialize, serde::Deserialize,
        )]
        #[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
        pub enum $name { $($(#[$variant_meta])* #[serde(rename = $text)] $variant),+ }

        impl $name {
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];

            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),+ }
            }
        }

        impl std::str::FromStr for $name {
            type Err = $crate::error::Error;

            fn from_str(value: &str) -> Result<Self, $crate::error::Error> {
                match value {
                    $($text => Ok(Self::$variant),)+
                    _ => Err($crate::error::Error::bad_request(
                        "invalid_value",
                        format!("{value:?} is not a known {}", stringify!($name)),
                    )),
                }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str(self.as_str())
            }
        }

        impl sqlx::Type<sqlx::Sqlite> for $name {
            fn type_info() -> sqlx::sqlite::SqliteTypeInfo {
                <str as sqlx::Type<sqlx::Sqlite>>::type_info()
            }

            fn compatible(ty: &sqlx::sqlite::SqliteTypeInfo) -> bool {
                <str as sqlx::Type<sqlx::Sqlite>>::compatible(ty)
            }
        }

        impl<'q> sqlx::Encode<'q, sqlx::Sqlite> for $name {
            fn encode_by_ref(
                &self,
                buffer: &mut <sqlx::Sqlite as sqlx::Database>::ArgumentBuffer,
            ) -> Result<sqlx::encode::IsNull, sqlx::error::BoxDynError> {
                <&'static str as sqlx::Encode<'q, sqlx::Sqlite>>::encode(self.as_str(), buffer)
            }
        }

        impl<'r> sqlx::Decode<'r, sqlx::Sqlite> for $name {
            fn decode(
                value: <sqlx::Sqlite as sqlx::Database>::ValueRef<'r>,
            ) -> Result<Self, sqlx::error::BoxDynError> {
                Ok(<&str as sqlx::Decode<sqlx::Sqlite>>::decode(value)?.parse()?)
            }
        }
    };
}
pub(crate) use text_enum;

text_enum! {
    Media { Anime = "anime", Tv = "tv", Movie = "movie", Game = "game" }
}

text_enum! {
    /// The groups a timeline can be narrowed to. Each title has exactly one.
    Category {
        Series = "series",
        AnimeMovie = "anime-movie",
        TvSeries = "tv-series",
        TvDocumentary = "tv-documentary",
        TvOther = "tv-other",
        Movie = "movie",
        Steam = "steam",
        Nintendo = "nintendo",
        Playstation = "playstation",
    }
}

text_enum! {
    /// `planned` is shown as "Not started".
    Status {
        Planned = "planned",
        Watching = "watching",
        Stashed = "stashed",
        Finished = "finished",
        Skipped = "skipped",
        Dropped = "dropped",
    }
}

text_enum! {
    /// Where an anime was produced, when it is recognisably not Japanese.
    Origin { Korean = "korean", Chinese = "chinese" }
}

impl Media {
    /// Anime timelines are divided into seasons, everything else into months.
    pub const fn uses_seasons(self) -> bool {
        matches!(self, Self::Anime)
    }

    pub const fn periods(self) -> u8 {
        if self.uses_seasons() { 4 } else { 12 }
    }

    pub const fn categories(self) -> &'static [Category] {
        match self {
            Self::Anime => &[Category::Series, Category::AnimeMovie],
            Self::Tv => &[Category::TvSeries, Category::TvDocumentary, Category::TvOther],
            Self::Movie => &[Category::Movie],
            Self::Game => &[Category::Steam, Category::Nintendo, Category::Playstation],
        }
    }

    pub const fn default_categories(self) -> &'static [Category] {
        match self {
            // Everything that is no series stays out until asked for.
            Self::Tv => &[Category::TvSeries, Category::TvDocumentary],
            _ => self.categories(),
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Anime => "Anime",
            Self::Tv => "TV",
            Self::Movie => "Movies",
            Self::Game => "Games",
        }
    }
}

impl Status {
    /// The title needs no more attention on a timeline.
    pub const fn is_settled(self) -> bool {
        matches!(self, Self::Finished | Self::Skipped | Self::Dropped)
    }
}

/// One season or month of one shelf.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Period {
    pub media: Media,
    pub year: i16,
    pub number: u8,
}

impl Period {
    pub fn new(media: Media, year: i16, number: u8) -> Result<Self, Error> {
        if !(1970..=2100).contains(&year) || number < 1 || number > media.periods() {
            return Err(Error::bad_request("invalid_period", "that season or month does not exist"));
        }
        Ok(Self { media, year, number })
    }

    /// The period containing a date.
    pub fn containing(media: Media, date: jiff::civil::Date) -> Self {
        let month = date.month() as u8;
        let number = if media.uses_seasons() { (month - 1) / 3 + 1 } else { month };
        Self { media, year: date.year(), number }
    }

    /// First day of the period and first day after it.
    pub fn bounds(self) -> (jiff::civil::Date, jiff::civil::Date) {
        let (month, length) =
            if self.media.uses_seasons() { ((self.number - 1) * 3 + 1, 3) } else { (self.number, 1) };
        let start = jiff::civil::date(self.year, month as i8, 1);
        (start, start.saturating_add(jiff::Span::new().months(length)))
    }

    pub fn contains(self, iso_date: &str) -> bool {
        let (start, end) = self.bounds();
        iso_date >= start.to_string().as_str() && iso_date < end.to_string().as_str()
    }

    pub const fn season_name(self) -> &'static str {
        match self.number {
            1 => "winter",
            2 => "spring",
            3 => "summer",
            _ => "fall",
        }
    }
}

/// Two dates that are further apart are not about the same premiere: one of the
/// sources counts the seasons differently, or counts a preview.
const SAME_PREMIERE: i32 = 3;

/// The day a season starts. TMDB is often a day early with streaming shows, so
/// TheTVDB has the last word as long as both mean the same premiere.
pub fn premiere_date(tmdb: &str, tvdb: Option<&str>) -> String {
    let day = |date: &str| date.parse::<jiff::civil::Date>().ok();
    tvdb.filter(|tvdb| {
        day(tmdb)
            .zip(day(tvdb))
            .is_some_and(|(tmdb, tvdb)| (tvdb - tmdb).get_days().abs() <= SAME_PREMIERE)
    })
    .unwrap_or(tmdb)
    .to_owned()
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;

    #[test]
    fn periods_cover_seasons_and_months() {
        let fall = Period::new(Media::Anime, 2026, 4).unwrap();
        assert_eq!(fall.bounds(), (date(2026, 10, 1), date(2027, 1, 1)));
        assert_eq!(fall.season_name(), "fall");
        assert!(fall.contains("2026-12-31"));
        assert!(!fall.contains("2027-01-01"));

        let february = Period::new(Media::Movie, 2028, 2).unwrap();
        assert_eq!(february.bounds(), (date(2028, 2, 1), date(2028, 3, 1)));
        assert!(february.contains("2028-02-29"));

        assert!(Period::new(Media::Anime, 2026, 5).is_err());
        assert!(Period::new(Media::Game, 2026, 0).is_err());
        assert!(Period::new(Media::Game, 1969, 1).is_err());
        assert_eq!(Period::containing(Media::Anime, date(2026, 6, 30)).number, 2);
        assert_eq!(Period::containing(Media::Tv, date(2026, 6, 30)).number, 6);
    }

    #[test]
    fn text_forms_round_trip() {
        for status in Status::ALL {
            assert_eq!(status.as_str().parse::<Status>().unwrap(), *status);
            assert_eq!(serde_json::to_value(status).unwrap(), status.as_str());
        }
        assert!("unknown".parse::<Media>().is_err());
    }

    #[test]
    fn a_premiere_is_corrected_by_a_few_days_at_most() {
        let corrected = |tvdb| premiere_date("2026-12-31", tvdb);
        assert_eq!(corrected(Some("2027-01-01")), "2027-01-01");
        assert_eq!(corrected(Some("2026-12-28")), "2026-12-28");
        assert_eq!(corrected(Some("2027-01-04")), "2026-12-31");
        assert_eq!(corrected(Some("2025-12-31")), "2026-12-31");
        assert_eq!(corrected(None), "2026-12-31");
    }
}
