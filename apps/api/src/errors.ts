import { API_ERROR_CODES, RETAKE_CODES, RETAKE_MESSAGES, type ApiErrorCode } from "@split-the-g/shared";

const STATUS: Record<ApiErrorCode, number> = {
  MALFORMED: 400,
  INVALID_IMAGE: 400,
  INVALID_SESSION: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  STALE_ROOM: 409,
  WRONG_PHASE: 409,
  ALREADY_SUBMITTED: 409,
  KEY_REUSED: 409,
  IN_FLIGHT: 409,
  DISPUTE_PENDING: 409,
  STALE_PROPOSAL: 409,
  ROOM_EXPIRED: 410,
  RATE_LIMITED: 429,
  CV_UNAVAILABLE: 503,
  UNAVAILABLE: 503,
  TOO_DARK: 422,
  TOO_BLURRY: 422,
  LOGO_NOT_FOUND: 422,
  HARP_NOT_FOUND: 422,
  FULLNESS_UNCERTAIN: 422,
  PINT_NOT_FULL: 422,
  LOW_CONFIDENCE: 422,
  LINE_UNCERTAIN: 422,
  BAD_ANGLE: 422,
  LINE_UNCHANGED: 422,
};

const MESSAGES: Record<ApiErrorCode, string> = {
  MALFORMED: "Request could not be processed.",
  INVALID_SESSION: "Your seat is no longer valid.",
  FORBIDDEN: "You cannot do that.",
  NOT_FOUND: "Not found.",
  CONFLICT: "That conflicts with the current room.",
  STALE_ROOM: "The room changed. Review the latest state.",
  WRONG_PHASE: "That action is not available in the current phase.",
  ALREADY_SUBMITTED: "Already submitted.",
  KEY_REUSED: "That idempotency key was already used.",
  IN_FLIGHT: "A photo is already being processed.",
  DISPUTE_PENDING: "A line challenge is still open.",
  STALE_PROPOSAL: "That challenge is no longer open.",
  ROOM_EXPIRED: "This room has expired.",
  INVALID_IMAGE: RETAKE_MESSAGES.INVALID_IMAGE,
  RATE_LIMITED: "Too many requests.",
  CV_UNAVAILABLE: "Scoring is unavailable. Try again.",
  UNAVAILABLE: "The server is busy. Try again.",
  TOO_DARK: RETAKE_MESSAGES.TOO_DARK,
  TOO_BLURRY: RETAKE_MESSAGES.TOO_BLURRY,
  LOGO_NOT_FOUND: RETAKE_MESSAGES.LOGO_NOT_FOUND,
  HARP_NOT_FOUND: RETAKE_MESSAGES.HARP_NOT_FOUND,
  FULLNESS_UNCERTAIN: RETAKE_MESSAGES.FULLNESS_UNCERTAIN,
  PINT_NOT_FULL: RETAKE_MESSAGES.PINT_NOT_FULL,
  LOW_CONFIDENCE: RETAKE_MESSAGES.LOW_CONFIDENCE,
  LINE_UNCERTAIN: RETAKE_MESSAGES.LINE_UNCERTAIN,
  BAD_ANGLE: RETAKE_MESSAGES.BAD_ANGLE,
  LINE_UNCHANGED: RETAKE_MESSAGES.LINE_UNCHANGED,
};

const RETRYABLE = new Set<ApiErrorCode>(["IN_FLIGHT", "RATE_LIMITED", "CV_UNAVAILABLE", "UNAVAILABLE"]);

export function errorBody(code: ApiErrorCode): {
  error: { code: ApiErrorCode; message: string; retryable: boolean };
} {
  return { error: { code, message: MESSAGES[code], retryable: RETRYABLE.has(code) } };
}

export function statusFor(code: ApiErrorCode): number {
  return STATUS[code];
}

export function isApiErrorCode(value: string): value is ApiErrorCode {
  return (API_ERROR_CODES as readonly string[]).includes(value) || (RETAKE_CODES as readonly string[]).includes(value);
}
