/**
 * Values defined in `@split-the-g/shared` but not re-exported from its package entry.
 * Kept here so the client matches the server clocks without editing that package.
 */
export const EXPIRY_WARNING_MS = 10 * 60 * 1000;
export const LOSER_EXPOSURE_MULTIPLIER = 11;
export const MIN_SETTLE_DELAY_MS = 15_000;
export const REVIEW_WINDOW_MS = 60_000;
export const FRAME_MAX_AGE_MS = 15 * 60 * 1000;
export const LOST_FRAME_PURGE_MS = 30_000;
export const MAX_IMAGE_PIXELS = 1_638_400;
