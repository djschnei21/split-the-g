import { z } from "zod";
import {
  API_ERROR_CODES,
  AVATAR_EMOJIS,
  BET_STATUSES,
  BET_TYPES,
  CV_BACKENDS,
  CV_FAILURE_CODES,
  DEFAULT_AVATAR,
  DEFAULT_DRINK_WINDOW_SEC,
  DEFAULT_SIMULTANEOUS_REVEAL,
  DISPUTE_STATUSES,
  LEDGER_REASONS,
  MAX_DRINK_WINDOW_SEC,
  MAX_NUDGE_PROPOSALS,
  MAX_SEATS_PER_NIGHT,
  MAX_STAKE_MINOR,
  MIN_DRINK_WINDOW_SEC,
  MIN_STAKE_MINOR,
  PAYOUT_MODES,
  POT_UNIT_TYPES,
  RETAKE_CODES,
  ROOM_STATUSES,
  ROUND_STATUSES,
  SCORE_Q_MAX,
  SCORE_Q_MIN,
  SCORING_VARIANTS,
  STAGE1_CLASS_NAMES,
  VOTES,
  type PayoutMode,
  type RoomStatus,
  type RoundStatus,
  type ScoringVariant,
} from "./constants.js";
import { assertCommonAmount, canonicalUnit, isValidRoomCode, normalizeRoomCode, parseAvatar, parseNickname } from "./units.js";

const unitInterval = z.number().min(0).max(1);
const safeId = z.uuidv4();
const unixMs = z.int().nonnegative();
const scoreQ = z.int().min(SCORE_Q_MIN).max(SCORE_Q_MAX);
const minorStake = z.int().min(MIN_STAKE_MINOR).max(MAX_STAKE_MINOR);
const proposalIndex = z.union([z.literal(1), z.literal(2)]);

export const uuidSchema = safeId;
export const unixMsSchema = unixMs;
export const scoreQSchema = scoreQ;
export const idempotencyKeySchema = z.uuidv4();
export const sessionTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const modelVersionSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);

export const roomCodeSchema = z
  .string()
  .max(32)
  .superRefine((value, ctx) => {
    if (!isValidRoomCode(value)) ctx.addIssue("Invalid room code");
  })
  .transform((value) => (isValidRoomCode(value) ? normalizeRoomCode(value) : value));

export const nicknameSchema = z
  .string()
  .min(1)
  .max(80)
  .superRefine((value, ctx) => {
    try {
      parseNickname(value);
    } catch {
      ctx.addIssue("Invalid nickname");
    }
  })
  .transform((value) => {
    try {
      return parseNickname(value).nickname;
    } catch {
      return value;
    }
  });

export const avatarSchema = z
  .string()
  .superRefine((value, ctx) => {
    try {
      parseAvatar(value);
    } catch {
      ctx.addIssue("Invalid avatar");
    }
  })
  .transform((value) => {
    try {
      return parseAvatar(value);
    } catch {
      return DEFAULT_AVATAR;
    }
  });

export const potUnitTypeSchema = z.enum(POT_UNIT_TYPES);
export const payoutModeSchema = z.enum(PAYOUT_MODES);
export const scoringVariantSchema = z.enum(SCORING_VARIANTS);
export const roomStatusSchema = z.enum(ROOM_STATUSES);
export const roundStatusSchema = z.enum(ROUND_STATUSES);
export const disputeStatusSchema = z.enum(DISPUTE_STATUSES);
export const betTypeSchema = z.enum(BET_TYPES);
export const betStatusSchema = z.enum(BET_STATUSES);
export const voteSchema = z.enum(VOTES);
export const ledgerReasonSchema = z.enum(LEDGER_REASONS);
export const cvBackendSchema = z.enum(CV_BACKENDS);
export const retakeCodeSchema = z.enum(RETAKE_CODES);
export const cvFailureCodeSchema = z.enum(CV_FAILURE_CODES);
export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);

export const normBoxSchema = z
  .strictObject({
    x1: unitInterval,
    y1: unitInterval,
    x2: unitInterval,
    y2: unitInterval,
    confidence: unitInterval,
  })
  .superRefine((box, ctx) => {
    if (!(box.x1 < box.x2) || !(box.y1 < box.y2)) ctx.addIssue("Flipped box");
  });

export type NormBox = z.infer<typeof normBoxSchema>;

function containsBox(outer: NormBox, inner: NormBox): boolean {
  return inner.x1 >= outer.x1 && inner.y1 >= outer.y1 && inner.x2 <= outer.x2 && inner.y2 <= outer.y2;
}

export const cvGeometrySchema = z
  .strictObject({
    glassBox: normBoxSchema,
    gBox: normBoxSchema,
    barBox: normBoxSchema.nullable(),
    harpBox: normBoxSchema.nullable(),
    wordmarkBox: normBoxSchema.nullable(),
    detectedY: unitInterval,
  })
  .superRefine((geometry, ctx) => {
    if (!containsBox(geometry.glassBox, geometry.gBox)) ctx.addIssue("Landmark outside glass");
    if (!(geometry.gBox.y2 - geometry.gBox.y1 > 0)) ctx.addIssue("Impossible height");
    if (geometry.detectedY < geometry.glassBox.y1 || geometry.detectedY > geometry.glassBox.y2) {
      ctx.addIssue("Line outside glass");
    }
    for (const box of [geometry.barBox, geometry.harpBox, geometry.wordmarkBox]) {
      if (box && !containsBox(geometry.glassBox, box)) ctx.addIssue("Landmark outside glass");
    }
  });

export type CvGeometry = z.infer<typeof cvGeometrySchema>;

export const scoreInputsSchema = z
  .strictObject({
    targetY: unitInterval,
    gHeight: z.number().gt(0).max(1),
    detectedY: unitInterval,
    nudgeMinY: unitInterval,
    nudgeMaxY: unitInterval,
    approvedY: unitInterval.nullable(),
    proposedY: unitInterval.nullable(),
  })
  .superRefine((inputs, ctx) => {
    if (inputs.nudgeMinY > inputs.nudgeMaxY) ctx.addIssue("Inverted nudge bounds");
  });

export type ScoreInputs = z.infer<typeof scoreInputsSchema>;

export const detectorHitSchema = z
  .strictObject({
    classId: z.int().min(0).max(STAGE1_CLASS_NAMES.length - 1),
    confidence: unitInterval,
    x1: z.number(),
    y1: z.number(),
    x2: z.number(),
    y2: z.number(),
  })
  .superRefine((hit, ctx) => {
    if (!(hit.x1 < hit.x2) || !(hit.y1 < hit.y2)) ctx.addIssue("Flipped box");
  });

export type DetectorHit = z.infer<typeof detectorHitSchema>;

export const beforeOkSchema = z.strictObject({
  ok: z.literal(true),
  verified: z.literal(true),
  isGuinness00: z.boolean(),
  confidence: unitInterval,
  modelVersion: modelVersionSchema,
  glassTop: unitInterval.optional(),
  glassBottom: unitInterval.optional(),
  suggestedY: unitInterval.optional(),
  snapped: z.boolean().optional(),
  seamT: unitInterval.optional(),
  letterT: z.number().gt(0).max(1).optional(),
});

export const glassPlacementSchema = z
  .strictObject({
    glassTop: unitInterval,
    glassBottom: unitInterval,
    suggestedY: unitInterval,
    snapped: z.boolean(),
  })
  .refine((value) => value.glassBottom > value.glassTop, { message: "glass is empty" });

const photoGeometrySchema = z.strictObject({
  glassBox: normBoxSchema,
  detectedY: unitInterval,
  barY: unitInterval.nullable(),
}).refine(({ glassBox, detectedY, barY }) =>
  [detectedY, barY].every((y) => y === null || (y >= glassBox.y1 && y <= glassBox.y2)),
);

export const afterOkSchema = z.strictObject({
  ok: z.literal(true),
  geometry: z.union([cvGeometrySchema, photoGeometrySchema]),
  confidence: unitInterval,
  modelVersion: modelVersionSchema,
});

export const cvRetakeSchema = z.strictObject({
  ok: z.literal(false),
  reasonCode: retakeCodeSchema,
});

export const cvFailureSchema = z.strictObject({
  ok: z.literal(false),
  reasonCode: cvFailureCodeSchema,
});

export const beforeResponseSchema = z.union([beforeOkSchema, cvRetakeSchema, cvFailureSchema]);
export const afterResponseSchema = z.union([afterOkSchema, cvRetakeSchema, cvFailureSchema]);

export const cvHealthSchema = z.strictObject({
  ok: z.boolean(),
  backend: cvBackendSchema,
  modelVersion: modelVersionSchema,
});

export const healthResponseSchema = z.strictObject({
  ok: z.literal(true),
  cvHealthy: z.literal(true),
  cvBackend: cvBackendSchema,
});

export const apiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: apiErrorCodeSchema,
    message: z.string().min(1).max(240),
    retryable: z.boolean(),
  }),
});

export const leaveResponseSchema = z.strictObject({ left: z.literal(true) });

const createRoomFields = z.strictObject({
  hostNickname: nicknameSchema,
  avatarEmoji: z.enum(AVATAR_EMOJIS).optional().default(DEFAULT_AVATAR),
  potUnitType: potUnitTypeSchema,
  potUnitLabel: z.string().min(1).max(24),
  defaultAnteMinor: z.int().min(0).max(MAX_STAKE_MINOR),
  payoutMode: payoutModeSchema,
  scoringVariant: scoringVariantSchema,
  drinkWindowSec: z
    .int()
    .min(MIN_DRINK_WINDOW_SEC)
    .max(MAX_DRINK_WINDOW_SEC)
    .optional()
    .default(DEFAULT_DRINK_WINDOW_SEC),
  simultaneousReveal: z.boolean().optional().default(DEFAULT_SIMULTANEOUS_REVEAL),
});

export const createRoomBodySchema = createRoomFields
  .superRefine((body, ctx) => {
    try {
      canonicalUnit(body.potUnitType, body.potUnitLabel);
      assertCommonAmount(body.payoutMode, body.defaultAnteMinor);
    } catch {
      ctx.addIssue("Invalid pot unit or amount");
    }
  })
  .transform((body) => {
    try {
      return { ...body, potUnitLabel: canonicalUnit(body.potUnitType, body.potUnitLabel).potUnitLabel };
    } catch {
      return body;
    }
  });

export const joinBodySchema = z.strictObject({
  nickname: nicknameSchema,
  avatarEmoji: z.enum(AVATAR_EMOJIS).optional().default(DEFAULT_AVATAR),
});

export const expectedVersionSchema = z.strictObject({
  expectedVersion: z.int().positive(),
});

export const settingsPatchSchema = expectedVersionSchema
  .extend({
    defaultAnteMinor: z.int().min(0).max(MAX_STAKE_MINOR).optional(),
    scoringVariant: scoringVariantSchema.optional(),
    drinkWindowSec: z.int().min(MIN_DRINK_WINDOW_SEC).max(MAX_DRINK_WINDOW_SEC).optional(),
    simultaneousReveal: z.boolean().optional(),
  })
  .superRefine((body, ctx) => {
    if (
      body.defaultAnteMinor === undefined &&
      body.scoringVariant === undefined &&
      body.drinkWindowSec === undefined &&
      body.simultaneousReveal === undefined
    ) {
      ctx.addIssue("At least one setting is required");
    }
  });

export const hostTransferBodySchema = expectedVersionSchema.extend({
  newHostPlayerId: safeId,
});

export const claimHostBodySchema = expectedVersionSchema;
export const membershipBodySchema = expectedVersionSchema;
export const startRoundBodySchema = expectedVersionSchema;
export const startDrinkBodySchema = expectedVersionSchema;
export const settleBodySchema = expectedVersionSchema;
export const cancelRoundBodySchema = expectedVersionSchema;
export const lockWagerBodySchema = z.strictObject({});
export const setTargetBodySchema = z.strictObject({
  glassT: unitInterval,
});

export const sideBetBodySchema = z
  .strictObject({
    counterpartyPlayerId: safeId,
    betType: betTypeSchema,
    targetPlayerId: safeId.optional(),
    thresholdQ: scoreQ.optional(),
    stakeAmountMinor: minorStake,
  })
  .superRefine((body, ctx) => {
    const hasTarget = body.targetPlayerId !== undefined;
    const hasThreshold = body.thresholdQ !== undefined;
    if (body.betType === "head_to_head" && (hasTarget || hasThreshold)) ctx.addIssue("Unexpected threshold fields");
    if (body.betType === "score_threshold" && (!hasTarget || !hasThreshold)) ctx.addIssue("Threshold fields required");
  });

export const sideBetRespondBodySchema = z.strictObject({
  action: z.enum(["accept", "decline", "cancel"]),
});

export const nudgeBodySchema = z.strictObject({
  proposalIndex,
  nudgedLineYNorm: unitInterval,
});

export const nudgeVoteBodySchema = z.strictObject({
  proposalIndex,
  vote: voteSchema,
});

export const roomPreviewSchema = z.strictObject({
  code: roomCodeSchema,
  status: roomStatusSchema,
  playerCount: z.int().min(0).max(MAX_SEATS_PER_NIGHT),
  potUnitLabel: z.string().min(1).max(12),
  payoutMode: payoutModeSchema,
  scoringVariant: scoringVariantSchema,
});

export type RoomPreview = z.infer<typeof roomPreviewSchema>;

export const settingsSchema = z
  .strictObject({
    potUnitType: potUnitTypeSchema,
    potUnitLabel: z.string().min(1).max(12),
    unitScale: z.union([z.literal(1), z.literal(100)]),
    payoutMode: payoutModeSchema,
    defaultAnteMinor: z.int().min(0).max(MAX_STAKE_MINOR),
    scoringVariant: scoringVariantSchema,
    drinkWindowSec: z.int().min(MIN_DRINK_WINDOW_SEC).max(MAX_DRINK_WINDOW_SEC),
    simultaneousReveal: z.boolean(),
  })
  .superRefine((settings, ctx) => {
    try {
      const unit = canonicalUnit(settings.potUnitType, settings.potUnitLabel);
      assertCommonAmount(settings.payoutMode, settings.defaultAnteMinor);
      if (unit.unitScale !== settings.unitScale || unit.potUnitLabel !== settings.potUnitLabel) {
        ctx.addIssue("Invalid pot unit");
      }
    } catch {
      ctx.addIssue("Invalid pot unit or amount");
    }
  });

export const seatSchema = z.strictObject({
  id: safeId,
  nickname: z.string().min(1).max(80),
  avatarEmoji: z.enum(AVATAR_EMOJIS),
  isActive: z.boolean(),
  joinedAt: unixMs,
});

export const sideBetViewSchema = z.strictObject({
  id: safeId,
  proposerPlayerId: safeId,
  counterpartyPlayerId: safeId,
  betType: betTypeSchema,
  targetPlayerId: safeId.nullable(),
  thresholdQ: scoreQ.nullable(),
  stakeAmountMinor: minorStake,
  status: betStatusSchema,
  winnerPlayerId: safeId.nullable(),
});

export const proposalSchema = z.strictObject({
  index: proposalIndex,
  expiresAt: unixMs,
  proposedQ: scoreQ,
  approvals: z.int().nonnegative(),
  rejections: z.int().nonnegative(),
  votesNeeded: z.int().positive(),
  hostOverrideId: safeId.nullable(),
  myVote: voteSchema.nullable(),
  canVote: z.boolean(),
});

export const attemptSchema = z.strictObject({
  id: safeId,
  playerId: safeId,
  beforeVerified: z.literal(true),
  isGuinness00: z.boolean(),
  wagerLocked: z.boolean(),
  afterSubmitted: z.boolean(),
  scoreQ: scoreQ.nullable(),
  signedDelta: z.number().nullable(),
  disputeStatus: disputeStatusSchema,
  nudgeCount: z.int().min(0).max(MAX_NUDGE_PROPOSALS),
  proposal: proposalSchema.nullable(),
  ownReview: scoreInputsSchema.nullable(),
});

export type Attempt = z.infer<typeof attemptSchema>;

export const roundSchema = z.strictObject({
  id: safeId,
  roundNumber: z.int().positive(),
  status: roundStatusSchema,
  payoutMode: payoutModeSchema,
  scoringVariant: scoringVariantSchema,
  anteAmountMinor: z.int().min(0).max(MAX_STAKE_MINOR),
  drinkWindowSec: z.int().min(MIN_DRINK_WINDOW_SEC).max(MAX_DRINK_WINDOW_SEC),
  simultaneousReveal: z.boolean(),
  startedAt: unixMs,
  drinkingStartedAt: unixMs.nullable(),
  drinkDeadlineAt: unixMs.nullable(),
  reviewStartedAt: unixMs.nullable(),
  settledAt: unixMs.nullable(),
  potTotalMinor: z.int().nonnegative(),
  attempts: z.array(attemptSchema),
  sideBets: z.array(sideBetViewSchema),
});

export type RoundView = z.infer<typeof roundSchema>;

export const balanceSchema = z.strictObject({
  playerId: safeId,
  netMinor: z.int(),
});

export const transferSchema = z.strictObject({
  fromPlayerId: safeId,
  toPlayerId: safeId,
  amountMinor: minorStake,
});

export const settlementViewSchema = z.strictObject({
  roundId: safeId,
  winnerPlayerIds: z.array(safeId),
  loserPlayerIds: z.array(safeId),
  entries: z.array(
    z.strictObject({
      playerId: safeId,
      sourceKey: z.string().min(1),
      reason: ledgerReasonSchema,
      deltaMinor: z.int(),
    }),
  ),
});

export const roomSnapshotSchema = z.strictObject({
  id: safeId,
  code: roomCodeSchema,
  version: z.int().positive(),
  serverNow: unixMs,
  expiresAt: unixMs,
  status: roomStatusSchema,
  hostPlayerId: safeId,
  viewerId: safeId,
  settings: settingsSchema,
  players: z.array(seatSchema),
  round: roundSchema.nullable(),
  balances: z.array(balanceSchema),
  transfers: z.array(transferSchema),
  lastSettlement: settlementViewSchema.nullable(),
});

export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;

export const roomSuccessSchema = z.strictObject({ room: roomSnapshotSchema });

export const wsClientMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("auth"),
    code: roomCodeSchema,
    token: sessionTokenSchema,
  }),
  z.strictObject({ type: z.literal("resync") }),
]);

export const wsServerMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("room_snapshot"),
    payload: roomSnapshotSchema,
  }),
  z.strictObject({
    type: z.literal("presence"),
    roomId: safeId,
    onlinePlayerIds: z.array(safeId),
    claimCandidateId: safeId.nullable(),
    claimAt: unixMs.nullable(),
    serverNow: unixMs,
  }),
]);

export const guestSessionSchema = z.strictObject({
  roomId: safeId,
  code: roomCodeSchema,
  playerId: safeId,
  token: sessionTokenSchema,
  expiresAt: unixMs,
});

const CREDENTIAL_KEYS = new Set([
  "token",
  "sessiontoken",
  "sessiontokenhash",
  "secret",
  "password",
  "authorization",
  "cookie",
  "image",
  "jpeg",
  "jpegbytes",
  "photo",
  "pixels",
  "dataurl",
  "blob",
  "exif",
  "thumbnail",
]);

export function assertCredentialFree(value: unknown): void {
  const pending: unknown[] = [value];
  const seen = new Set<object>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === null || typeof current !== "object") continue;
    if (seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    for (const [key, child] of Object.entries(current)) {
      if (CREDENTIAL_KEYS.has(key.toLowerCase())) {
        throw new Error(`credential field ${key}`);
      }
      pending.push(child);
    }
  }
}

export function toRoomPreview(input: {
  code: string;
  status: RoomStatus;
  playerCount: number;
  potUnitLabel: string;
  payoutMode: PayoutMode;
  scoringVariant: ScoringVariant;
}): RoomPreview {
  return roomPreviewSchema.parse({
    code: input.code,
    status: input.status,
    playerCount: input.playerCount,
    potUnitLabel: input.potUnitLabel,
    payoutMode: input.payoutMode,
    scoringVariant: input.scoringVariant,
  });
}

export function projectAttemptForViewer(
  attempt: Attempt,
  viewerId: string,
  roundStatus: RoundStatus,
  simultaneousReveal: boolean,
): Attempt {
  const hidden: Attempt = {
    ...attempt,
    scoreQ: null,
    signedDelta: null,
    proposal: null,
    ownReview: null,
  };
  if (roundStatus === "REVIEW") {
    return attemptSchema.parse({
      ...attempt,
      ownReview: attempt.playerId === viewerId ? attempt.ownReview : null,
    });
  }
  if (roundStatus === "SETTLED") {
    return attemptSchema.parse({ ...hidden, scoreQ: attempt.scoreQ });
  }
  if (roundStatus === "DRINKING" && !simultaneousReveal && attempt.afterSubmitted) {
    return attemptSchema.parse({
      ...hidden,
      scoreQ: attempt.scoreQ,
      signedDelta: attempt.signedDelta,
    });
  }
  return attemptSchema.parse(hidden);
}

export type CreateRoomBody = z.infer<typeof createRoomBodySchema>;
export type JoinBody = z.infer<typeof joinBodySchema>;
export type BeforeOk = z.infer<typeof beforeOkSchema>;
export type AfterOk = z.infer<typeof afterOkSchema>;
export type CvRetake = z.infer<typeof cvRetakeSchema>;
