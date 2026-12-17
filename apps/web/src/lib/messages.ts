import { RETAKE_MESSAGES } from "@split-the-g/shared";
import { ApiError } from "./api-client";

const COPY: Record<string, string> = {
  ...RETAKE_MESSAGES,
  CV_UNAVAILABLE: "Scoring is unavailable. Retry the photo while the round is still open.",
  STALE_ROOM: "The room changed. Review the latest state before trying again.",
  WRONG_PHASE: "That action doesn't fit the current round.",
  ALREADY_SUBMITTED: "That photo is already in.",
  INVALID_SESSION: "Your seat is no longer valid.",
  ROOM_EXPIRED: "This room has expired.",
  DISPUTE_PENDING: "A line adjustment is still open.",
  STALE_PROPOSAL: "That adjustment expired. Review the current line.",
  IN_FLIGHT: "Still checking that photo…",
  KEY_REUSED: "That action was already sent. Review the room.",
  CAMERA_UNAVAILABLE: "The camera isn't available.",
  NICKNAME_TAKEN: "That name is already in this room.",
  ROOM_FULL: "This room is full.",
  NETWORK: "The network dropped.",
};

export function messageFor(error: ApiError): string {
  return COPY[error.code] ?? sanitizeServerMessage(error.message);
}

export function messageForCode(code: string, fallback?: string): string {
  return COPY[code] ?? sanitizeServerMessage(fallback ?? "");
}

export function sanitizeServerMessage(message: string): string {
  const trimmed = message.trim();
  if (trimmed.length === 0 || trimmed.length > 180) {
    return "Something went wrong. Check the room and try again.";
  }
  if (/data:|error:|exception|\/9j\/|<[a-z]/iu.test(trimmed)) {
    return "Something went wrong. Check the room and try again.";
  }
  if (!/^[\w\s.,'"!?—:;()$£€%+\-/]+$/u.test(trimmed)) {
    return "Something went wrong. Check the room and try again.";
  }
  return trimmed;
}
