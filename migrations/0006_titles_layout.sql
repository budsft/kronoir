-- In a table without a rowid, a row keeps at most a quarter of a page and puts
-- the rest on a page of its own. Most titles are longer than that, so each took
-- another 4 KB and left more than half of it empty. An ordinary table puts several
-- on a page.
CREATE TABLE titles_filled (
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
) STRICT;

INSERT INTO titles_filled SELECT * FROM titles ORDER BY media, external_id;
DROP TABLE titles;
ALTER TABLE titles_filled RENAME TO titles;

CREATE INDEX titles_release ON titles(media, released_on);
CREATE INDEX titles_steam ON titles(steam_app_id) WHERE steam_app_id IS NOT NULL;

-- What SQLite knew about the old table went with it, and it chooses worse ways
-- to read a month until the next cleanup looks at the new one.
ANALYZE titles;
