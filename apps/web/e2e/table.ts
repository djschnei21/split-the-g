import {
  MAX_IMAGE_BYTES,
  computeSplitScore,
  createRoomBodySchema,
  joinBodySchema,
  projectAttemptForViewer,
  roomSnapshotSchema,
  type Attempt,
  type RoomSnapshot,
} from "@split-the-g/shared";
import type { Route, WebSocketRoute } from "@playwright/test";

type Seat = {
  id: string;
  nickname: string;
  avatarEmoji: RoomSnapshot["players"][number]["avatarEmoji"];
  token: string;
  isActive: boolean;
  joinedAt: number;
};

type RoundState = {
  id: string;
  roundNumber: number;
  status: "BEFORE_SNAP" | "DRINKING" | "REVIEW" | "SETTLED" | "CANCELED";
  startedAt: number;
  drinkingStartedAt: number | null;
  drinkDeadlineAt: number | null;
  reviewStartedAt: number | null;
  settledAt: number | null;
  attempts: Attempt[];
};

const REVIEW: Attempt["ownReview"] = {
  targetY: 0.5,
  gHeight: 0.2,
  detectedY: 0.52,
  nudgeMinY: 0.47,
  nudgeMaxY: 0.57,
  approvedY: null,
  proposedY: null,
};

export class Table {
  readonly id = crypto.randomUUID();
  readonly code = "2345";
  version = 1;
  expires = false;
  dropNextBeforeAck = false;
  readonly nudgeBodies: unknown[] = [];
  private hostId = "";
  private settings: RoomSnapshot["settings"] | null = null;
  private seats: Seat[] = [];
  private round: RoundState | null = null;
  private balances: RoomSnapshot["balances"] = [];
  private transfers: RoomSnapshot["transfers"] = [];
  private lastSettlement: RoomSnapshot["lastSettlement"] = null;
  private readonly idempotency = new Map<string, { status: number; body: string }>();
  private readonly sockets = new Set<{ route: WebSocketRoute; playerId: string | null }>();

  connect(route: WebSocketRoute): void {
    const socket = { route, playerId: null as string | null };
    this.sockets.add(socket);
    route.onMessage((raw) => {
      const text = typeof raw === "string" ? raw : raw.toString("utf8");
      let message: unknown;
      try {
        message = JSON.parse(text) as unknown;
      } catch {
        return;
      }
      if (!message || typeof message !== "object" || !("type" in message)) return;
      const record = message as { type?: string; code?: string; token?: string };
      if (record.type === "auth") {
        const seat = this.seats.find((item) => item.token === record.token && item.isActive);
        if (!seat || record.code !== this.code || this.expires) {
          void route.close({ code: this.expires ? 4001 : 1008, reason: this.expires ? "expired" : "unauthorized" });
          return;
        }
        socket.playerId = seat.id;
        this.push(socket);
        return;
      }
      if (record.type === "resync" && socket.playerId) this.push(socket);
    });
    route.onClose(() => this.sockets.delete(socket));
  }

  async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (this.expires && method === "GET") {
      await this.fail(route, 410, "ROOM_EXPIRED", "This room has expired.", false);
      return;
    }
    const key = request.headers()["idempotency-key"];
    if (key && method !== "GET") {
      const prior = this.idempotency.get(key);
      if (prior) {
        await route.fulfill({ status: prior.status, contentType: "application/json", body: prior.body });
        return;
      }
    }
    const token = request.headers()["x-session-token"] ?? "";
    try {
      if (method === "POST" && path === "/api/rooms") {
        await this.create(route, token, key, request.postData() ?? "");
        return;
      }
      const preview = /^\/api\/rooms\/([^/]+)\/preview$/u.exec(path);
      if (method === "GET" && preview) {
        await this.preview(route, decodeURIComponent(preview[1] ?? ""));
        return;
      }
      const join = /^\/api\/rooms\/([^/]+)\/join$/u.exec(path);
      if (method === "POST" && join) {
        await this.join(route, decodeURIComponent(join[1] ?? ""), token, key, request.postData() ?? "");
        return;
      }
      const room = /^\/api\/rooms\/([^/]+)$/u.exec(path);
      if (method === "GET" && room) {
        await this.read(route, token);
        return;
      }
      const seat = this.seats.find((item) => item.token === token && item.isActive);
      if (!seat) {
        await this.fail(route, 401, "INVALID_SESSION", "Your seat is no longer valid.", false);
        return;
      }
      const json = () => JSON.parse(request.postData() || "{}") as Record<string, unknown>;
      if (method === "POST" && path === `/api/rooms/${this.code}/rounds`) {
        await this.startRound(route, seat, key, json());
        return;
      }
      const before = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/before-snap$`, "u").exec(path);
      if (method === "POST" && before) {
        await this.beforeSnap(route, seat, key, before[1] ?? "", request.postDataBuffer());
        return;
      }
      const lock = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/lock-wager$`, "u").exec(path);
      if (method === "POST" && lock) {
        await this.lock(route, seat, key, lock[1] ?? "");
        return;
      }
      const drink = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/start-drink$`, "u").exec(path);
      if (method === "POST" && drink) {
        await this.drink(route, seat, key, drink[1] ?? "", json());
        return;
      }
      const after = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/after-snap$`, "u").exec(path);
      if (method === "POST" && after) {
        await this.afterSnap(route, seat, key, after[1] ?? "", request.postDataBuffer());
        return;
      }
      const nudge = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/attempts/([^/]+)/nudge$`, "u").exec(path);
      if (method === "POST" && nudge) {
        await this.nudge(route, seat, key, nudge[2] ?? "", json());
        return;
      }
      const vote = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/attempts/([^/]+)/nudge-vote$`, "u").exec(path);
      if (method === "POST" && vote) {
        await this.vote(route, seat, key, vote[2] ?? "", json());
        return;
      }
      const settle = new RegExp(`^/api/rooms/${this.code}/rounds/([^/]+)/settle$`, "u").exec(path);
      if (method === "POST" && settle) {
        await this.settle(route, seat, key, settle[1] ?? "", json());
        return;
      }
      if (method === "POST" && path === `/api/rooms/${this.code}/leave`) {
        await this.leave(route, seat, key);
        return;
      }
      await this.fail(route, 404, "NOT_FOUND", "That action doesn't fit the current round.", false);
    } catch {
      await this.fail(route, 400, "MALFORMED", "Something went wrong. Check the room and try again.", false);
    }
  }

  private async create(route: Route, token: string, key: string | undefined, raw: string): Promise<void> {
    const parsed = createRoomBodySchema.safeParse(JSON.parse(raw));
    if (!parsed.success || token.length < 20) {
      await this.fail(route, 400, "MALFORMED", "Enter the common amount for this room.", false);
      return;
    }
    const body = parsed.data;
    const id = crypto.randomUUID();
    this.hostId = id;
    this.settings = {
      potUnitType: body.potUnitType,
      potUnitLabel: body.potUnitLabel,
      unitScale: body.potUnitType === "currency" ? 100 : 1,
      payoutMode: body.payoutMode,
      defaultAnteMinor: body.defaultAnteMinor,
      scoringVariant: body.scoringVariant,
      drinkWindowSec: body.drinkWindowSec,
      simultaneousReveal: body.simultaneousReveal,
    };
    this.seats = [
      {
        id,
        nickname: body.hostNickname,
        avatarEmoji: body.avatarEmoji,
        token,
        isActive: true,
        joinedAt: Date.now(),
      },
    ];
    await this.ok(route, key, this.view(id));
  }

  private async preview(route: Route, code: string): Promise<void> {
    if (code !== this.code || !this.settings) {
      await this.fail(route, 404, "NOT_FOUND", "That room isn't available.", false);
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        code: this.code,
        status: this.status(),
        playerCount: this.seats.filter((seat) => seat.isActive).length,
        potUnitLabel: this.settings.potUnitLabel,
        payoutMode: this.settings.payoutMode,
        scoringVariant: this.settings.scoringVariant,
      }),
    });
  }

  private async join(route: Route, code: string, token: string, key: string | undefined, raw: string): Promise<void> {
    const parsed = joinBodySchema.safeParse(JSON.parse(raw));
    if (code !== this.code || !parsed.success || !this.settings) {
      await this.fail(route, 404, "NOT_FOUND", "That room isn't available.", false);
      return;
    }
    if (this.seats.some((seat) => seat.nickname.toLowerCase() === parsed.data.nickname.toLowerCase() && seat.isActive)) {
      await this.fail(route, 409, "CONFLICT", "That name is already in this room.", false);
      return;
    }
    const id = crypto.randomUUID();
    this.seats.push({
      id,
      nickname: parsed.data.nickname,
      avatarEmoji: parsed.data.avatarEmoji,
      token,
      isActive: true,
      joinedAt: Date.now(),
    });
    this.version += 1;
    await this.ok(route, key, this.view(id));
  }

  private async read(route: Route, token: string): Promise<void> {
    const seat = this.seats.find((item) => item.token === token && item.isActive);
    if (!seat) {
      await this.fail(route, 401, "INVALID_SESSION", "Your seat is no longer valid.", false);
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ room: this.view(seat.id) }) });
  }

  private async startRound(route: Route, seat: Seat, key: string | undefined, body: Record<string, unknown>): Promise<void> {
    if (seat.id !== this.hostId) {
      await this.fail(route, 403, "FORBIDDEN", "Only the host can start the round.", false);
      return;
    }
    if (!this.fresh(body)) {
      await this.fail(route, 409, "STALE_ROOM", "The room changed. Review the latest state before trying again.", false);
      return;
    }
    const settings = this.settings;
    if (!settings) return;
    const now = Date.now();
    this.round = {
      id: crypto.randomUUID(),
      roundNumber: (this.round?.roundNumber ?? 0) + 1,
      status: "BEFORE_SNAP",
      startedAt: now,
      drinkingStartedAt: null,
      drinkDeadlineAt: null,
      reviewStartedAt: null,
      settledAt: null,
      attempts: [],
    };
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async beforeSnap(route: Route, seat: Seat, key: string | undefined, roundId: string, bytes: Buffer | null): Promise<void> {
    if (!this.round || this.round.id !== roundId || this.round.status !== "BEFORE_SNAP") {
      await this.fail(route, 409, "WRONG_PHASE", "That action doesn't fit the current round.", false);
      return;
    }
    if (!jpeg(bytes)) {
      await this.fail(route, 400, "INVALID_IMAGE", "Couldn't read photo. Please snap again.", false);
      return;
    }
    if (!this.round.attempts.some((attempt) => attempt.playerId === seat.id)) {
      this.round.attempts.push(attemptFor(seat.id));
      this.version += 1;
    }
    if (this.dropNextBeforeAck) {
      this.dropNextBeforeAck = false;
      await route.abort("failed");
      this.broadcast();
      return;
    }
    await this.ok(route, key, this.view(seat.id));
  }

  private async lock(route: Route, seat: Seat, key: string | undefined, roundId: string): Promise<void> {
    const attempt = this.attempt(roundId, seat.id);
    if (!attempt || this.round?.status !== "BEFORE_SNAP") {
      await this.fail(route, 409, "WRONG_PHASE", "That action doesn't fit the current round.", false);
      return;
    }
    attempt.wagerLocked = true;
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async drink(route: Route, seat: Seat, key: string | undefined, roundId: string, body: Record<string, unknown>): Promise<void> {
    if (seat.id !== this.hostId || !this.round || this.round.id !== roundId || this.round.status !== "BEFORE_SNAP") {
      await this.fail(route, 409, "WRONG_PHASE", "That action doesn't fit the current round.", false);
      return;
    }
    if (!this.fresh(body)) {
      await this.fail(route, 409, "STALE_ROOM", "The room changed. Review the latest state before trying again.", false);
      return;
    }
    const now = Date.now();
    this.round.status = "DRINKING";
    this.round.drinkingStartedAt = now;
    this.round.drinkDeadlineAt = now + (this.settings?.drinkWindowSec ?? 180) * 1000;
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async afterSnap(route: Route, seat: Seat, key: string | undefined, roundId: string, bytes: Buffer | null): Promise<void> {
    const attempt = this.attempt(roundId, seat.id);
    if (!attempt || !attempt.wagerLocked || this.round?.status !== "DRINKING") {
      await this.fail(route, 409, "WRONG_PHASE", "That action doesn't fit the current round.", false);
      return;
    }
    if (!jpeg(bytes)) {
      await this.fail(route, 400, "INVALID_IMAGE", "Couldn't read photo. Please snap again.", false);
      return;
    }
    const score = computeSplitScore(REVIEW);
    attempt.afterSubmitted = true;
    attempt.scoreQ = score.scoreQ;
    attempt.signedDelta = score.signedDelta;
    attempt.ownReview = { ...REVIEW };
    this.maybeReview();
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async nudge(route: Route, seat: Seat, key: string | undefined, attemptId: string, body: Record<string, unknown>): Promise<void> {
    this.nudgeBodies.push(body);
    const attempt = this.round?.attempts.find((item) => item.id === attemptId && item.playerId === seat.id);
    const y = body.nudgedLineYNorm;
    if (!attempt?.ownReview || this.round?.status !== "REVIEW" || typeof y !== "number" || typeof body.proposalIndex !== "number") {
      await this.fail(route, 409, "WRONG_PHASE", "That action doesn't fit the current round.", false);
      return;
    }
    const score = computeSplitScore(attempt.ownReview, y);
    attempt.proposal = {
      index: body.proposalIndex === 2 ? 2 : 1,
      expiresAt: Date.now() + 30_000,
      proposedQ: score.scoreQ,
      approvals: 0,
      rejections: 0,
      votesNeeded: 1,
      hostOverrideId: null,
      myVote: null,
      canVote: true,
    };
    attempt.nudgeCount += 1;
    attempt.disputeStatus = "pending";
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async vote(route: Route, seat: Seat, key: string | undefined, attemptId: string, body: Record<string, unknown>): Promise<void> {
    const attempt = this.round?.attempts.find((item) => item.id === attemptId);
    if (!attempt?.proposal || !attempt.ownReview || attempt.playerId === seat.id || this.round?.status !== "REVIEW") {
      await this.fail(route, 409, "WRONG_PHASE", "That action doesn't fit the current round.", false);
      return;
    }
    if (body.vote === "approve") {
      const y = attempt.ownReview.detectedY - 0.002;
      const score = computeSplitScore(attempt.ownReview, y);
      attempt.ownReview = { ...attempt.ownReview, approvedY: y };
      attempt.scoreQ = score.scoreQ;
      attempt.signedDelta = score.signedDelta;
      attempt.disputeStatus = "table_adjusted";
      attempt.proposal = null;
    } else {
      attempt.disputeStatus = "rejected";
      attempt.proposal = null;
    }
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async settle(route: Route, seat: Seat, key: string | undefined, roundId: string, body: Record<string, unknown>): Promise<void> {
    if (seat.id !== this.hostId || !this.round || this.round.id !== roundId || this.round.status !== "REVIEW" || !this.fresh(body)) {
      await this.fail(route, 409, "STALE_ROOM", "The room changed. Review the latest state before trying again.", false);
      return;
    }
    if (this.round.attempts.some((attempt) => attempt.proposal)) {
      await this.fail(route, 409, "DISPUTE_PENDING", "A line adjustment is still open.", false);
      return;
    }
    const ranked = [...this.round.attempts].filter((attempt) => attempt.scoreQ !== null).sort((a, b) => (b.scoreQ ?? 0) - (a.scoreQ ?? 0));
    const winner = ranked[0]?.playerId ?? seat.id;
    this.round.status = "SETTLED";
    this.round.settledAt = Date.now();
    this.balances = this.seats.filter((item) => item.isActive).map((item) => ({ playerId: item.id, netMinor: item.id === winner ? 10 : -5 }));
    this.transfers = [{ fromPlayerId: this.seats.find((item) => item.id !== winner)?.id ?? seat.id, toPlayerId: winner, amountMinor: 5 }];
    this.lastSettlement = {
      roundId: this.round.id,
      winnerPlayerIds: [winner],
      loserPlayerIds: this.seats.filter((item) => item.id !== winner).map((item) => item.id),
      entries: [{ playerId: winner, sourceKey: "round", reason: "pot_win", deltaMinor: 10 }],
    };
    this.version += 1;
    await this.ok(route, key, this.view(seat.id));
  }

  private async leave(route: Route, seat: Seat, key: string | undefined): Promise<void> {
    if (seat.id === this.hostId) {
      await this.fail(route, 403, "FORBIDDEN", "Only the host can start the round.", false);
      return;
    }
    seat.isActive = false;
    this.version += 1;
    const body = JSON.stringify({ left: true });
    if (key) this.idempotency.set(key, { status: 200, body });
    this.broadcast();
    await route.fulfill({ status: 200, contentType: "application/json", body });
  }

  private attempt(roundId: string, playerId: string): Attempt | undefined {
    if (!this.round || this.round.id !== roundId) return undefined;
    return this.round.attempts.find((attempt) => attempt.playerId === playerId);
  }

  private fresh(body: Record<string, unknown>): boolean {
    return body.expectedVersion === this.version;
  }

  private maybeReview(): void {
    const round = this.round;
    if (!round || round.status !== "DRINKING") return;
    const locked = round.attempts.filter((attempt) => attempt.wagerLocked);
    if (locked.length < 2 || locked.some((attempt) => !attempt.afterSubmitted)) return;
    round.status = "REVIEW";
    round.reviewStartedAt = Date.now() - 20_000;
  }

  private status(): RoomSnapshot["status"] {
    if (!this.round || this.round.status === "CANCELED") return "LOBBY";
    return this.round.status;
  }

  private view(viewerId: string): RoomSnapshot {
    const settings = this.settings;
    const round = this.round;
    if (!settings) throw new Error("room is not open");
    const now = Date.now();
    const snapshot: RoomSnapshot = {
      id: this.id,
      code: this.code,
      version: this.version,
      serverNow: now,
      expiresAt: now + 18 * 60 * 60 * 1000,
      status: this.status(),
      hostPlayerId: this.hostId,
      viewerId,
      settings,
      players: this.seats.map((seat) => ({
        id: seat.id,
        nickname: seat.nickname,
        avatarEmoji: seat.avatarEmoji,
        isActive: seat.isActive,
        joinedAt: seat.joinedAt,
      })),
      round: round
        ? {
            id: round.id,
            roundNumber: round.roundNumber,
            status: round.status,
            payoutMode: settings.payoutMode,
            scoringVariant: settings.scoringVariant,
            anteAmountMinor: settings.payoutMode === "side_bets" ? 0 : settings.defaultAnteMinor,
            drinkWindowSec: settings.drinkWindowSec,
            simultaneousReveal: settings.simultaneousReveal,
            startedAt: round.startedAt,
            drinkingStartedAt: round.drinkingStartedAt,
            drinkDeadlineAt: round.drinkDeadlineAt,
            reviewStartedAt: round.reviewStartedAt,
            settledAt: round.settledAt,
            potTotalMinor: settings.payoutMode === "winner_takes_pot" ? round.attempts.filter((attempt) => attempt.wagerLocked).length * settings.defaultAnteMinor : 0,
            attempts: round.attempts.map((attempt) => projectAttemptForViewer(attempt, viewerId, round.status, settings.simultaneousReveal)),
            sideBets: [],
          }
        : null,
      balances: this.balances,
      transfers: this.transfers,
      lastSettlement: this.lastSettlement,
    };
    return roomSnapshotSchema.parse(snapshot);
  }

  private async ok(route: Route, key: string | undefined, room: RoomSnapshot): Promise<void> {
    const body = JSON.stringify({ room });
    if (key) this.idempotency.set(key, { status: 200, body });
    this.broadcast();
    await route.fulfill({ status: 200, contentType: "application/json", body });
  }

  private async fail(route: Route, status: number, code: string, message: string, retryable: boolean): Promise<void> {
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify({ error: { code, message, retryable } }),
    });
  }

  private broadcast(): void {
    if (!this.settings) return;
    for (const socket of this.sockets) {
      if (!socket.playerId) continue;
      this.push(socket as { route: WebSocketRoute; playerId: string });
    }
  }

  private push(socket: { route: WebSocketRoute; playerId: string | null }): void {
    if (!socket.playerId || !this.settings) return;
    socket.route.send(JSON.stringify({ type: "room_snapshot", payload: this.view(socket.playerId) }));
    socket.route.send(
      JSON.stringify({
        type: "presence",
        roomId: this.id,
        onlinePlayerIds: this.seats.filter((seat) => seat.isActive).map((seat) => seat.id),
        claimCandidateId: null,
        claimAt: null,
        serverNow: Date.now(),
      }),
    );
  }
}

function attemptFor(playerId: string): Attempt {
  return {
    id: crypto.randomUUID(),
    playerId,
    beforeVerified: true,
    isGuinness00: false,
    wagerLocked: false,
    afterSubmitted: false,
    scoreQ: null,
    signedDelta: null,
    disputeStatus: "none",
    nudgeCount: 0,
    proposal: null,
    ownReview: null,
  };
}

function jpeg(bytes: Buffer | null): boolean {
  if (!bytes || bytes.length < 4 || bytes.length > MAX_IMAGE_BYTES) return false;
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.includes(0xff) && bytes.subarray(2).includes(0xd9);
}
