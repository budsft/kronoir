//! Translates the settings of the old Kronoir.

use serde_json::{Map, Value, json};

use crate::domain::{
    media::{Media, Period},
    settings::Settings,
};

/// Copies the values that exist, under their new names.
fn renamed(old: &Value, names: &[(&str, &str)]) -> Value {
    let values = names.iter().filter_map(|(from, to)| Some(((*to).into(), old.get(from)?.clone())));
    Value::Object(values.collect::<Map<_, _>>())
}

/// Translates a value by a list of pairs and keeps what is not listed.
fn translated(value: &Value, names: &[(&str, &str)]) -> Value {
    let text = value.as_str().unwrap_or_default();
    names.iter().find(|(from, _)| *from == text).map_or_else(|| value.clone(), |(_, to)| json!(to))
}

fn entries(value: &Value) -> impl Iterator<Item = (&String, &Value)> {
    value.as_object().into_iter().flatten()
}

fn items(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn view(old: &Value) -> Value {
    translated(old, &[("global", "default"), ("glass-v2", "glass"), ("glass-v3", "glass")])
}

fn glass(old: &Value) -> Value {
    let names = [
        ("highlightEnabled", "highlight"),
        ("highlightColor", "highlightColor"),
        ("randomTreatment", "randomTreatment"),
        ("treatment", "treatment"),
    ];
    let mut glass = renamed(old, &names);
    if let Some(color) = glass.get_mut("highlightColor") {
        *color =
            translated(color, &[("default", "cover"), ("warm-sun", "warm"), ("plum-aura", "theme")]);
    }
    glass
}

fn boxes(old: &Value) -> Value {
    let names = [
        ("useShelvingSystem", "shelving"),
        ("shelfVersion", "shelfVersion"),
        ("shelfMaterial", "shelfMaterial"),
        ("openMechanism", "opening"),
        ("draggableItem", "draggable"),
    ];
    renamed(old, &names)
}

fn badge(old: &Value) -> Value {
    let kind = translated(&old["kind"], &[("url", "image"), ("simple-icons", "simple-icon")]);
    let names = [
        ("url", "url"),
        ("slug", "slug"),
        ("color", "color"),
        ("darkModeColor", "darkColor"),
        ("circularBackground", "framed"),
    ];
    let mut badge = renamed(old, &names);
    badge["kind"] = kind;
    badge
}

/// A shelf's own changes: one for each value, so that a single one that is
/// not possible any more does not take the others with it.
fn progress(media: &str, old: &Value) -> Vec<Value> {
    let mut found = Vec::new();
    let mut add = |section: &str, key: &str, value: Value| {
        found.push(json!({ "shelves": { media: { "progress": { section: { key: value } } } } }));
    };
    for (from, to) in [
        ("listingOrder", "order"),
        ("itemLimits", "limits"),
        ("coverDates", "cardDates"),
        ("boxDates", "boxDates"),
    ] {
        for (key, value) in entries(&old[from]) {
            add(to, key, value.clone());
        }
    }
    for (key, value) in entries(&old["layouts"]) {
        add("views", key, view(value));
    }
    for (from, to, translate) in
        [("glass", "glass", glass as fn(&Value) -> Value), ("box", "boxes", boxes)]
    {
        if old[from].is_object() {
            let value = translate(&old[from]);
            found.push(json!({ "shelves": { media: { "progress": { to: value } } } }));
        }
    }
    found
}

fn categories(old: &Value, media: &str) -> Value {
    let names: &[(&str, &str)] = match media {
        "anime" => &[("anime", "series"), ("movie", "anime-movie")],
        _ => &[("tv-etc", "tv-other")],
    };
    let chosen: Vec<Value> =
        items(old).filter(|name| *name != "all").map(|name| translated(name, names)).collect();
    // "All" on its own meant every category.
    if !chosen.is_empty() {
        return Value::Array(chosen);
    }
    let all = media.parse::<Media>().map(Media::categories).unwrap_or_default();
    all.iter().map(|category| category.as_str()).collect()
}

/// The settings as merge patches for the new document.
fn patches(shelf: &Value, global: &Value) -> Vec<Value> {
    let mut patches: Vec<Value> = items(&shelf["enabledMedia"])
        .filter_map(Value::as_str)
        .map(|media| json!({ "shelves": { media: { "enabled": true } } }))
        .collect();
    let timeline = [
        ("showSkipped", "showSkipped"),
        ("showDropped", "showDropped"),
        ("showKids", "showKids"),
        ("showAdult", "showAdult"),
        ("showKorean", "showKorean"),
        ("showChinese", "showChinese"),
        ("steamReviewFilter", "steamMinimumEnabled"),
        ("steamReviewMinimum", "steamMinimum"),
    ];
    patches.push(json!({ "timeline": renamed(shelf, &timeline) }));
    for (media, chosen) in entries(&shelf["timelineCategories"]) {
        patches.push(json!({ "shelves": { media: { "categories": categories(chosen, media) } } }));
    }
    for (from, media, to) in [
        ("tvOriginCountries", "tv", "countries"),
        ("tvOriginalLanguages", "tv", "languages"),
        ("movieOriginCountries", "movie", "countries"),
        ("movieOriginalLanguages", "movie", "languages"),
    ] {
        if shelf[from].is_array() {
            patches.push(json!({ "shelves": { media: { to: shelf[from] } } }));
        }
    }
    for (media, old) in entries(&shelf["progressSettings"]) {
        patches.extend(progress(media, old));
    }

    let themes = [("plum-dark", "plum"), ("obsidian", "black"), ("plum-light", "paper")];
    if global["theme"].is_string() {
        patches.push(json!({ "theme": translated(&global["theme"], &themes) }));
    }
    for (tab, value) in entries(&global["progressViews"]) {
        patches.push(json!({ "layout": { "views": { tab: view(value) } } }));
    }
    if global["progressGlass"].is_object() {
        patches.push(json!({ "layout": { "glass": glass(&global["progressGlass"]) } }));
    }
    if global["progressBox"].is_object() {
        patches.push(json!({ "layout": { "boxes": boxes(&global["progressBox"]) } }));
    }
    if global["customArtworkAcknowledged"] == true {
        patches.push(json!({ "ratings": { "artworkAcknowledged": true } }));
    }
    for (source, old) in entries(&global["ratingLogos"]) {
        patches.push(json!({ "ratings": { "badges": { source: badge(old) } } }));
    }
    patches
}

/// The old settings as far as they still exist, and what does not fit.
pub(super) fn translate(shelf: &Value, global: &Value) -> (Settings, Vec<String>) {
    let mut settings = Settings::default();
    let mut left_out = Vec::new();
    for patch in patches(shelf, global) {
        match settings.patched(&patch) {
            Ok(changed) => settings = changed,
            Err(error) => left_out.push(format!("the setting {patch}: {error}")),
        }
    }
    (settings, left_out)
}

/// Takes the old value wherever the current one was never changed.
pub(super) fn fill_in(current: Value, default: &Value, old: &Value) -> Value {
    match (current, default, old) {
        (Value::Object(current), Value::Object(_), Value::Object(_)) => {
            let filled = current.into_iter().map(|(key, value)| {
                let filled = fill_in(value, &default[&key], &old[&key]);
                (key, filled)
            });
            Value::Object(filled.collect())
        }
        (current, default, old) if current == *default => old.clone(),
        (current, ..) => current,
    }
}

/// How many single values differ between two documents of the same shape.
pub(super) fn differences(before: &Value, after: &Value) -> usize {
    match (before, after) {
        (Value::Object(before), Value::Object(after)) => after
            .iter()
            .map(|(key, value)| differences(before.get(key).unwrap_or(&Value::Null), value))
            .sum(),
        _ => usize::from(before != after),
    }
}

/// The seasons and months that were opened.
pub(super) fn periods(shelf: &Value) -> Vec<Period> {
    const SEASONS: [&str; 4] = ["Winter", "Spring", "Summer", "Fall"];
    let mut periods = Vec::new();
    for added in items(&shelf["addedTimelineYears"]) {
        let media = added["mediaType"].as_str().and_then(|media| media.parse::<Media>().ok());
        let year = added["year"].as_i64().and_then(|year| i16::try_from(year).ok());
        let (Some(media), Some(year)) = (media, year) else { continue };
        let numbers: Vec<u8> = if media.uses_seasons() {
            items(&added["seasons"])
                .filter_map(|name| SEASONS.iter().position(|season| *name == **season))
                .map(|index| index as u8 + 1)
                .collect()
        } else {
            items(&added["months"])
                .filter_map(Value::as_u64)
                .filter_map(|month| u8::try_from(month).ok())
                .collect()
        };
        periods.extend(numbers.into_iter().filter_map(|number| Period::new(media, year, number).ok()));
    }
    periods
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::settings::Settings;

    fn applied(shelf: Value, global: Value) -> Settings {
        let (settings, left_out) = translate(&shelf, &global);
        assert!(left_out.is_empty(), "{left_out:?}");
        settings
    }

    #[test]
    fn every_old_setting_has_its_place() {
        let shelf = json!({
            "enabledMedia": ["anime", "game"], "showKids": true, "showSkipped": false,
            "steamReviewFilter": true, "steamReviewMinimum": 300, "steamReviewAutoCollect": true,
            "timelineCategories": { "anime": ["movie", "all"], "tv": ["tv-documentary", "tv-etc"], "game": ["all"] },
            "tvOriginCountries": ["JP"], "movieOriginalLanguages": ["en", "fr"],
            "progressSettings": { "game": {
                "listingOrder": { "current": { "field": "added", "direction": "asc" } },
                "itemLimits": { "completed": 40 },
                "layouts": { "stash": "global", "current": "glass-v2" },
                "glass": { "highlightEnabled": false, "highlightColor": "warm-sun", "randomTreatment": true, "treatment": "echo" },
                "box": null,
                "coverDates": { "completed": { "field": "released", "format": "exact" } },
                "boxDates": { "stash": { "field": "added", "format": "relative" } },
            } },
        });
        let global = json!({
            "theme": "obsidian", "customArtworkAcknowledged": true,
            "ratingLogos": {
                "imdb": { "kind": "simple-icons", "slug": "imdb", "color": "f5c518", "darkModeColor": "", "circularBackground": false },
                "steam": { "kind": "url", "url": "https://example.com/steam.svg", "circularBackground": true },
                "tmdb": { "kind": "initials", "circularBackground": false },
            },
            "progressViews": { "current": "boxes" },
            "progressGlass": { "highlightEnabled": true, "highlightColor": "plum-aura", "randomTreatment": false, "treatment": "optical" },
            "progressBox": { "useShelvingSystem": false, "shelfVersion": "b", "shelfMaterial": "metal", "openMechanism": "drag", "draggableItem": true },
        });
        let settings = serde_json::to_value(applied(shelf, global)).unwrap();
        assert_eq!(settings["theme"], "black");
        assert_eq!(settings["timeline"]["steamMinimum"], 300);
        assert_eq!(settings["timeline"]["steamMinimumEnabled"], true);
        assert_eq!(settings["timeline"]["showSkipped"], false);
        let shelves = &settings["shelves"];
        assert_eq!(
            (&shelves["anime"]["enabled"], &shelves["tv"]["enabled"]),
            (&json!(true), &json!(false))
        );
        assert_eq!(shelves["anime"]["categories"], json!(["anime-movie"]));
        assert_eq!(shelves["tv"]["categories"], json!(["tv-documentary", "tv-other"]));
        assert_eq!(shelves["game"]["categories"], json!(["steam", "nintendo", "playstation"]));
        assert_eq!(shelves["tv"]["countries"], json!(["JP"]));
        assert_eq!(shelves["movie"]["languages"], json!(["en", "fr"]));
        let game = &shelves["game"]["progress"];
        assert_eq!(game["order"]["current"], json!({ "field": "added", "direction": "asc" }));
        assert_eq!(game["limits"]["completed"], 40);
        assert_eq!(
            (&game["views"]["stash"], &game["views"]["current"]),
            (&json!("default"), &json!("glass"))
        );
        assert_eq!(game["glass"]["highlightColor"], "warm");
        assert_eq!(game["boxes"], Value::Null);
        assert_eq!(game["cardDates"]["completed"], json!({ "field": "released", "format": "exact" }));
        assert_eq!(game["boxDates"]["stash"], json!({ "field": "added", "format": "relative" }));
        assert_eq!(settings["layout"]["views"]["current"], "boxes");
        assert_eq!(settings["layout"]["glass"]["highlightColor"], "theme");
        assert_eq!(
            settings["layout"]["boxes"],
            json!({ "shelving": false, "shelfVersion": "b", "shelfMaterial": "metal", "opening": "drag", "draggable": true })
        );
        assert_eq!(settings["ratings"]["badges"]["imdb"]["kind"], "simple-icon");
        assert_eq!(settings["ratings"]["badges"]["steam"]["kind"], "image");
        assert_eq!(
            settings["ratings"]["badges"]["tmdb"],
            json!({ "kind": "initials", "framed": false })
        );
    }

    #[test]
    fn missing_or_odd_settings_change_nothing() {
        assert_eq!(applied(Value::Null, Value::Null), Settings::default());
        assert_eq!(applied(json!([]), json!("text")), Settings::default());
    }

    #[test]
    fn what_no_longer_fits_is_named_and_the_rest_taken() {
        let limits = json!({ "current": 20, "completed": 900 });
        let shelf = json!({ "progressSettings": { "tv": { "itemLimits": limits } } });
        let (settings, left_out) = translate(&shelf, &json!({ "theme": "neon" }));
        assert_eq!(settings.shelves.tv.progress.limits.current, 20);
        assert_eq!(left_out.len(), 2, "{left_out:?}");
    }

    #[test]
    fn only_what_was_never_changed_is_filled_in() {
        let default =
            json!({ "theme": "system", "timeline": { "showKids": false, "steamMinimum": 100 } });
        let old = json!({ "theme": "black", "timeline": { "showKids": true, "steamMinimum": 300 } });
        let current =
            json!({ "theme": "paper", "timeline": { "showKids": false, "steamMinimum": 100 } });
        let expected =
            json!({ "theme": "paper", "timeline": { "showKids": true, "steamMinimum": 300 } });
        assert_eq!(fill_in(current, &default, &old), expected);
        // Again: nothing is left to fill in.
        assert_eq!(fill_in(expected.clone(), &default, &old), expected);
    }

    #[test]
    fn opened_seasons_and_months_are_found() {
        let shelf = json!({ "addedTimelineYears": [
            { "mediaType": "anime", "year": 2026, "seasons": ["Summer", "Fall"], "months": [] },
            { "mediaType": "game", "year": 2021, "seasons": [], "months": [5, 13] },
            { "mediaType": "book", "year": 2021, "seasons": [], "months": [1] },
            { "mediaType": "tv", "year": 2020, "seasons": [], "months": [] },
        ] });
        let found: Vec<_> = periods(&shelf)
            .into_iter()
            .map(|period| (period.media, period.year, period.number))
            .collect();
        assert_eq!(found, [(Media::Anime, 2026, 3), (Media::Anime, 2026, 4), (Media::Game, 2021, 5)]);
    }
}
