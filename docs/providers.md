# Providers

Where data comes from, how much of it is asked for, and how long it lasts. Limits are in `src/providers/`, lifetimes in `src/catalog/store.rs` and `src/sync/`.

| Provider | For | Key | At most |
| --- | --- | --- | --- |
| [Tenrai](https://api.tenrai.org) | Anime, from MyAnimeList | none | 4 a second, 120 a minute, 2 at once |
| [TMDB](https://developer.themoviedb.org) | TV and movies | token | 20 a second, 10 at once |
| [IGDB](https://api-docs.igdb.com) | Games | Twitch application | 4 a second, 8 at once |
| [OMDb](https://www.omdbapi.com) | IMDb, Rotten Tomatoes, Metacritic | key | 6 a second, 500 a day by the job |
| Steam | Review counts, achievement pictures | none | 10 a second; the store 35 a minute |
| Steam Hunters | Achievement pictures Steam does not list | none | 40 a minute |

A request that fails is tried up to three times. `Retry-After` is respected, and a provider that is overloaded is left alone for a while. Answers may be incomplete or odd in places: records that make no sense are skipped, never the whole answer.

## How long things last

| | |
| --- | --- |
| A coming season or month | 12 hours |
| The current one | 6 hours |
| One that ended up to two weeks ago | a day |
| Older ones | 90 days |
| Details of a title that is running, new or not out yet | a day |
| Details of any other title | 30 days |
| Steam review counts | a day |
| Other scores | a day while you watch or when you open the title, otherwise a month |
| Addresses of achievement pictures | 30 days |

## What ends up on a timeline

- **Anime:** every premiere of the season. Titles for children, adult titles and those from Korea or China are left out unless the settings say otherwise. Tenrai does not name the country, so `providers/origin.rs` tells from the title and the makers.
- **TV:** up to 60 shows for each category and month, by popularity, dated by the season that starts in it. Animation in other languages than English is left to the anime shelf.
- **Movies:** up to 60 a month, by popularity, without anime.
- **Games:** up to 12 for each store and day, the most noticed first. On Steam that is judged by wishlists, players and reviews, on consoles by what IGDB's visitors do. What you track always shows.

## Several Steam apps

IGDB can list more than one Steam app for a game, such as a demo or an old edition. The store is asked where each of them leads, and the app that bears the name of the game wins. The answer is kept for 30 days.
