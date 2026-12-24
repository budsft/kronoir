# Kronoir

A timeline for anime, TV, movies and games that you host yourself.

Kronoir shows what comes out, day by day. Watch or play what interests you, skip the rest, and see at a glance which seasons and months you are done with. Everything you finish finds its place in your journey.

![The fall season as a timeline of covers](docs/images/timeline.jpg)

- **Timeline** of every season or month, with a strip of days to move through it and a time map that turns a whole season into a dial.
- **Progress** as compact cards, posters, blocks of glass or boxes on a shelf, for what you are watching, have stashed, look forward to and completed.
- **Title pages** in the colours of the cover, with scores from MyAnimeList, TMDB, IMDb, Rotten Tomatoes, Metacritic, IGDB and Steam next to your own review.
- **Play time and achievements** for Steam games, sent by [Krotrek](docs/operations.md#krotrek).
- **Jobs** that keep dates, scores and timelines current. You can reschedule, run or switch off each of them.

It is one program with one SQLite file, for one person.

| | |
| --- | --- |
| ![Archive boxes on shelves, one of them opened](docs/images/progress.jpg) | ![A title page in the colours of its cover](docs/images/title.jpg) |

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

Run `docker compose up -d` again after changing them.

Kronoir only listens on your own machine until you change that. See [Operations](docs/operations.md) for other devices, HTTPS, backups and updates.

## Coming from an older Kronoir or Krollect

Version 1 is a new program with a new database, and it does everything Krollect did. It takes over titles, reviews, opened timelines and settings from the one, and play sessions, achievements and pictures from the other. [How to import](docs/operations.md#import) takes five minutes, and the old databases are only read.

## Development

You need [Rust](https://rustup.rs) 1.100 or later and [Bun](https://bun.sh) 1.4.

```bash
cargo run --example demo -- data/demo                          # invented titles, no keys needed
(cd web && bun install && bun run build)
KRONOIR_DATA_DIR=data/demo cargo run                           # http://localhost:8700, demo / demo demo demo
```

For work on the web app, keep the server running and use `bun run dev` in `web/`.

- [Architecture](docs/architecture.md): how the parts fit together
- [Providers](docs/providers.md): where the data comes from, and how often
- [AGENTS.md](AGENTS.md): conventions and checks, for people and for coding agents

## Sources and licence

This product uses the TMDB API but is not endorsed or certified by TMDB. Game data comes from IGDB.com, anime data from MyAnimeList through Tenrai, scores from OMDb under CC BY-NC 4.0, and review counts from Steam. Kronoir is not affiliated with any of them.

Kronoir itself is under the [MIT licence](LICENSE).
