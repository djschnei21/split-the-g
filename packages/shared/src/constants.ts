export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const ROOM_CODE_LENGTH = 4;
export const ROOM_CODE_ATTEMPTS = 10;

export const MAX_ACTIVE_PLAYERS = 12;
export const MAX_SEATS_PER_NIGHT = 48;
export const NICKNAME_MIN_CODE_POINTS = 1;
export const NICKNAME_MAX_CODE_POINTS = 20;

export const AVATAR_EMOJIS = ["🍺", "☘️", "🎯", "⭐", "🥨", "🫧"] as const;
export type AvatarEmoji = (typeof AVATAR_EMOJIS)[number];
export const DEFAULT_AVATAR: AvatarEmoji = "🍺";

export const ROOM_TTL_MS = 18 * 60 * 60 * 1000;
export const EXPIRY_SWEEP_MS = 60_000;
export const EXPIRY_WARNING_MS = 10 * 60 * 1000;

export const POT_UNIT_TYPES = ["points", "currency", "drinks", "custom"] as const;
export type PotUnitType = (typeof POT_UNIT_TYPES)[number];
export const CURRENCY_LABELS = ["$", "£", "€"] as const;
export type CurrencyLabel = (typeof CURRENCY_LABELS)[number];
export const POINTS_LABEL = "pts";
export const DRINKS_LABEL = "pints";
export const CUSTOM_LABEL_MAX = 12;
export const INTEGER_SCALE = 1;
export const CURRENCY_SCALE = 100;
export type UnitScale = typeof INTEGER_SCALE | typeof CURRENCY_SCALE;

export const MIN_STAKE_MINOR = 1;
export const MAX_STAKE_MINOR = 1_000_000;
export const MAX_ROUNDS_PER_NIGHT = 100;
export const MAX_BETS_PER_ROUND = 24;

export const PAYOUT_MODES = ["winner_takes_pot", "loser_buys_round", "side_bets"] as const;
export type PayoutMode = (typeof PAYOUT_MODES)[number];
export const SCORING_VARIANTS = ["g_crossbar", "bottom_of_harp", "top_of_guinness"] as const;
export type ScoringVariant = (typeof SCORING_VARIANTS)[number];
export const ROOM_STATUSES = ["LOBBY", "BEFORE_SNAP", "DRINKING", "REVIEW", "SETTLED"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];
export const ROUND_STATUSES = ["BEFORE_SNAP", "DRINKING", "REVIEW", "SETTLED", "CANCELED"] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

export const DEFAULT_SCORING_VARIANT: ScoringVariant = "g_crossbar";
export const DEFAULT_PAYOUT_MODE: PayoutMode = "winner_takes_pot";
export const DEFAULT_POT_UNIT_TYPE: PotUnitType = "points";
export const DEFAULT_POT_UNIT_LABEL = POINTS_LABEL;
export const DEFAULT_ANTE_MINOR = 5;
export const DEFAULT_DRINK_WINDOW_SEC = 180;
export const MIN_DRINK_WINDOW_SEC = 60;
export const MAX_DRINK_WINDOW_SEC = 600;
export const DEFAULT_SIMULTANEOUS_REVEAL = true;
export const START_ROUND_BUFFER_SEC = 180;
export const DRINK_START_BUFFER_SEC = 120;
export const LOSER_EXPOSURE_MULTIPLIER = 11;

export const TIE_Q = 5;
export const SCORE_Q_MIN = 0;
export const SCORE_Q_MAX = 10_000;

export const DISPUTE_STATUSES = ["none", "pending", "table_adjusted", "rejected"] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];
export const MAX_NUDGE_PROPOSALS = 2;
export const NUDGE_PROPOSAL_MS = 30_000;
export const REVIEW_WINDOW_MS = 60_000;
export const MIN_SETTLE_DELAY_MS = 15_000;
export const NUDGE_RANGE_G = 0.25;

export const BET_TYPES = ["head_to_head", "score_threshold"] as const;
export type BetType = (typeof BET_TYPES)[number];
export const BET_STATUSES = ["proposed", "accepted", "declined", "canceled", "settled", "voided"] as const;
export type BetStatus = (typeof BET_STATUSES)[number];
export const VOTES = ["approve", "reject"] as const;
export type Vote = (typeof VOTES)[number];
export const LEDGER_REASONS = [
  "pot_ante",
  "pot_win",
  "loser_round_pay",
  "loser_round_recv",
  "side_bet_win",
  "side_bet_loss",
] as const;
export type LedgerReason = (typeof LEDGER_REASONS)[number];
export const ROUND_SOURCE_KEY = "round";
export const ROOM_LEDGER_ADAPTER = "room_ledger";

export const CV_BACKENDS = ["heuristic", "onnx"] as const;
export type CvBackend = (typeof CV_BACKENDS)[number];
export const HEURISTIC_MODEL_VERSION = "heuristic-dev";

export const RETAKE_CODES = [
  "TOO_DARK",
  "TOO_BLURRY",
  "LOGO_NOT_FOUND",
  "HARP_NOT_FOUND",
  "FULLNESS_UNCERTAIN",
  "PINT_NOT_FULL",
  "LOW_CONFIDENCE",
  "LINE_UNCERTAIN",
  "BAD_ANGLE",
  "LINE_UNCHANGED",
] as const;
export type RetakeCode = (typeof RETAKE_CODES)[number];

export const CV_FAILURE_CODES = ["INVALID_IMAGE", "INVALID_VARIANT", "CV_UNAVAILABLE"] as const;
export type CvFailureCode = (typeof CV_FAILURE_CODES)[number];

export const API_ERROR_CODES = [
  "MALFORMED",
  "INVALID_SESSION",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "STALE_ROOM",
  "WRONG_PHASE",
  "ALREADY_SUBMITTED",
  "KEY_REUSED",
  "IN_FLIGHT",
  "DISPUTE_PENDING",
  "STALE_PROPOSAL",
  "ROOM_EXPIRED",
  "INVALID_IMAGE",
  "RATE_LIMITED",
  "CV_UNAVAILABLE",
  "UNAVAILABLE",
  ...RETAKE_CODES,
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const RETAKE_MESSAGES: Record<RetakeCode | "INVALID_IMAGE", string> = {
  TOO_DARK: "Too dark — move near a light or try the torch if available.",
  TOO_BLURRY: "Photo is blurry—set the pint flat on the table and hold steady.",
  LOGO_NOT_FOUND: "Can't see the printed GUINNESS logo—rotate the glass toward your camera.",
  HARP_NOT_FOUND: "Show both the gold harp and GUINNESS text in the frame.",
  FULLNESS_UNCERTAIN: "Show the entire rim and base of a fresh, settled pint.",
  PINT_NOT_FULL: "Show the entire rim and base of a fresh, settled pint.",
  LOW_CONFIDENCE: "Can't see the whole glass. Retake with one pint in the outline, rim and base visible.",
  LINE_UNCERTAIN: "Can't see the foam edge. Let it settle, avoid glare and retake.",
  BAD_ANGLE: "Too steep or tilted. Hold the phone upright at the height of the G and retake.",
  LINE_UNCHANGED: "The stout line looks unchanged. Retake the second photo with the foam edge clearly visible. Your wager is still locked.",
  INVALID_IMAGE: "Couldn't read photo. Please snap again.",
};

export const TILT_WARNING = "Hold phone level with the G on a flat table.";

export const MAX_IMAGE_BYTES = 2_097_152;
export const MAX_IMAGE_EDGE_PX = 1280;
export const MAX_IMAGE_PIXELS = 1_638_400;
export const MAX_JSON_COMMAND_BYTES = 16 * 1024;
export const MAX_WS_FRAME_BYTES = 1024;
export const MAX_CV_RESPONSE_BYTES = 16 * 1024;

export const CV_TIMEOUT_MS = 8_000;
export const AFTER_JOB_MS = 8_000;
export const WS_AUTH_TIMEOUT_MS = 5_000;
export const WS_PING_MS = 25_000;
export const WS_PONG_TIMEOUT_MS = 60_000;
export const HOST_CLAIM_DELAY_MS = 90_000;
export const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 10_000] as const;
export const POLL_INTERVAL_MS = 5_000;
export const FRAME_MAX_AGE_MS = 15 * 60 * 1000;
export const LOST_FRAME_PURGE_MS = 30_000;
export const CAMERA_STALL_MS = 2_500;

export const RATE_CREATE_PER_MIN = 10;
export const RATE_PREVIEW_JOIN_PER_MIN = 60;
export const RATE_SNAP_PER_MIN = 12;
export const RATE_COMMAND_PER_MIN = 120;
export const RATE_AUTH_FAIL_PER_MIN = 30;

export const JPEG_MEDIA_TYPE = "image/jpeg";
export const JSON_MEDIA_TYPE = "application/json";
export const SESSION_TOKEN_HEADER = "X-Session-Token";
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
export const SCORING_VARIANT_HEADER = "X-Scoring-Variant";
export const SESSION_TOKEN_BYTES = 32;

export const SCORE_INNER_WEIGHT = 80;
export const SCORE_INNER_EXPONENT = 1.15;
export const SCORE_TARGET_ZONE = 0.5;
export const SCORE_ZERO_DISTANCE = 3;
/** One letter, as a fraction of the glass. The zero line stays at three of these. */
export const GLASS_LETTER_FRACTION = 1 / 12;
export const CALLOUT_DEAD_ON = 0.04;
export const CALLOUT_HAIR = 0.15;
export const CALLOUT_JUST = 0.5;
export const CALLOUT_BOUNDARY_DIGITS = 6;

export const STAGE1_CLASS_NAMES = [
  "glass",
  "beer",
  "foam",
  "G",
  "harp",
  "guinness_00_badge",
  "g_bar",
  "wordmark",
  "rim",
] as const;
export const STAGE2_CLASS_NAMES = ["split_line_fill"] as const;

export const MIN_LUMA = 22;
export const MIN_LAPLACIAN = 35;
export const TILT_MIN_BETA = 72;
export const TILT_MAX_BETA = 108;
