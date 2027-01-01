//! Everything the owner can configure, stored as one validated document.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    media::{Category, Media, text_enum},
    series::Genre,
};
use crate::error::{Error, Result};

text_enum! {
    Theme {
        System = "system",
        Noir = "noir",
        Black = "black",
        Paper = "paper",
        Plum = "plum",
        Breeze = "breeze",
    }
}
text_enum! {
    /// How a title opens from wherever its cover is.
    Details { Dialog = "dialog", Panel = "panel" }
}
text_enum! {
    /// How a title's dialog is laid out around its cover.
    DialogLook { Wide = "wide", Column = "column", Letterhead = "letterhead", Overhang = "overhang" }
}
text_enum! {
    /// What a compact card does when it is looked at: it opens until all of its
    /// cover is seen, or stays closed while its cover follows the pointer a little.
    CompactLook { Open = "open", Follow = "follow" }
}
text_enum! {
    /// Where a poster tells how long a game was played: in one pill with the date,
    /// in a lens on the cover, or under the name.
    PlaytimeLook { Pill = "pill", Lens = "lens", Name = "name" }
}
text_enum! {
    /// How a title is pointed out when somebody goes to it on a timeline: its
    /// cover beats, a line is drawn to it from the date, it shines in its own
    /// colours, the others make way, it is set down, or its edge is drawn.
    LandingLook {
        Heartbeat = "heartbeat",
        Date = "date",
        Light = "light",
        Wave = "wave",
        Down = "down",
        Trace = "trace",
    }
}
text_enum! { CoverSize { Small = "s", Medium = "m", Large = "l", ExtraLarge = "xl" } }
text_enum! {
    /// A shelf's own size, or the default for all shelves.
    SizeChoice { Default = "default", Small = "s", Medium = "m", Large = "l", ExtraLarge = "xl" }
}
text_enum! { Layout { Compact = "compact", Poster = "poster", Glass = "glass", Boxes = "boxes" } }
text_enum! {
    /// A shelf's own layout, or the default for all shelves.
    LayoutChoice { Default = "default", Compact = "compact", Poster = "poster", Glass = "glass", Boxes = "boxes" }
}
text_enum! { GlassTreatment { Studio = "studio", Optical = "optical", Echo = "echo" } }
text_enum! {
    /// Where the light behind a block of glass takes its colour from.
    GlassHighlight { Cover = "cover", Theme = "theme", Warm = "warm", Cool = "cool" }
}
text_enum! { ShelfVersion { A = "a", B = "b" } }
text_enum! { ShelfMaterial { Wood = "wood", Metal = "metal" } }
text_enum! { BoxOpening { Click = "click", Hover = "hover", Drag = "drag" } }
text_enum! { Direction { Ascending = "asc", Descending = "desc" } }
text_enum! { DateFormat { Relative = "relative", Exact = "exact" } }
text_enum! {
    DateField {
        Added = "added",
        Started = "started",
        Released = "released",
        Airing = "airing",
        Ended = "ended",
        LastAired = "last-aired",
        Upcoming = "upcoming",
        Completed = "completed",
        LastPlayed = "last-played",
    }
}
text_enum! {
    RatingSource {
        Kronoir = "kronoir",
        MyAnimeList = "myanimelist",
        Tmdb = "tmdb",
        Imdb = "imdb",
        RottenTomatoes = "rottentomatoes",
        Metacritic = "metacritic",
        Igdb = "igdb",
        Steam = "steam",
    }
}

/// One value per progress tab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct PerTab<T> {
    pub current: T,
    pub stash: T,
    pub upcoming: T,
    pub completed: T,
}

/// One value per separately sorted list. Only anime has an airing list, shown
/// above the rest of the current tab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct PerList<T> {
    pub current: T,
    pub stash: T,
    pub airing: T,
    pub upcoming: T,
    pub completed: T,
}

/// One value per group of titles that shares a date label. Airing and ended
/// titles are only told apart for anime.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct PerGroup<T> {
    pub current: T,
    pub stash: T,
    pub airing: T,
    pub ended: T,
    pub upcoming: T,
    pub completed: T,
}

/// How large covers are, by where they are.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct CoverSizes<T> {
    pub timeline: T,
    pub progress: T,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GlassSettings {
    pub highlight: bool,
    pub highlight_color: GlassHighlight,
    /// Mix all three treatments across the collection.
    pub random_treatment: bool,
    pub treatment: GlassTreatment,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BoxSettings {
    pub shelving: bool,
    pub shelf_version: ShelfVersion,
    pub shelf_material: ShelfMaterial,
    pub opening: BoxOpening,
    /// Lets the case be turned by dragging once it is out of the box.
    pub draggable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutSettings {
    pub details: Details,
    pub dialog: DialogLook,
    pub compact: CompactLook,
    pub playtime: PlaytimeLook,
    pub landing: LandingLook,
    pub sizes: CoverSizes<CoverSize>,
    pub views: PerTab<Layout>,
    pub glass: GlassSettings,
    pub boxes: BoxSettings,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(tag = "kind", rename_all = "kebab-case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum RatingBadge {
    /// The source's initials.
    Initials {
        framed: bool,
    },
    Image {
        url: String,
        framed: bool,
    },
    /// A mark from simpleicons.org. Empty colours mean the brand colour.
    SimpleIcon {
        slug: String,
        color: String,
        dark_color: String,
        framed: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RatingSettings {
    /// Sources without an entry show framed initials.
    pub badges: BTreeMap<RatingSource, RatingBadge>,
    /// The owner accepted responsibility for using third-party marks.
    pub artwork_acknowledged: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimelineSettings {
    pub show_skipped: bool,
    pub show_dropped: bool,
    /// Hide untracked Steam games with fewer reviews than the minimum.
    pub steam_minimum_enabled: bool,
    pub steam_minimum: u32,
    pub show_kids: bool,
    pub show_adult: bool,
    pub show_korean: bool,
    pub show_chinese: bool,
    /// Genres of TheTVDB that make a show a series. Without one it is "other".
    pub series_genres: Vec<Genre>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct Order {
    pub field: DateField,
    pub direction: Direction,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct DateLabel {
    pub field: DateField,
    pub format: DateFormat,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProgressSettings {
    pub order: PerList<Order>,
    pub limits: PerList<u8>,
    pub views: PerTab<LayoutChoice>,
    /// Overrides for this shelf; `None` follows the defaults.
    pub glass: Option<GlassSettings>,
    pub boxes: Option<BoxSettings>,
    /// The date shown on Compact, Poster and Glass cards.
    pub card_dates: PerGroup<DateLabel>,
    /// The date printed on TheBox labels.
    pub box_dates: PerGroup<DateLabel>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShelfSettings {
    pub enabled: bool,
    /// Unselected categories are hidden and do not count toward completion.
    pub categories: Vec<Category>,
    /// Offers all selected categories together, beside each of them.
    pub show_all: bool,
    /// ISO 3166-1 origin countries. Empty means any. TV and movies only.
    pub countries: Vec<String>,
    /// ISO 639-1 original languages. Empty means any. TV and movies only.
    pub languages: Vec<String>,
    pub sizes: CoverSizes<SizeChoice>,
    pub progress: ProgressSettings,
}

/// What happens with the play sessions that Krotrek sends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivitySettings {
    /// A game that is played goes into progress.
    pub start_played: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub theme: Theme,
    pub layout: LayoutSettings,
    pub ratings: RatingSettings,
    pub timeline: TimelineSettings,
    pub activity: ActivitySettings,
    pub shelves: Shelves,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(deny_unknown_fields)]
pub struct Shelves {
    pub anime: ShelfSettings,
    pub tv: ShelfSettings,
    pub movie: ShelfSettings,
    pub game: ShelfSettings,
}

impl<T> PerList<T> {
    fn iter(&self) -> impl Iterator<Item = (&'static str, &T)> {
        [
            ("current", &self.current),
            ("stash", &self.stash),
            ("airing", &self.airing),
            ("upcoming", &self.upcoming),
            ("completed", &self.completed),
        ]
        .into_iter()
    }
}

impl<T> PerGroup<T> {
    fn iter(&self) -> impl Iterator<Item = (&'static str, &T)> {
        [
            ("current", &self.current),
            ("stash", &self.stash),
            ("airing", &self.airing),
            ("ended", &self.ended),
            ("upcoming", &self.upcoming),
            ("completed", &self.completed),
        ]
        .into_iter()
    }
}

impl Default for GlassSettings {
    fn default() -> Self {
        Self {
            highlight: true,
            highlight_color: GlassHighlight::Theme,
            random_treatment: false,
            treatment: GlassTreatment::Studio,
        }
    }
}

impl Default for BoxSettings {
    fn default() -> Self {
        Self {
            shelving: true,
            shelf_version: ShelfVersion::A,
            shelf_material: ShelfMaterial::Wood,
            opening: BoxOpening::Hover,
            draggable: false,
        }
    }
}

impl Default for LayoutSettings {
    fn default() -> Self {
        Self {
            details: Details::Dialog,
            dialog: DialogLook::Letterhead,
            compact: CompactLook::Open,
            playtime: PlaytimeLook::Pill,
            landing: LandingLook::Heartbeat,
            sizes: CoverSizes { timeline: CoverSize::Medium, progress: CoverSize::Medium },
            views: PerTab {
                current: Layout::Compact,
                stash: Layout::Boxes,
                upcoming: Layout::Poster,
                completed: Layout::Glass,
            },
            glass: GlassSettings::default(),
            boxes: BoxSettings::default(),
        }
    }
}

impl Default for TimelineSettings {
    fn default() -> Self {
        Self {
            show_skipped: true,
            show_dropped: true,
            steam_minimum_enabled: false,
            steam_minimum: 100,
            show_kids: false,
            show_adult: false,
            show_korean: false,
            show_chinese: false,
            series_genres: Genre::defaults(),
        }
    }
}

impl ProgressSettings {
    pub fn defaults(media: Media) -> Self {
        let order = |field, direction| Order { field, direction };
        let relative = |field| DateLabel { field, format: DateFormat::Relative };
        let released = || DateLabel { field: DateField::Released, format: DateFormat::Exact };
        let current_order = match media {
            Media::Anime => DateField::Ended,
            Media::Tv => DateField::LastAired,
            Media::Movie => DateField::Released,
            Media::Game => DateField::LastPlayed,
        };
        let current_label = match media {
            Media::Anime => DateField::Started,
            _ => current_order,
        };
        Self {
            order: PerList {
                current: order(current_order, Direction::Descending),
                stash: order(DateField::Added, Direction::Descending),
                airing: order(DateField::Airing, Direction::Ascending),
                upcoming: order(DateField::Upcoming, Direction::Ascending),
                completed: order(DateField::Completed, Direction::Descending),
            },
            limits: PerList { current: 12, stash: 12, airing: 12, upcoming: 12, completed: 12 },
            views: PerTab {
                current: LayoutChoice::Default,
                stash: LayoutChoice::Default,
                upcoming: LayoutChoice::Default,
                completed: LayoutChoice::Default,
            },
            glass: None,
            boxes: None,
            card_dates: PerGroup {
                current: relative(current_label),
                stash: relative(DateField::Added),
                airing: relative(DateField::Airing),
                ended: relative(DateField::Ended),
                upcoming: relative(DateField::Upcoming),
                completed: relative(DateField::Completed),
            },
            box_dates: PerGroup {
                current: released(),
                stash: released(),
                airing: released(),
                ended: released(),
                upcoming: released(),
                completed: released(),
            },
        }
    }
}

impl ShelfSettings {
    fn defaults(media: Media) -> Self {
        Self {
            enabled: false,
            categories: media.default_categories().to_vec(),
            show_all: false,
            countries: Vec::new(),
            languages: Vec::new(),
            sizes: CoverSizes { timeline: SizeChoice::Default, progress: SizeChoice::Default },
            progress: ProgressSettings::defaults(media),
        }
    }

    /// Identifies the provider query these filters produce, e.g. `GB|US:en`.
    pub fn filter_key(&self) -> String {
        if self.countries.is_empty() && self.languages.is_empty() {
            return String::new();
        }
        format!("{}:{}", self.countries.join("|"), self.languages.join("|"))
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::System,
            layout: LayoutSettings::default(),
            ratings: RatingSettings::default(),
            timeline: TimelineSettings::default(),
            activity: ActivitySettings { start_played: true },
            shelves: Shelves {
                anime: ShelfSettings::defaults(Media::Anime),
                tv: ShelfSettings::defaults(Media::Tv),
                movie: ShelfSettings::defaults(Media::Movie),
                game: ShelfSettings::defaults(Media::Game),
            },
        }
    }
}

/// Date fields offered for a group. They differ by medium because not every
/// provider has every date.
fn date_fields(media: Media, group: &str, purpose: Purpose) -> Vec<DateField> {
    use DateField::*;
    match (group, purpose) {
        ("current" | "stash", purpose) => {
            let mut fields = vec![Added, Released];
            match media {
                Media::Anime if purpose == Purpose::Sort => fields.push(Ended),
                Media::Anime => fields.push(Started),
                Media::Tv => fields.push(LastAired),
                Media::Movie => {}
                Media::Game if purpose == Purpose::Sort => fields.push(LastPlayed),
                Media::Game => fields.extend([Started, LastPlayed]),
            }
            fields
        }
        ("airing", Purpose::Sort) => vec![Added, Airing],
        ("airing", Purpose::Label) => vec![Airing, Added, Released],
        ("ended", _) => vec![Ended, Added, Released],
        ("upcoming", Purpose::Sort) => vec![Added, Upcoming],
        ("upcoming", Purpose::Label) => vec![Upcoming, Added, Released],
        (_, Purpose::Sort) => vec![Added, Completed],
        (_, Purpose::Label) => vec![Completed, Added, Released],
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Purpose {
    Sort,
    Label,
}

fn invalid(message: impl Into<String>) -> Error {
    Error::bad_request("invalid_settings", message)
}

fn normalize_codes(codes: &mut Vec<String>, uppercase: bool) -> Result<()> {
    for code in codes.iter_mut() {
        if code.len() != 2 || !code.bytes().all(|byte| byte.is_ascii_alphabetic()) {
            return Err(invalid(format!("{code:?} is not a two-letter code")));
        }
        *code = if uppercase { code.to_ascii_uppercase() } else { code.to_ascii_lowercase() };
    }
    codes.sort();
    codes.dedup();
    Ok(())
}

impl RatingBadge {
    fn validate(&mut self) -> Result<()> {
        match self {
            Self::Initials { .. } => Ok(()),
            Self::Image { url, .. } => {
                let parsed = url::Url::parse(url.trim())
                    .map_err(|_| invalid("the badge image needs a full http(s) address"))?;
                if !matches!(parsed.scheme(), "http" | "https")
                    || !parsed.username().is_empty()
                    || parsed.password().is_some()
                    || url.len() > 2048
                {
                    return Err(invalid("the badge image needs a full http(s) address"));
                }
                *url = parsed.to_string();
                Ok(())
            }
            Self::SimpleIcon { slug, color, dark_color, .. } => {
                *slug = slug.trim().to_ascii_lowercase();
                if slug.is_empty()
                    || slug.len() > 100
                    || !slug.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
                {
                    return Err(invalid("a Simple Icons name has only letters and digits"));
                }
                for value in [color, dark_color] {
                    *value = value.trim().trim_start_matches('#').to_ascii_lowercase();
                    let hex = matches!(value.len(), 3 | 4 | 6 | 8)
                        && value.bytes().all(|byte| byte.is_ascii_hexdigit());
                    let name = value.len() <= 30 && value.bytes().all(|byte| byte.is_ascii_lowercase());
                    if !value.is_empty() && !hex && !name {
                        return Err(invalid("a badge colour is a hex value or a CSS colour name"));
                    }
                }
                Ok(())
            }
        }
    }
}

impl ShelfSettings {
    fn validate(&mut self, media: Media) -> Result<()> {
        // Keep the display order and drop repeats.
        let chosen: Vec<_> =
            media.categories().iter().copied().filter(|item| self.categories.contains(item)).collect();
        if chosen.is_empty() || self.categories.iter().any(|item| !media.categories().contains(item)) {
            return Err(invalid(format!("choose at least one category for {}", media.label())));
        }
        self.categories = chosen;
        normalize_codes(&mut self.countries, true)?;
        normalize_codes(&mut self.languages, false)?;
        if !matches!(media, Media::Tv | Media::Movie)
            && !(self.countries.is_empty() && self.languages.is_empty())
        {
            return Err(invalid("only TV and movies can be filtered by country and language"));
        }
        if self.progress.limits.iter().any(|(_, limit)| !(1..=100).contains(limit)) {
            return Err(invalid("a list can show 1 to 100 titles"));
        }
        for (group, order) in self.progress.order.iter() {
            if !date_fields(media, group, Purpose::Sort).contains(&order.field) {
                return Err(invalid(format!("{} titles cannot be sorted by {}", group, order.field)));
            }
        }
        for dates in [&self.progress.card_dates, &self.progress.box_dates] {
            for (group, label) in dates.iter() {
                if !date_fields(media, group, Purpose::Label).contains(&label.field) {
                    return Err(invalid(format!("{} titles cannot show {}", group, label.field)));
                }
            }
        }
        Ok(())
    }
}

impl Settings {
    pub fn shelf(&self, media: Media) -> &ShelfSettings {
        match media {
            Media::Anime => &self.shelves.anime,
            Media::Tv => &self.shelves.tv,
            Media::Movie => &self.shelves.movie,
            Media::Game => &self.shelves.game,
        }
    }

    pub fn shelf_mut(&mut self, media: Media) -> &mut ShelfSettings {
        match media {
            Media::Anime => &mut self.shelves.anime,
            Media::Tv => &mut self.shelves.tv,
            Media::Movie => &mut self.shelves.movie,
            Media::Game => &mut self.shelves.game,
        }
    }

    pub fn validate(mut self) -> Result<Self> {
        for media in Media::ALL {
            self.shelf_mut(*media).validate(*media)?;
        }
        if self.timeline.steam_minimum > 99_999 {
            return Err(invalid("the review minimum is at most 99,999"));
        }
        let genres = &mut self.timeline.series_genres;
        genres.sort();
        genres.dedup();
        if genres.is_empty() {
            return Err(invalid("choose at least one genre for series"));
        }
        for badge in self.ratings.badges.values_mut() {
            badge.validate()?;
        }
        // Framed initials are what a source without an entry shows.
        self.ratings.badges.retain(|_, badge| *badge != RatingBadge::Initials { framed: true });
        let custom = |badge: &RatingBadge| !matches!(badge, RatingBadge::Initials { .. });
        if self.ratings.badges.values().any(custom) && !self.ratings.artwork_acknowledged {
            return Err(invalid("accept the note about third-party marks first"));
        }
        Ok(self)
    }

    /// Applies a JSON merge patch (RFC 7396) and validates the result.
    pub fn patched(&self, patch: &Value) -> Result<Self> {
        let mut document = serde_json::to_value(self)?;
        merge(&mut document, patch);
        serde_json::from_value::<Self>(document)
            .map_err(|error| invalid(format!("unknown or invalid setting: {error}")))?
            .validate()
    }

    /// Reads a stored document, keeping defaults for anything it lacks. A
    /// document from a newer or older version must not stop the server.
    pub fn from_stored(stored: &str) -> Self {
        let defaults = Self::default();
        serde_json::from_str::<Value>(stored)
            .ok()
            .and_then(|value| defaults.patched(&value).ok())
            .unwrap_or_else(|| {
                tracing::warn!("stored settings could not be read; using defaults");
                defaults
            })
    }
}

fn merge(target: &mut Value, patch: &Value) {
    let Value::Object(patch) = patch else {
        *target = patch.clone();
        return;
    };
    if !target.is_object() {
        *target = Value::Object(Default::default());
    }
    let Value::Object(target) = target else { return };
    for (key, value) in patch {
        // Optional overrides are stored as explicit nulls, so null is a value
        // for them and "remove" only for map entries such as badges.
        if value.is_null() && !matches!(key.as_str(), "glass" | "boxes") {
            target.remove(key);
        } else {
            merge(target.entry(key.clone()).or_insert(Value::Null), value);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn defaults_are_valid_and_survive_storage() {
        let settings = Settings::default().validate().unwrap();
        let stored = serde_json::to_string(&settings).unwrap();
        assert_eq!(Settings::from_stored(&stored), settings);
        assert_eq!(Settings::from_stored("{}"), settings);
        assert_eq!(Settings::from_stored("not json"), settings);
        // A document from before there were sizes and looks keeps everything it has.
        let mut older: Value = serde_json::from_str(&stored).unwrap();
        older["theme"] = json!("black");
        older["layout"].as_object_mut().unwrap().retain(|key, _| {
            !["sizes", "dialog", "compact", "playtime", "landing"].contains(&key.as_str())
        });
        older["shelves"]["tv"].as_object_mut().unwrap().remove("sizes");
        let read = Settings::from_stored(&older.to_string());
        assert_eq!((read.theme, &read.layout), (Theme::Black, &settings.layout));
    }

    #[test]
    fn patches_change_only_what_they_name() {
        let settings = Settings::default();
        let changed = settings
            .patched(&json!({
                "theme": "paper",
                "shelves": { "tv": { "enabled": true, "countries": ["us", "GB", "us"] } },
            }))
            .unwrap();
        assert_eq!(changed.theme, Theme::Paper);
        assert_eq!(changed.shelves.tv.countries, ["GB", "US"]);
        assert_eq!(changed.shelves.tv.filter_key(), "GB|US:");
        assert_eq!(changed.shelves.anime, settings.shelves.anime);
        assert_eq!(changed.layout, settings.layout);
    }

    #[test]
    fn shelf_overrides_can_be_set_and_cleared() {
        let glass = json!({ "highlight": false, "highlightColor": "warm", "randomTreatment": true, "treatment": "echo" });
        let settings = Settings::default()
            .patched(&json!({ "shelves": { "game": { "progress": { "glass": glass } } } }))
            .unwrap();
        assert!(settings.shelves.game.progress.glass.is_some());
        let cleared = settings
            .patched(&json!({ "shelves": { "game": { "progress": { "glass": null } } } }))
            .unwrap();
        assert!(cleared.shelves.game.progress.glass.is_none());
    }

    #[test]
    fn invalid_patches_are_rejected() {
        for patch in [
            json!({ "theme": "plum-dark" }),
            json!({ "unknown": 1 }),
            json!({ "shelves": { "tv": { "categories": [] } } }),
            json!({ "shelves": { "tv": { "categories": ["steam"] } } }),
            json!({ "shelves": { "anime": { "countries": ["JP"] } } }),
            json!({ "shelves": { "movie": { "languages": ["eng"] } } }),
            json!({ "shelves": { "movie": { "progress": { "limits": { "current": 0 } } } } }),
            json!({ "shelves": { "movie": { "progress": { "order": { "current": { "field": "last-played" } } } } } }),
            json!({ "timeline": { "steamMinimum": 100_000 } }),
            json!({ "timeline": { "seriesGenres": [] } }),
            json!({ "timeline": { "seriesGenres": ["Scripted"] } }),
            json!({ "ratings": { "badges": { "imdb": { "kind": "image", "url": "javascript:alert(1)", "framed": true } }, "artworkAcknowledged": true } }),
            // Custom marks need the acknowledgement.
            json!({ "ratings": { "badges": { "imdb": { "kind": "simple-icon", "slug": "imdb", "color": "", "darkColor": "", "framed": true } } } }),
        ] {
            assert!(Settings::default().patched(&patch).is_err(), "{patch}");
        }
    }

    #[test]
    fn badges_can_be_added_and_removed() {
        let settings = Settings::default()
            .patched(&json!({ "ratings": { "artworkAcknowledged": true, "badges": {
                "imdb": { "kind": "simple-icon", "slug": " IMDb ", "color": "#F5C518", "darkColor": "", "framed": false }
            } } }))
            .unwrap();
        assert_eq!(
            settings.ratings.badges[&RatingSource::Imdb],
            RatingBadge::SimpleIcon {
                slug: "imdb".into(),
                color: "f5c518".into(),
                dark_color: String::new(),
                framed: false
            }
        );
        let removed = settings.patched(&json!({ "ratings": { "badges": { "imdb": null } } })).unwrap();
        assert!(removed.ratings.badges.is_empty());
    }
}
