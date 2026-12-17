import {
  CALLOUT_BOUNDARY_DIGITS,
  CALLOUT_DEAD_ON,
  CALLOUT_HAIR,
  CALLOUT_JUST,
  GLASS_LETTER_FRACTION,
  NUDGE_RANGE_G,
  SCORE_INNER_EXPONENT,
  SCORE_INNER_WEIGHT,
  SCORE_TARGET_ZONE,
  SCORE_ZERO_DISTANCE,
  type RetakeCode,
  type ScoringVariant,
} from "./constants.js";
import type { AfterOk, CvGeometry, ScoreInputs } from "./schemas.js";

export class ScoringError extends Error {
  readonly reasonCode: RetakeCode;

  constructor(message: string, reasonCode: RetakeCode) {
    super(message);
    this.name = "ScoringError";
    this.reasonCode = reasonCode;
  }
}

export interface SplitScore {
  signedDelta: number;
  scoreQ: number;
}

function assertFinite(value: number, reasonCode: RetakeCode): void {
  if (!Number.isFinite(value)) throw new ScoringError("nonfinite input", reasonCode);
}

export function rawScoreForDistance(distance: number): number {
  assertFinite(distance, "LINE_UNCERTAIN");
  if (distance < 0) throw new ScoringError("negative distance", "LINE_UNCERTAIN");
  if (distance <= SCORE_TARGET_ZONE) {
    return 100 - SCORE_INNER_WEIGHT * distance ** SCORE_INNER_EXPONENT;
  }
  const boundary = 100 - SCORE_INNER_WEIGHT * SCORE_TARGET_ZONE ** SCORE_INNER_EXPONENT;
  const span = SCORE_ZERO_DISTANCE - SCORE_TARGET_ZONE;
  const t = Math.min(1, (distance - SCORE_TARGET_ZONE) / span);
  return boundary * (1 - t) ** 2;
}

export function scoreQFromDistance(distance: number): number {
  const clamped = Math.min(100, Math.max(0, rawScoreForDistance(distance)));
  return Math.round(clamped * 100);
}

export function gHeightOf(geometry: CvGeometry): number {
  const gHeight = geometry.gBox.y2 - geometry.gBox.y1;
  assertFinite(gHeight, "LOW_CONFIDENCE");
  if (!(gHeight > 0)) throw new ScoringError("impossible height", "LOW_CONFIDENCE");
  return gHeight;
}

export function getTargetLineYNorm(geometry: CvGeometry, variant: ScoringVariant): number {
  gHeightOf(geometry);
  if (variant === "g_crossbar") {
    if (!geometry.barBox) throw new ScoringError("missing stroke", "LINE_UNCERTAIN");
    return geometry.barBox.y1;
  }
  if (variant === "bottom_of_harp") {
    if (!geometry.harpBox) throw new ScoringError("missing harp", "HARP_NOT_FOUND");
    return geometry.harpBox.y2;
  }
  if (!geometry.wordmarkBox) throw new ScoringError("missing wordmark", "LOGO_NOT_FOUND");
  return geometry.wordmarkBox.y1;
}

export function nudgeLimits(
  glassY1: number,
  glassY2: number,
  detectedY: number,
  gHeight: number,
): { nudgeMinY: number; nudgeMaxY: number } {
  assertFinite(glassY1, "LINE_UNCERTAIN");
  assertFinite(glassY2, "LINE_UNCERTAIN");
  assertFinite(detectedY, "LINE_UNCERTAIN");
  assertFinite(gHeight, "LOW_CONFIDENCE");
  if (!(gHeight > 0)) throw new ScoringError("impossible height", "LOW_CONFIDENCE");
  if (!(glassY1 <= detectedY && detectedY <= glassY2)) {
    throw new ScoringError("line outside glass", "LINE_UNCERTAIN");
  }
  const reach = NUDGE_RANGE_G * gHeight;
  const nudgeMinY = Math.max(glassY1, detectedY - reach);
  const nudgeMaxY = Math.min(glassY2, detectedY + reach);
  if (!(nudgeMinY <= detectedY && detectedY <= nudgeMaxY)) {
    throw new ScoringError("nudge bounds exclude the line", "LINE_UNCERTAIN");
  }
  return { nudgeMinY, nudgeMaxY };
}

/**
 * Place a mark that was saved on an earlier glass onto the glass in this photo.
 * `glassT` is how far down that glass the G sits, from the rim to the base.
 * A shift or a small change of angle is absorbed because both ends are found again.
 */
export function scoreInputsFromGlassTarget(
  glassTop: number,
  glassBottom: number,
  detectedY: number,
  glassT: number,
  letterT = GLASS_LETTER_FRACTION,
): ScoreInputs {
  assertFinite(glassTop, "LINE_UNCERTAIN");
  assertFinite(glassBottom, "LINE_UNCERTAIN");
  assertFinite(glassT, "LINE_UNCERTAIN");
  const span = glassBottom - glassTop;
  if (!(span > 0) || !(glassT >= 0 && glassT <= 1)) {
    throw new ScoringError("mark is not on the glass", "LINE_UNCERTAIN");
  }
  const gHeight = span * letterT;
  const targetY = glassTop + glassT * span;
  const limits = nudgeLimits(glassTop, glassBottom, detectedY, gHeight);
  return {
    targetY,
    gHeight,
    detectedY,
    nudgeMinY: limits.nudgeMinY,
    nudgeMaxY: limits.nudgeMaxY,
    approvedY: null,
    proposedY: null,
  };
}

export interface GlassReference {
  targetT: number | null;
  barT: number | null;
  seamT: number | null;
  letterT: number | null;
}

export function scoreInputsFromPair(
  before: GlassReference,
  after: AfterOk["geometry"],
  variant: ScoringVariant,
): ScoreInputs {
  const { y1, y2 } = after.glassBox;
  const span = y2 - y1;
  const letterT = before.letterT ?? GLASS_LETTER_FRACTION;
  // If the same print is still visible, use it to correct small perspective errors.
  // Translate both saved lines equally so a player's adjustment is never discarded.
  const barY = "barY" in after ? after.barY : after.barBox?.y1;
  let correction = 0;
  if (before.barT !== null && barY != null) {
    const shift = (barY - y1) / span - before.barT;
    if (Math.abs(shift) < letterT * 0.75) correction = shift;
  }
  // Allow only measurement jitter (~1–2 pixels on a phone-sized glass). A small
  // real sip can still look full, so don't apply the fullness classifier again.
  if (before.seamT !== null && (after.detectedY - y1) / span <= before.seamT + correction + 0.003) {
    throw new ScoringError("no measurable drop in the stout line", "LINE_UNCHANGED");
  }
  if (before.targetT === null) {
    if ("gBox" in after) return scoreInputsFromGeometry(after, variant);
    throw new ScoringError("missing full pint reference", "LINE_UNCERTAIN");
  }
  return scoreInputsFromGlassTarget(y1, y2, after.detectedY, before.targetT + correction, letterT);
}

export function scoreInputsFromGeometry(geometry: CvGeometry, variant: ScoringVariant): ScoreInputs {
  const gHeight = gHeightOf(geometry);
  const targetY = getTargetLineYNorm(geometry, variant);
  const limits = nudgeLimits(geometry.glassBox.y1, geometry.glassBox.y2, geometry.detectedY, gHeight);
  return {
    targetY,
    gHeight,
    detectedY: geometry.detectedY,
    nudgeMinY: limits.nudgeMinY,
    nudgeMaxY: limits.nudgeMaxY,
    approvedY: null,
    proposedY: null,
  };
}

export function computeSplitScore(inputs: ScoreInputs, previewY?: number): SplitScore {
  assertFinite(inputs.targetY, "LINE_UNCERTAIN");
  assertFinite(inputs.gHeight, "LOW_CONFIDENCE");
  assertFinite(inputs.detectedY, "LINE_UNCERTAIN");
  assertFinite(inputs.nudgeMinY, "LINE_UNCERTAIN");
  assertFinite(inputs.nudgeMaxY, "LINE_UNCERTAIN");
  if (!(inputs.gHeight > 0)) throw new ScoringError("impossible height", "LOW_CONFIDENCE");
  if (!(inputs.nudgeMinY <= inputs.nudgeMaxY)) throw new ScoringError("inverted nudge bounds", "LINE_UNCERTAIN");
  if (inputs.approvedY !== null) assertFinite(inputs.approvedY, "LINE_UNCERTAIN");
  const yLine = previewY ?? inputs.approvedY ?? inputs.detectedY;
  assertFinite(yLine, "LINE_UNCERTAIN");
  if (yLine < inputs.nudgeMinY || yLine > inputs.nudgeMaxY) {
    throw new ScoringError("line outside nudge bounds", "LINE_UNCERTAIN");
  }
  const signedDelta = (yLine - inputs.targetY) / inputs.gHeight;
  assertFinite(signedDelta, "LINE_UNCERTAIN");
  return { signedDelta, scoreQ: scoreQFromDistance(Math.abs(signedDelta)) };
}

function roundCalloutBoundary(distance: number): number {
  const scale = 10 ** CALLOUT_BOUNDARY_DIGITS;
  return Math.round(distance * scale) / scale;
}

export function formatMissCallout(signedDelta: number): string {
  assertFinite(signedDelta, "LINE_UNCERTAIN");
  const absolute = Math.abs(signedDelta);
  const boundary = roundCalloutBoundary(absolute);
  if (boundary <= CALLOUT_DEAD_ON) return "Dead-on split!";
  const above = signedDelta < 0;
  const direction = above ? "above" : "below";
  const distance = `${absolute.toFixed(2)} G ${direction}`;
  if (boundary <= CALLOUT_HAIR) {
    return `${above ? "A hair high" : "A hair low"} — ${distance}`;
  }
  if (boundary <= CALLOUT_JUST) {
    return `${above ? "Just above" : "Just below"} — ${distance}`;
  }
  return `${above ? "Missed high" : "Missed low"} — ${distance}`;
}
