-- Covers of SteamGridDB for games in the library. IGDB's stays in `titles`, and
-- is shown where this has no picture.
CREATE TABLE game_covers (
    game_id INTEGER PRIMARY KEY,
    -- The app that was asked about. Which one a game is can turn out later.
    steam_app_id INTEGER NOT NULL,
    -- NULL means IGDB's: there is no other, or the owner prefers it.
    picture_id INTEGER,
    file TEXT,
    tint TEXT,
    -- Chosen by the owner, so no refresh replaces it.
    chosen INTEGER NOT NULL DEFAULT 0 CHECK (chosen IN (0, 1)),
    fetched_at INTEGER NOT NULL,
    CHECK ((picture_id IS NULL) = (file IS NULL))
) STRICT;
