//! Finds titles by name, forgiving small mistakes.

use std::cmp::Reverse;

use crate::{
    covers,
    db::Db,
    domain::media::{Media, Status},
    error::Result,
    titles::{self, TitleCard},
};

const LIMIT: usize = 8;

/// Lower case letters and digits, with single spaces between the words.
fn plain(text: &str) -> String {
    let mut words = String::with_capacity(text.len());
    for c in text.chars().flat_map(char::to_lowercase) {
        if let Some(c) = without_accent(c) {
            words.push(c);
        } else if !words.ends_with(' ') && !words.is_empty() {
            words.push(' ');
        }
    }
    words.truncate(words.trim_end().len());
    words
}

/// The base letter of the accented Latin letters titles use, other letters as
/// they are, and nothing for punctuation.
fn without_accent(c: char) -> Option<char> {
    let base = match c {
        'à'..='å' | 'ā' | 'ă' | 'ą' => 'a',
        'ç' | 'ć' | 'č' => 'c',
        'è'..='ë' | 'ē' | 'ę' | 'ě' => 'e',
        'ì'..='ï' | 'ī' | 'ı' => 'i',
        'ñ' | 'ń' | 'ň' => 'n',
        'ò'..='ö' | 'ø' | 'ō' | 'ő' => 'o',
        'ù'..='ü' | 'ū' | 'ů' | 'ű' => 'u',
        'ý' | 'ÿ' => 'y',
        'š' | 'ś' | 'ş' => 's',
        'ž' | 'ź' | 'ż' => 'z',
        'ł' => 'l',
        c if c.is_alphanumeric() => c,
        _ => return None,
    };
    Some(base)
}

/// Edits needed to turn one word into the other.
fn distance(one: &[char], other: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=other.len()).collect();
    for (i, a) in one.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, b) in other.iter().enumerate() {
            let above = row[j + 1];
            row[j + 1] = (above + 1).min(row[j] + 1).min(diagonal + usize::from(a != b));
            diagonal = above;
        }
    }
    row[other.len()]
}

/// How well a title answers a query; zero means not at all. Both are plain.
fn score(title: &str, query: &str) -> i64 {
    if title.is_empty() || query.is_empty() {
        return 0;
    }
    // Among equal matches the shorter title is the closer one.
    let length = title.chars().count().min(500) as i64;
    let words: Vec<&str> = title.split(' ').collect();
    if title == query {
        return 10_000;
    }
    if title.starts_with(query) {
        return 8_000 - length;
    }
    if words.contains(&query) {
        return 7_000 - length;
    }
    if words.iter().any(|word| word.starts_with(query)) {
        return 6_000 - length;
    }
    if title.contains(query) {
        return 5_000 - length;
    }
    let wanted: Vec<&str> = query.split(' ').collect();
    let found = wanted.iter().filter(|part| words.iter().any(|word| word.starts_with(**part))).count();
    if found == wanted.len() {
        return 4_000 - length;
    }
    let query: Vec<char> = query.chars().collect();
    let allowed = if query.len() <= 4 { 1 } else { (query.len() as f64 * 0.34).ceil() as usize };
    let closest = std::iter::once(title)
        .chain(words)
        .map(|word| distance(&word.chars().collect::<Vec<_>>(), &query))
        .min()
        .unwrap_or(usize::MAX);
    if closest <= allowed && closest < query.len() {
        return 1_000 - closest as i64 * 100 - length;
    }
    if found * 2 >= wanted.len() && found > 0 { 500 + found as i64 * 10 - length } else { 0 }
}

/// Sorts what a provider found: the better the name fits, the earlier, and among
/// equals the better known title first.
pub fn rank<T>(found: &mut [T], query: &str, facts: impl Fn(&T) -> (&str, i64)) {
    let query = plain(query);
    found.sort_by_cached_key(|item| {
        let (title, votes) = facts(item);
        (Reverse(score(&plain(title), &query) / 1_000), Reverse(votes))
    });
}

#[derive(sqlx::FromRow)]
struct Name {
    media: Media,
    external_id: i64,
    title: String,
    original_title: Option<String>,
    status: Option<Status>,
}

/// Titles in the library or on an opened timeline, best match first.
pub async fn known(db: &Db, query: &str) -> Result<Vec<TitleCard>> {
    let query = plain(query);
    let names: Vec<Name> = sqlx::query_as(
        "SELECT t.media, t.external_id, t.title, t.original_title, l.status FROM titles t
           LEFT JOIN library l ON l.media = t.media AND l.external_id = t.external_id
          WHERE l.status IS NOT NULL OR EXISTS
                (SELECT 1 FROM window_titles w JOIN windows ON windows.id = w.window_id
                  WHERE w.external_id = t.external_id AND windows.media = t.media)",
    )
    .fetch_all(&db.read)
    .await?;
    let mut matches: Vec<(i64, Media, i64, Status)> = names
        .into_iter()
        .filter_map(|name| {
            let own = score(&plain(&name.title), &query);
            let other = name.original_title.map_or(0, |original| score(&plain(&original), &query));
            let best = own.max(other);
            let status = name.status.unwrap_or(Status::Planned);
            // What was skipped is no more likely to be meant than what is new.
            let boost = if matches!(status, Status::Planned | Status::Skipped) { 0 } else { 1_500 };
            (best > 0).then_some((best + boost, name.media, name.external_id, status))
        })
        .collect();
    matches.sort_by_key(|(score, media, id, _)| (Reverse(*score), *media, *id));
    matches.truncate(LIMIT);
    let mut cards = Vec::with_capacity(matches.len());
    for (_, media, id, status) in matches {
        if let Some(row) = titles::find(db, media, id).await? {
            cards.push(TitleCard::new(row, status));
        }
    }
    covers::dress(db, &mut cards).await?;
    Ok(cards)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rank(titles: &[&str], query: &str) -> Vec<String> {
        let query = plain(query);
        let mut found: Vec<(i64, &str)> = titles
            .iter()
            .map(|title| (score(&plain(title), &query), *title))
            .filter(|(score, _)| *score > 0)
            .collect();
        found.sort_by_key(|(score, _)| Reverse(*score));
        found.into_iter().map(|(_, title)| title.to_owned()).collect()
    }

    #[test]
    fn closer_names_come_first() {
        let titles =
            ["The Dark Crystal", "Darkest Dungeon", "Dark", "Dark Souls III", "In the Dark", "Light"];
        assert_eq!(
            rank(&titles, "dark"),
            ["Dark", "Dark Souls III", "Darkest Dungeon", "In the Dark", "The Dark Crystal"]
        );
    }

    #[test]
    fn the_better_known_of_two_equal_names_leads() {
        let mut found = [("Hades", 3), ("Hades II", 900), ("Hades", 2_000), ("Hades' Star", 5)];
        super::rank(&mut found, "hades", |(title, votes)| (title, *votes));
        assert_eq!(found, [("Hades", 2_000), ("Hades", 3), ("Hades II", 900), ("Hades' Star", 5)]);
    }

    #[test]
    fn accents_punctuation_and_typing_mistakes_do_not_matter() {
        assert_eq!(rank(&["Pokémon Violet"], "pokemon"), ["Pokémon Violet"]);
        assert_eq!(rank(&["Spider-Man: No Way Home"], "spider man no way"), ["Spider-Man: No Way Home"]);
        assert_eq!(rank(&["Frieren", "Friends"], "freiren"), ["Frieren"]);
        assert_eq!(rank(&["Kingdom of Heaven"], "heaven kingdom"), ["Kingdom of Heaven"]);
        assert_eq!(rank(&["葬送のフリーレン"], "フリーレン"), ["葬送のフリーレン"]);
        assert!(rank(&["Up", "Her"], "xy").is_empty());
        assert!(rank(&["!!!"], "a").is_empty());
    }
}
