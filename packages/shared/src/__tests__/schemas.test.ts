import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RETAKE_CODES } from "../constants.js";
import {
  afterOkSchema,
  apiErrorSchema,
  assertCredentialFree,
  beforeOkSchema,
  createRoomBodySchema,
  cvFailureSchema,
  cvRetakeSchema,
  healthResponseSchema,
  lockWagerBodySchema,
  normBoxSchema,
  projectAttemptForViewer,
  roomPreviewSchema,
  roomSnapshotSchema,
  toRoomPreview,
  wsClientMessageSchema,
  type Attempt,
} from "../schemas.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(here, "../../fixtures/cv-contract.json");
const fixtureText = readFileSync(fixturePath, "utf8");
const fixture = JSON.parse(fixtureText) as {
  accept: Array<{ name: string; schema: string; value: unknown; variant?: string }>;
  reject: Array<{ name: string; schema: string; value: unknown }>;
};

const validators = {
  beforeOk: beforeOkSchema,
  afterOk: afterOkSchema,
  cvRetake: cvRetakeSchema,
  cvFailure: cvFailureSchema,
  normBox: normBoxSchema,
} as const;

const owner = "00000000-0000-4000-8000-00000000000a";
const other = "00000000-0000-4000-8000-00000000000b";
const roomId = "00000000-0000-4000-8000-00000000000c";
const attemptId = "00000000-0000-4000-8000-00000000000d";

const review: Attempt["ownReview"] = {
  targetY: 0.48,
  gHeight: 0.1,
  detectedY: 0.485,
  nudgeMinY: 0.46,
  nudgeMaxY: 0.51,
  approvedY: null,
  proposedY: null,
};

function attempt(): Attempt {
  return {
    id: attemptId,
    playerId: owner,
    beforeVerified: true,
    isGuinness00: false,
    wagerLocked: true,
    afterSubmitted: true,
    scoreQ: 9745,
    signedDelta: 0.05,
    disputeStatus: "none",
    nudgeCount: 0,
    proposal: null,
    ownReview: review,
  };
}

describe("cv contract fixtures", () => {
  it("contains no images", () => {
    expect(fixtureText).not.toMatch(/data:image|base64|\/9j\/|"pixels"|"jpeg"/i);
  });

  it("accepts the shared examples and rejects the invalid ones", () => {
    expect(fixture.accept.filter((item) => item.schema === "afterOk").map((item) => item.variant)).toEqual([
      "g_crossbar",
      "bottom_of_harp",
      "top_of_guinness",
    ]);
    for (const code of RETAKE_CODES) {
      expect(fixture.accept.some((item) => item.name === `retake-${code}`)).toBe(true);
    }
    for (const item of fixture.accept) {
      const schema = validators[item.schema as keyof typeof validators];
      expect(schema.safeParse(item.value).success, item.name).toBe(true);
    }
    for (const item of fixture.reject) {
      const schema = validators[item.schema as keyof typeof validators];
      expect(schema.safeParse(item.value).success, item.name).toBe(false);
    }
  });
});

describe("public projections", () => {
  it("keeps the preview credential-free", () => {
    const preview = toRoomPreview({
      code: "ab23",
      status: "LOBBY",
      playerCount: 2,
      potUnitLabel: "pts",
      payoutMode: "winner_takes_pot",
      scoringVariant: "g_crossbar",
    });
    expect(preview.code).toBe("AB23");
    expect(roomPreviewSchema.safeParse({ ...preview, hostNickname: "Ada" }).success).toBe(false);
    expect(roomPreviewSchema.safeParse({ ...preview, token: "x" }).success).toBe(false);
    expect(roomPreviewSchema.safeParse({ ...preview, players: [] }).success).toBe(false);
    assertCredentialFree(preview);
  });

  it("masks scores until review and keeps the proof scalars on the owner", () => {
    const full = attempt();
    const hidden = projectAttemptForViewer(full, owner, "DRINKING", true);
    expect(hidden.scoreQ).toBeNull();
    expect(hidden.signedDelta).toBeNull();
    expect(hidden.ownReview).toBeNull();
    expect(hidden.afterSubmitted).toBe(true);

    const live = projectAttemptForViewer(full, owner, "DRINKING", false);
    expect(live.scoreQ).toBe(9745);
    expect(live.signedDelta).toBe(0.05);
    expect(live.ownReview).toBeNull();

    const mine = projectAttemptForViewer(full, owner, "REVIEW", true);
    const theirs = projectAttemptForViewer(full, other, "REVIEW", true);
    expect(mine.ownReview).toEqual(review);
    expect(theirs.scoreQ).toBe(9745);
    expect(theirs.ownReview).toBeNull();

    const settled = projectAttemptForViewer(full, owner, "SETTLED", false);
    expect(settled.scoreQ).toBe(9745);
    expect(settled.signedDelta).toBeNull();
    expect(settled.ownReview).toBeNull();
  });

  it("rejects credentials on a room snapshot", () => {
    const snapshot = {
      id: roomId,
      code: "AB23",
      version: 1,
      serverNow: 10,
      expiresAt: 20,
      status: "LOBBY",
      hostPlayerId: owner,
      viewerId: owner,
      settings: {
        potUnitType: "points",
        potUnitLabel: "pts",
        unitScale: 1,
        payoutMode: "winner_takes_pot",
        defaultAnteMinor: 5,
        scoringVariant: "g_crossbar",
        drinkWindowSec: 180,
        simultaneousReveal: true,
      },
      players: [
        { id: owner, nickname: "Ada", avatarEmoji: "🍺", isActive: true, joinedAt: 1 },
      ],
      round: null,
      balances: [],
      transfers: [],
      lastSettlement: null,
    };
    expect(roomSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(roomSnapshotSchema.safeParse({ ...snapshot, token: "secret" }).success).toBe(false);
    expect(roomSnapshotSchema.safeParse({ ...snapshot, glassBox: { x1: 0, y1: 0, x2: 1, y2: 1 } }).success).toBe(false);
    assertCredentialFree(roomSnapshotSchema.parse(snapshot));
    expect(() => assertCredentialFree({ ...snapshot, sessionToken: "nope" })).toThrow(/credential/);
  });
});

describe("command schemas", () => {
  it("canonicalizes a create-room body and rejects unknown fields", () => {
    const created = createRoomBodySchema.parse({
      hostNickname: "  Ada  ",
      potUnitType: "points",
      potUnitLabel: "pts",
      defaultAnteMinor: 5,
      payoutMode: "winner_takes_pot",
      scoringVariant: "g_crossbar",
    });
    expect(created.hostNickname).toBe("Ada");
    expect(created.avatarEmoji).toBe("🍺");
    expect(created.drinkWindowSec).toBe(180);
    expect(created.simultaneousReveal).toBe(true);
    expect(createRoomBodySchema.safeParse({ ...created, debug: true }).success).toBe(false);
    expect(
      createRoomBodySchema.safeParse({
        hostNickname: "Ada",
        potUnitType: "points",
        potUnitLabel: "pts",
        defaultAnteMinor: 5,
        payoutMode: "side_bets",
        scoringVariant: "g_crossbar",
      }).success,
    ).toBe(false);
    expect(lockWagerBodySchema.safeParse({}).success).toBe(true);
    expect(lockWagerBodySchema.safeParse({ amount: 1 }).success).toBe(false);
  });

  it("parses health, errors, and socket frames", () => {
    expect(healthResponseSchema.parse({ ok: true, cvHealthy: true, cvBackend: "heuristic" }).cvBackend).toBe("heuristic");
    expect(
      apiErrorSchema.parse({ error: { code: "TOO_DARK", message: "Too dark — move near a light or try the torch if available.", retryable: false } }).error.code,
    ).toBe("TOO_DARK");
    const token = "a".repeat(43);
    const frame = wsClientMessageSchema.parse({ type: "auth", code: "ab23", token });
    expect(frame.type === "auth" ? frame.code : "").toBe("AB23");
    expect(wsClientMessageSchema.parse({ type: "resync" })).toEqual({ type: "resync" });
    expect(wsClientMessageSchema.safeParse({ type: "auth", code: "AB23", token, photo: "nope" }).success).toBe(false);
  });
});

describe("library source", () => {
  it("does not mention photo persistence or cashu", () => {
    const root = resolve(here, "..");
    const files = readdirSync(root).filter((name) => name.endsWith(".ts"));
    const source = files.map((name) => readFileSync(resolve(root, name), "utf8")).join("\n");
    expect(source.toLowerCase()).not.toMatch(/cashu|writefile|localstorage|indexeddb/);
  });
});
