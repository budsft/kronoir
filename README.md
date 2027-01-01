# Kronoir

A timeline for anime, TV, movies and games that you host yourself.

Kronoir shows what comes out, day by day. Watch or play what interests you, skip the rest, and see at a glance which seasons and months you are done with. Everything you finish finds its place in your journey.

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/pictures/timeline-light.webp">
  <img src=".github/pictures/timeline-dark.webp" alt="The timeline of games in December 2026: a large date for each day, the covers of what comes out beside it, and what players on Steam say below each">
</picture>

- **Timeline** of every season or month, with a strip of days to move through it and a time map that turns a whole season into a dial.
- **Progress** as compact cards, posters, blocks of glass or boxes on a shelf, for what you are watching, have stashed, look forward to and completed.
- **Title pages** in the colours of the cover, with scores from MyAnimeList, TMDB, IMDb, Rotten Tomatoes, Metacritic, IGDB and Steam next to your own review.
- **Themes** in dark, true black, light, Plum and Breeze, and covers as large as you like them.
- **Play time and achievements** for Steam games, sent by [Krotrek](https://github.com/budsft/krotrek). What you play is added to your games. It needs a token from *Settings, Connections*.
- **Jobs** that keep dates, scores and timelines current. You can reschedule, run or switch off each of them.

It is one program with one SQLite file, for one person.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/pictures/boxes.webp">
  <img src=".github/pictures/motion.webp" alt="Posters light up under the pointer, then a box is pulled from its shelf and opens to show the game in it">
</picture>

| | |
| --- | --- |
| ![A dial with the days of a season, whose hand points at 28 December](.github/pictures/map.webp) | ![Finished anime along a line through November and December](.github/pictures/journey.webp) |
| The **time map**: drag the hand to a day | Your **journey** through what you finished |
| ![Covers of shows cast in blocks of glass](.github/pictures/glass.webp) | ![A dialog with the cover, story and facts of a game, in the colour of its cover](.github/pictures/dialog.webp) |
| Progress in **blocks of glass** | A **title**, opened from its cover |

The titles and covers in these pictures are invented. You can look around with the same ones, see [Development](#development).

## Start

With Docker:

```bash
curl -O https://raw.githubusercontent.com/budsft/kronoir/main/compose.yaml
curl -o .env https://raw.githubusercontent.com/budsft/kronoir/main/.env.example
docker compose up -d
docker compose logs kronoir
```

The log shows a setup code. Open <http://localhost:8700>, enter it and create your account.

Anime works right away. The other shelves need free keys in `.env`:

| Shelf | Key | From |
| --- | --- | --- |
| TV, movies | `TMDB_ACCESS_TOKEN` | [TMDB](https://www.themoviedb.org/settings/api), the "API Read Access Token" |
| Games | `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET` | [IGDB](https://api-docs.igdb.com/#getting-started), through a Twitch application |
| More scores | `OMDB_API_KEY` | [OMDb](https://www.omdbapi.com/apikey.aspx) |
| Better TV data | `TVDB_API_KEY` | [TheTVDB](https://thetvdb.com/api-information), optional: tells series from other shows by genre, and corrects season dates |
| Better game covers | `STEAMGRIDDB_API_KEY` | [SteamGridDB](https://www.steamgriddb.com/profile/preferences/api), optional: covers for the Steam games you track, with others to choose from |

Run `docker compose up -d` again after changing them.

Kronoir only listens on your own machine until you change that. `.env.example` has the settings for other devices, HTTPS and where the data is kept.

## Keep it running

- **Update:** `docker compose pull && docker compose up -d`. An older version cannot read the database afterwards, so have a backup. [Releases](https://github.com/budsft/kronoir/releases) say what is new.
- **Backups** are made every night and the last seven are kept, in `backups/` beside the database. Copy them to another disk as well.
- **Go back to one:** `docker compose stop kronoir`, then `docker compose run --rm kronoir restore kronoir-2026-12-24.db`, then `docker compose start kronoir`.
- **Forgot your password:** `docker compose run --rm kronoir reset-password`
- **Behind a proxy of your own,** pass on `Host`, `X-Forwarded-Proto` and `X-Forwarded-For`, and do not buffer `/api/events`, or open pages stop updating by themselves. In nginx that is `proxy_buffering off`.
- **Something is out of date?** *Settings, Jobs* shows what each job last did and why it failed.

## Coming from an older Kronoir or Krollect

Version 1 is a new program with a new database, and it does everything Krollect did. Stop the old programs, copy their databases into a folder `old`, and import them:

```bash
docker compose run --rm -v "$PWD/old:/old:ro" kronoir import \
  --kronoir /old/kronoir.db --krollect /old/krollect.db
```

The old databases are only read, and nothing that is in the new one already changes. Add `--help` to see how Krotrek can keep its token.

## Development

You need [Rust](https://rustup.rs) 1.100 or later and [Bun](https://bun.sh) 1.5.

```bash
cargo run --example demo -- data/demo                          # invented titles, no keys needed
(cd web && bun install && bun run build)
KRONOIR_DATA_DIR=data/demo cargo run                           # http://localhost:8700, demo / demo demo demo
```

For work on the web app, keep the server running and use `bun run dev` in `web/`. [AGENTS.md](AGENTS.md) says how the parts fit together and what to check, for people and for coding agents.

Something is broken or missing? [Open an issue](https://github.com/budsft/kronoir/issues/new/choose). Please report a weakness in its security [in private](SECURITY.md) instead.

## Sources and licence

This product uses the TMDB API but is not endorsed or certified by TMDB. Game data comes from IGDB.com, anime data from MyAnimeList through Tenrai, scores from OMDb under CC BY-NC 4.0, and review counts from Steam. Genres and season dates of shows come from metadata provided by [TheTVDB](https://thetvdb.com). Please consider adding missing information or [subscribing](https://thetvdb.com/subscribe). Kronoir is not affiliated with any of them.

Kronoir itself is under the [MIT licence](LICENSE).
