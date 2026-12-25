# Architecture

One Rust program serves the web app, its API, the API for Krotrek and the jobs. It keeps everything in one SQLite database. The web app is built with Vite and becomes part of the binary.

```
browser ── /, /api ──┐                       ┌── Tenrai, TMDB, OMDb, IGDB, Steam
                     ├── kronoir ── SQLite ──┤
Krotrek ── /api/v1 ──┘      └── jobs         └── cover images, for their colour
```

## The rule behind it

**A page never waits for a provider if something is stored.** It shows what is there, a refresh runs in the background if that is out of date, and an event tells the browser when there is news. Only a title nobody has seen before has to be waited for.

Jobs call the same functions as pages, in the slower of two lanes. Every provider has a gate that spaces requests, counts them per minute and lets pages go first. A job therefore never slows down what you are looking at.

## Server (`src/`)

| | |
| --- | --- |
| `domain/` | Media, categories, statuses, periods and the settings document, with their rules |
| `providers/` | One client per provider, turning answers into `Title` and `Detail`. `gate.rs` has the lanes, `transport.rs` retries and limits |
| `sync/` | Reads from providers and stores the result: `windows.rs` seasons and months, `titles.rs` single titles, `followed.rs` what the owner follows, `tints.rs` the colour of a cover |
| `catalog/` | Stored timelines. A *window* is one query at a provider: a season, a month, or a month of one TV category |
| `titles.rs`, `details.rs` | What providers say about a title |
| `library.rs` | What the owner did with it: status and review |
| `progress.rs`, `journey.rs`, `overview.rs`, `search.rs` | The lists the pages show |
| `activity/` | Play sessions, unlocks, achievement lists and pictures |
| `jobs/` | Schedule, runs and what each job does |
| `auth/` | The owner's account, devices, API tokens and the brake on guessing passwords |
| `api/` | Routes. `v1.rs` is Krollect's API, everything else belongs to the web app |
| `import/` | Takes over the databases of the old Kronoir and of Krollect |

`titles` and `library` are separate on purpose. A refresh replaces the first and never touches the second.

Reads use a pool of connections. Writes wait in line for a single one, so SQLite never reports that it is busy. Changes to a status name the status they start from; if it is another one by now, the server refuses and the page shows the current state.

Settings are one JSON document. Changes arrive as merge patches (RFC 7396) and the result is validated as a whole.

## Web app (`web/src/`)

Solid 2, TanStack Router and Query, Tailwind and the headless parts of solid-ui.

| | |
| --- | --- |
| `routes/` | Addresses, and what to load early for them |
| `features/` | One folder for each part of the app |
| `components/` | What several features share; `ui/` has the styled controls |
| `lib/` | Dates, periods, settings, changing a status |
| `api/` | Queries, server events, and `types.ts`, which is generated from the Rust types |
| `styles/app.css` | Colours, type and utilities |

Server data only lives in the query cache. `api/live.ts` turns events into refetches. Settings come with the page itself, so the first paint already has the right theme.

The menu is a tab at the top edge, `components/shell/navigation.tsx`, that unrolls into a ribbon with every place to go. On a shelf, pointing at it shows Progress, Timeline, Journey and the shelf's settings.

A title opens over the page it was pressed on, in `features/title/peek.tsx`. As a dialog it unfolds from its cover and folds back into it, so whoever calls `openPeek` hands over the element with the cover. As a side panel it does not need it.

## Tests

| | |
| --- | --- |
| `cargo test` | Units beside the code; `tests/` runs the real router against a temporary database and fake providers |
| `bun run test` | Units of the web app |
| `bun run e2e` | A browser against a real server. Every test gets a server of its own with a copy of the demo data, and fails on any warning in the console |
