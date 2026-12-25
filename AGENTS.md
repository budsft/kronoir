# Working on Kronoir

For people and coding agents alike. Read [docs/architecture.md](docs/architecture.md) first; it has the one rule that explains most of the code.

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
- Style with Tailwind and the tokens in `styles/app.css`. What moves in many steps has a CSS file of its own beside its component, such as the menu, the title dialog, Glass3D and TheBox. They are imported in `app.css` so that the layers stay in order.
- Take colours only from the tokens, or a theme will miss them. `now` is for today and what is on the air, `highlight` for what the pointer or the keyboard is at, and each status has its own colour, through `status-solid`, `status-soft` and `status-text`.
- Height is precious. A page has one row above its content, `TopRow`, and nothing is fixed but the tab of the menu. A tool that is not always needed comes when the pointer is near, and is always there for touch and the keyboard.
- Everything works by keyboard and by touch, in every theme, at 360 pixels, and with reduced motion.

## Tests

Test behaviour that would hurt if it broke: data, dates, limits, permissions, and flows across pages. Leave out what only repeats the code. A browser test that expects an error in the console says so with `expectConsole`.

## Releases

The version is in `Cargo.toml`. A tag `v1.2.3` on `main` publishes the image for amd64 and arm64.
