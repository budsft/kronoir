-- "Scripted" is TMDB's word for what everybody calls a series.
UPDATE titles SET format = 'Series' WHERE media = 'tv' AND format = 'Scripted';

-- Shows that only TMDB knows are no longer listed.
UPDATE windows SET expires_at = NULL WHERE media = 'tv';
