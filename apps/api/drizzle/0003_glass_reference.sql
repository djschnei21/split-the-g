-- Only normalized measurements; no image, thumbnail or image fingerprint.
ALTER TABLE attempts ADD COLUMN before_seam_t REAL CHECK (before_seam_t BETWEEN 0 AND 1);
ALTER TABLE attempts ADD COLUMN before_bar_t REAL CHECK (before_bar_t BETWEEN 0 AND 1);
ALTER TABLE attempts ADD COLUMN letter_t REAL CHECK (letter_t > 0 AND letter_t <= 1);
UPDATE attempts SET target_glass_t = NULL
WHERE round_id IN (SELECT id FROM rounds WHERE status IN ('CANCELED', 'SETTLED'));
