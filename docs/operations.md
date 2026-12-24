# Operations

## Configuration

Everything is set through the environment, or a `.env` file in the working directory. What you change in the app itself is in the database.

| Variable | Default | |
| --- | --- | --- |
| `TMDB_ACCESS_TOKEN` | | TV and movies |
| `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET` | | Games |
| `OMDB_API_KEY` | | IMDb, Rotten Tomatoes and Metacritic scores |
| `TZ` | the system's | The zone that job times are in |
| `KRONOIR_BIND` | `127.0.0.1:8700`, in the image `0.0.0.0:8700` | Address and port to listen on |
| `KRONOIR_DATA_DIR` | `data`, in the image `/data` | Database, pictures and backups |
| `KRONOIR_SETUP_CODE` | random, shown in the log | The code that creates the account |
| `KRONOIR_JOBS` | on | `off` stops the schedule. Jobs can still be run by hand |
| `RUST_LOG` | `kronoir=info` | How much is logged |

`compose.yaml` adds a few of its own. `.env.example` lists them.

## Other devices and HTTPS

`KRONOIR_ADDRESS=0.0.0.0` in `.env` makes Kronoir reachable from your network at port 8700. Without HTTPS, passwords and tokens can be read by others on the same network.

For HTTPS, point a name at the machine, let ports 80 and 443 through, and set:

```dotenv
COMPOSE_PROFILES=https
KRONOIR_HOST=kronoir.example.com
```

That starts [Caddy](https://caddyserver.com) beside Kronoir, which gets and renews the certificate.

Behind a proxy of your own, forward to port 8700 and pass on `Host`, `X-Forwarded-Proto` and `X-Forwarded-For`. Cookies are marked secure when the second one says `https`. Do not buffer `/api/events`, or open pages stop updating by themselves; Caddy and Traefik need nothing for this, nginx needs `proxy_buffering off`.

## Without Docker

Kronoir is a single file that needs nothing beside it. Build it with `(cd web && bun install && bun run build)` and `cargo build --release`, then copy `target/release/kronoir` to `/usr/local/bin`. This unit, as `/etc/systemd/system/kronoir.service`, runs it under a user of its own and keeps the data in `/var/lib/kronoir`:

```ini
[Unit]
Description=Kronoir
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/local/bin/kronoir
# The keys from .env.example
EnvironmentFile=-/etc/kronoir.env
Environment=KRONOIR_DATA_DIR=/var/lib/kronoir
DynamicUser=yes
StateDirectory=kronoir
ProtectHome=yes
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`journalctl -u kronoir` shows the setup code.

## Data and backups

The data folder holds `kronoir.db`, uploaded pictures in `assets/` and backups in `backups/`.

The backup job writes a complete copy of the database every night and keeps the last seven. They are on the same disk, so copy them somewhere else as well. To go back to one:

```bash
docker compose stop kronoir
docker compose run --rm kronoir restore kronoir-2026-12-24.db
docker compose start kronoir
```

The database that was there before is kept as `backups/replaced-….db`. With a name that does not exist, the command lists the backups there are.

To keep the data in a folder instead of a Docker volume, set `KRONOIR_DATA=./data` and create that folder first. It has to belong to the user in `PUID` and `PGID`, which is 1000 unless you change it.

## Updates

```bash
docker compose pull && docker compose up -d
```

The database is brought up to date at the start. An older version cannot read it afterwards, so keep a backup from before. `KRONOIR_VERSION=1.0.0` in `.env` stays on one version.

## Forgotten password

```bash
docker compose run --rm kronoir reset-password
```

It asks for the new password and signs out every device. Without Docker, every command here is `kronoir …` with the same settings, such as `sudo systemd-run --pty -p DynamicUser=yes -p StateDirectory=kronoir -E KRONOIR_DATA_DIR=/var/lib/kronoir kronoir reset-password`.

## Import

`kronoir import` takes over the data of the two programs that version 1 replaces. It only reads their databases, keeps everything that is in the new one already, and can be repeated.

1. Stop the old programs, so that their databases are complete, and copy them out:

   ```bash
   mkdir -p old && chmod 755 old
   docker compose cp app:/app/data/kronoir.db old/             # in the folder of the old Kronoir
   docker compose cp krollect:/var/lib/krollect/data/. old/    # in the folder of Krollect
   ```

2. In the folder of the new Kronoir, import them:

   ```bash
   docker compose run --rm -v "$PWD/old:/old:ro" kronoir import \
     --kronoir /old/kronoir.db --krollect /old/krollect.db
   ```

3. Start it with `docker compose up -d`. Covers, dates and timelines are read from the providers within a few minutes.

Titles that were "not started" need no entry any more, so the number of titles is lower than the number of rows in the old database. Steam reviews are not copied; they are counted again.

Krotrek can keep its token. Hand the import Krollect's `KROLLECT_INGEST_TOKEN_SHA256`, with `-e KROLLECT_INGEST_TOKEN_SHA256=…` or as `--ingest-tokens`. Then only the address in Krotrek has to change.

## Krotrek

Krotrek records what you play on Steam. Create a token under **Settings, Connections** and enter it in Krotrek, together with the address of Kronoir. The API is the one Krollect had, under `/api/v1`; `/openapi.json` describes it.

## Health

| | |
| --- | --- |
| `GET /healthz` | The server runs and can read its database. The image checks this by itself |
| `GET /health/live`, `GET /health/ready` | The same questions apart, as Krollect answered them |
| **Settings, Jobs** | What each job last did and why it failed |

The log has one line for each request, with neither addresses nor contents.
