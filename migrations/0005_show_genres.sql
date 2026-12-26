-- What TheTVDB says a show is, as a list of names. Empty if it does not know.
CREATE TABLE show_genres (
    show_id INTEGER PRIMARY KEY,
    genres TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
) STRICT;

-- Months now also keep what is no series, for whoever wants to see it.
UPDATE windows SET expires_at = NULL WHERE media = 'tv';
