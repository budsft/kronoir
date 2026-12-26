-- "Scripted" stays what TMDB calls it, because it does not mean a TV series.
UPDATE titles SET format = 'Scripted' WHERE media = 'tv' AND format = 'Series';

-- Months only list shows that are certain to be TV series.
UPDATE windows SET expires_at = NULL WHERE media = 'tv';
