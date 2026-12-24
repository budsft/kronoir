-- Accounts ------------------------------------------------------------------

CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL UNIQUE,
    user_agent TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE api_tokens (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('ingest', 'read', 'admin')),
    token_hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
) STRICT;

-- One JSON document; the application validates it on every write.
CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

-- Titles --------------------------------------------------------------------

-- Provider metadata, one row per title. Refreshing it never touches `library`.
CREATE TABLE titles (
    media TEXT NOT NULL CHECK (media IN ('anime', 'tv', 'movie', 'game')),
    external_id INTEGER NOT NULL CHECK (external_id > 0),
    title TEXT NOT NULL,
    original_title TEXT,
    image_url TEXT,
    source_url TEXT,
    format TEXT,
    category TEXT NOT NULL,
    released_on TEXT,
    ended_on TEXT,
    airing_status TEXT,
    broadcast_day TEXT,
    broadcast_time TEXT,
    broadcast_timezone TEXT,
    episodes INTEGER,
    steam_app_id INTEGER,
    meta TEXT NOT NULL DEFAULT '{}',
    detail TEXT,
    detail_at INTEGER,
    tint TEXT,
    tint_source TEXT,
    refreshed_at INTEGER NOT NULL,
    PRIMARY KEY (media, external_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX titles_release ON titles(media, released_on);
CREATE INDEX titles_steam ON titles(steam_app_id) WHERE steam_app_id IS NOT NULL;

-- What the owner did with a title, including the review.
CREATE TABLE library (
    media TEXT NOT NULL,
    external_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('planned', 'watching', 'stashed', 'finished', 'skipped', 'dropped')),
    -- The timeline date it was tracked from. For TV this can be a later season's premiere.
    timeline_on TEXT,
    season_number INTEGER,
    added_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    dropped_at INTEGER,
    liked INTEGER CHECK (liked IN (0, 1)),
    rating REAL NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
    impression TEXT NOT NULL DEFAULT '',
    reviewed_at INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (media, external_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX library_status ON library(media, status);

-- Timeline catalogue --------------------------------------------------------

-- Seasons (anime, period 1-4) and months (everything else, period 1-12) the
-- owner has opened. Jobs keep these current.
CREATE TABLE shelf_windows (
    media TEXT NOT NULL,
    year INTEGER NOT NULL CHECK (year BETWEEN 1970 AND 2100),
    period INTEGER NOT NULL CHECK (period BETWEEN 1 AND 12),
    added_at INTEGER NOT NULL,
    PRIMARY KEY (media, year, period)
) STRICT, WITHOUT ROWID;

-- One provider sync target. TV categories and country/language filters are
-- separate queries at the provider, so they are separate rows here.
CREATE TABLE windows (
    id INTEGER PRIMARY KEY,
    media TEXT NOT NULL,
    year INTEGER NOT NULL,
    period INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    filter TEXT NOT NULL DEFAULT '',
    synced_at INTEGER,
    expires_at INTEGER,
    error TEXT,
    error_at INTEGER,
    UNIQUE (media, year, period, category, filter)
) STRICT;

CREATE TABLE window_pages (
    window_id INTEGER NOT NULL REFERENCES windows(id) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    etag TEXT,
    has_next INTEGER NOT NULL CHECK (has_next IN (0, 1)),
    external_ids TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (window_id, page)
) STRICT, WITHOUT ROWID;

CREATE TABLE window_titles (
    window_id INTEGER NOT NULL REFERENCES windows(id) ON DELETE CASCADE,
    external_id INTEGER NOT NULL,
    released_on TEXT NOT NULL,
    season_number INTEGER,
    position INTEGER NOT NULL,
    PRIMARY KEY (window_id, external_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX window_titles_title ON window_titles(external_id);

CREATE TABLE steam_reviews (
    steam_app_id INTEGER PRIMARY KEY,
    total INTEGER NOT NULL,
    percent INTEGER,
    score INTEGER NOT NULL,
    label TEXT NOT NULL,
    counts_all_purchases INTEGER NOT NULL DEFAULT 0,
    fetched_at INTEGER NOT NULL,
    exact TEXT,
    exact_at INTEGER
) STRICT;

CREATE TABLE external_ratings (
    imdb_id TEXT PRIMARY KEY,
    ratings TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE provider_cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Jobs ----------------------------------------------------------------------

CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    schedule TEXT NOT NULL,
    next_run_at INTEGER,
    updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE job_runs (
    id INTEGER PRIMARY KEY,
    job_id TEXT NOT NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
    status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'partial', 'failed', 'cancelled', 'interrupted')),
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    changed INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    errors TEXT NOT NULL DEFAULT '[]'
) STRICT;

CREATE INDEX job_runs_recent ON job_runs(job_id, id DESC);

-- Play activity (Krotrek) -----------------------------------------------------

CREATE TABLE activity_games (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    source_game_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (source, source_game_id)
) STRICT;

CREATE TABLE play_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    game_id INTEGER NOT NULL REFERENCES activity_games(id) ON DELETE CASCADE,
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
    ended_at INTEGER NOT NULL CHECK (ended_at >= 0),
    received_at INTEGER NOT NULL
) STRICT;

CREATE INDEX play_sessions_recent ON play_sessions(game_id, ended_at DESC);

CREATE TABLE unlocks (
    game_id INTEGER NOT NULL REFERENCES activity_games(id) ON DELETE CASCADE,
    achievement_key TEXT NOT NULL COLLATE BINARY,
    unlocked_at INTEGER,
    first_seen_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, achievement_key)
) STRICT, WITHOUT ROWID;

CREATE TABLE catalogs (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES activity_games(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    provider TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
    content_digest TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 0),
    UNIQUE (game_id, language, provider)
) STRICT;

CREATE TABLE achievement_definitions (
    catalog_id INTEGER NOT NULL REFERENCES catalogs(id) ON DELETE CASCADE,
    api_name TEXT NOT NULL COLLATE BINARY,
    title TEXT,
    description TEXT,
    hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
    rarity REAL,
    locked_asset_hash TEXT,
    locked_asset_mime_type TEXT,
    locked_asset_source_url TEXT,
    unlocked_asset_hash TEXT,
    unlocked_asset_mime_type TEXT,
    unlocked_asset_source_url TEXT,
    unlocked_asset_identifier TEXT,
    image_source_refreshed_at INTEGER,
    PRIMARY KEY (catalog_id, api_name)
) STRICT, WITHOUT ROWID;

CREATE TABLE assets (
    sha256 TEXT PRIMARY KEY NOT NULL,
    mime_type TEXT NOT NULL,
    byte_len INTEGER NOT NULL CHECK (byte_len > 0),
    created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Image sources the server found itself. Definitions keep exactly what the
-- client uploaded. A NULL identifier means "checked, but there is no image".
CREATE TABLE achievement_image_sources (
    game_id INTEGER NOT NULL REFERENCES activity_games(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    api_name TEXT NOT NULL COLLATE BINARY,
    identifier TEXT,
    source_url TEXT,
    refreshed_at INTEGER NOT NULL,
    PRIMARY KEY (game_id, language, api_name)
) STRICT, WITHOUT ROWID;
