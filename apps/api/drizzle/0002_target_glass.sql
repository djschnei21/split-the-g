ALTER TABLE attempts ADD COLUMN target_glass_t REAL CHECK (
  target_glass_t IS NULL OR (target_glass_t >= 0 AND target_glass_t <= 1)
);
