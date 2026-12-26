-- The day a season starts, as TheTVDB has it. NULL if it does not know.
CREATE TABLE season_premieres (
    show_id INTEGER NOT NULL,
    season_number INTEGER NOT NULL,
    released_on TEXT,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (show_id, season_number)
) STRICT, WITHOUT ROWID;

-- Months are put together differently now, and details have the id at TheTVDB.
-- Both would otherwise stay as they are for up to 90 days.
UPDATE windows SET expires_at = NULL WHERE media = 'tv';
UPDATE titles SET detail_at = NULL WHERE media = 'tv';
