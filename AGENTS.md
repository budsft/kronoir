# Working on Kronoir

For people and coding agents alike.

## How it fits together

One Rust program serves the web app, its API, the API for Krotrek and the jobs, with one SQLite database. The web app is built with Vite and becomes part of the binary.

**A page never waits for a provider if something is stored.** It shows what is there, a refresh runs in the background if that is out of date, and an event tells the browser when there is news. Most of the server follows from this. Jobs call the same functions as pages, in the slower of two lanes.

- `src/domain/` has the rules, `src/providers/` a client for each source, `src/sync/` reads from them and stores the result, `src/catalog/` keeps seasons and months. A *window* is one query at a provider: a season, a month, or a month of one TV category.
- `titles` is what providers say, `library` what the owner did with it. A refresh replaces the first and never touches the second.
- Reads use a pool of connections, writes wait in line for a single one. Never wait for a provider while holding a write transaction.
- A change of status names the status it starts from. If it is another one by now, the server refuses and the page shows the current state.
- Settings are one JSON document, changed by merge patches and validated as a whole. If one stored value is no longer valid, all of them fall back to the defaults, so never rename or remove a value.
- In `web/src/`, `routes/` has the addresses, `features/` a folder for each part of the app, `components/` what they share. Server data lives in the query cache only, and `api/live.ts` turns events into refetches.
- `openPeek` opens a title over the page. Hand it the element with the cover, because the dialog unfolds from there.

## Commands

```bash
cargo test                                   # server
cargo clippy --all-targets -- -D warnings
cargo fmt

cd web
bun run typecheck && bun run lint && bun run test
bun run format
bun run types                                # after changing a type the API returns
bun run e2e                                  # browser, about 40 seconds
```

`cargo run --example demo -- data/demo` makes a database with invented titles. Nothing in the tests reaches a provider.

## Conventions

- Fix the cause, not the place where it shows. Leave no code, option or comment behind that nothing uses.
- Comments say why, in full sentences. What the code does should be clear from the code.
- The README has what people need to run Kronoir, this file what one needs to change it, `SECURITY.md` how to report a weakness. There is no other documentation in the repository; limits, lifetimes and reasons stand beside the code.
- Text for people is short, plain and specific: what happened, and what they can do.
- An error of a provider is normal. Store what arrived, say what is missing, try again later.
- Read from providers through `Lane::Page` when somebody is waiting, and `Lane::Job` otherwise.
- Never log secrets, reviews, searches or addresses.

### Rust

- Rules about media, statuses and settings belong in `domain/`. SQL stays in the module that owns the table.
- `migrations/` only grows. A migration that was released never changes.
- Everything that can come from outside is checked where it enters; `deny_unknown_fields` for what the web app sends, leniency for providers.
- The API under `/api/v1` and `src/api/openapi.json` are a contract with Krotrek. `tests/krotrek.rs` guards it.

### Web

- Solid 2 is not Solid 1. `web/node_modules/solid-js/CHEATSHEET.md` lists the differences. Read signals and props in JSX, in memos or in the first function of an effect. A `Show` or `For` child that returns plain text is not tracked.
- `aria-*` attributes take `'true'`, `'false'` or `undefined`, not booleans.
- Style with Tailwind and the tokens in `styles/app.css`. What moves in many steps has a CSS file of its own beside its component, such as the menu, the title dialog, posters, Glass3D and TheBox. They are imported in `app.css` so that the layers stay in order.
- Take colours only from the tokens, or a theme will miss them. `now` is for today and what is on the air, `highlight` for what the pointer or the keyboard is at and, softer, for the edge of a poster's date, `playtime` for how long a game was played, `trophy` for what was unlocked in it, `unique` and `rare` for how few players have that too, and each status has its own colour, through `status-solid`, `status-soft` and `status-text`.
- Height is precious. A page has one row above its content, `TopRow`, and nothing is fixed but the tab of the menu. A tool that is not always needed comes when the pointer is near, and is always there for touch and the keyboard.
- Everything works by keyboard and by touch, in every theme, at 360 pixels, and with reduced motion.

## Tests

Test behaviour that would hurt if it broke: data, dates, limits, permissions, and flows across pages. Leave out what only repeats the code. A browser test that expects an error in the console says so with `expectConsole`.

## Releases

The version is in `Cargo.toml`. A tag `v1.2.3` on `main` publishes the image for amd64 and arm64, and a release that lists the pull requests since the last one. So a pull request has a title that tells people what is new.

Pictures in `.github/pictures/` only ever show the demo.
