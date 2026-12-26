//! What counts as a series, as opposed to everything else that is on TV.

use super::media::text_enum;

text_enum! {
    /// The genres of TheTVDB, by the names it gives them.
    Genre {
        Drama = "Drama",
        Comedy = "Comedy",
        Crime = "Crime",
        Mystery = "Mystery",
        Thriller = "Thriller",
        Suspense = "Suspense",
        Romance = "Romance",
        Fantasy = "Fantasy",
        ScienceFiction = "Science Fiction",
        Horror = "Horror",
        Adventure = "Adventure",
        Animation = "Animation",
        Anime = "Anime",
        History = "History",
        War = "War",
        Western = "Western",
        Soap = "Soap",
        MiniSeries = "Mini-Series",
        Action = "Action",
        Family = "Family",
        Children = "Children",
        Musical = "Musical",
        Sport = "Sport",
        MartialArts = "Martial Arts",
        Food = "Food",
        Travel = "Travel",
        HomeAndGarden = "Home and Garden",
        Indie = "Indie",
        Documentary = "Documentary",
        Reality = "Reality",
        News = "News",
        TalkShow = "Talk Show",
        GameShow = "Game Show",
        AwardsShow = "Awards Show",
        Podcast = "Podcast",
    }
}

impl Genre {
    /// Whether it says what kind of programme something is, and not what it is
    /// about. A crime documentary is no crime series.
    const fn is_kind(self) -> bool {
        matches!(
            self,
            Self::Documentary
                | Self::Reality
                | Self::News
                | Self::TalkShow
                | Self::GameShow
                | Self::AwardsShow
                | Self::Podcast
        )
    }

    /// Those that make a series unless the owner decides otherwise. The rest
    /// says little on its own: wrestling is "Action" and "Sport", a parade is
    /// "Children". A drama about sport is a drama too, so it stays.
    pub fn defaults() -> Vec<Self> {
        let vague = [
            Self::Action,
            Self::Family,
            Self::Children,
            Self::Musical,
            Self::Sport,
            Self::MartialArts,
            Self::Food,
            Self::Travel,
            Self::HomeAndGarden,
            Self::Indie,
        ];
        Self::ALL.iter().copied().filter(|genre| !genre.is_kind() && !vague.contains(genre)).collect()
    }
}

/// Whether the genres of a show make it a series: it has at least one of the
/// chosen ones, and is of no kind that was not chosen.
///
/// Where TheTVDB says nothing, the genres of TMDB have to do. They only tell
/// news, reality and talk shows apart, and award shows and clips have none.
pub fn is_series(tvdb: &[String], tmdb: &[String], chosen: &[Genre]) -> bool {
    if tvdb.is_empty() {
        let other = |genre: &String| matches!(genre.as_str(), "News" | "Reality" | "Talk");
        return !tmdb.is_empty() && !tmdb.iter().any(other);
    }
    let genres: Vec<Genre> = tvdb.iter().filter_map(|name| name.parse().ok()).collect();
    genres.iter().any(|genre| chosen.contains(genre))
        && genres.iter().all(|genre| !genre.is_kind() || chosen.contains(genre))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(genres: &[&str]) -> Vec<String> {
        genres.iter().map(|genre| (*genre).to_owned()).collect()
    }

    #[test]
    fn a_series_has_a_chosen_genre_and_is_of_no_other_kind() {
        let series = |genres: &[&str]| is_series(&names(genres), &[], &Genre::defaults());
        assert!(series(&["Drama", "Sport", "Romance"]));
        assert!(series(&["Children", "Animation"]));
        assert!(!series(&["Action", "Sport"]));
        assert!(!series(&["Documentary", "Crime"]));
        assert!(!series(&["Game Show", "Comedy", "Talk Show"]));
        assert!(!series(&["Something New"]));
        // Whoever wants reality shows among the series gets them.
        let reality = names(&["Reality"]);
        assert!(is_series(&reality, &[], &[Genre::Drama, Genre::Reality]));
        assert!(!is_series(&names(&["Drama"]), &[], &[Genre::Reality]));
    }

    #[test]
    fn tmdb_decides_where_thetvdb_has_no_genres() {
        let series = |genres: &[&str]| is_series(&[], &names(genres), &[Genre::Horror]);
        assert!(series(&["Drama"]));
        assert!(!series(&["Drama", "Reality"]) && !series(&[]));
    }
}
