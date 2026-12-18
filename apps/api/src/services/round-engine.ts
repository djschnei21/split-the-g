import { randomUUID } from "node:crypto";
import {
  MAX_ACTIVE_PLAYERS,
  MAX_BETS_PER_ROUND,
  MAX_NUDGE_PROPOSALS,
  MAX_ROUNDS_PER_NIGHT,
  MAX_SEATS_PER_NIGHT,
  NUDGE_PROPOSAL_MS,
  ROOM_LEDGER_ADAPTER,
  assertCommonAmount,
  canonicalUnit,
  compareStableSeat,
  computeSplitScore,
  isRoomExpired,
  parseNickname,
  roomExpiresAt,
  RoomLedgerAdapter,
  scoreInputsFromPair,
  ScoringError,
  SettlementError,
  UnitError,
  type AfterOk,
  type GlassReference,
  type PayoutMode,
  type ScoringVariant,
  type SettlementParticipant,
  type SettlementSideBet,
} from "@split-the-g/shared";
import type Database from "better-sqlite3";
import { all, get, run } from "../db/client.js";
import { DRINK_START_BUFFER_SEC, HOST_CLAIM_DELAY_MS, MIN_SETTLE_DELAY_MS, REVIEW_WINDOW_MS, START_ROUND_BUFFER_SEC } from "../limits.js";
import type { PlayerRow, RoomRow } from "./auth-token.js";
import { playerByHash, requireMember } from "./auth-token.js";
import { actionKey, bumpVersion, CommandError, gateReceipt, immediate, saveReceipt } from "./commands.js";
import { revealRoundNow, type JobRegistry, type SnapJob } from "./expiry-job.js";
import { allocateCode } from "./room-code.js";

export type Mutation =
  | { kind: "snapshot"; status: 200 | 201; roomId: string; playerId: string; replay: boolean; closePlayerId?: string; noteHost?: boolean }
  | { kind: "left"; roomId: string; playerId: string };

export type CreateInput = {
  hostNickname: string;
  avatarEmoji: string;
  potUnitType: "points" | "currency" | "drinks" | "custom";
  potUnitLabel: string;
  defaultAnteMinor: number;
  payoutMode: PayoutMode;
  scoringVariant: ScoringVariant;
  drinkWindowSec: number;
  simultaneousReveal: boolean;
};

export type JoinInput = { nickname: string; avatarEmoji: string };

export type SettingsInput = {
  expectedVersion: number;
  defaultAnteMinor?: number;
  scoringVariant?: ScoringVariant;
  drinkWindowSec?: number;
  simultaneousReveal?: boolean;
};

type SideBetInput = {
  counterpartyPlayerId: string;
  betType: "head_to_head" | "score_threshold";
  targetPlayerId?: string;
  thresholdQ?: number;
  stakeAmountMinor: number;
};

type RoundRow = {
  id: string;
  room_id: string;
  round_number: number;
  status: string;
  payout_mode: PayoutMode;
  scoring_variant: ScoringVariant;
  ante_amount_minor: number;
  drink_window_sec: number;
  simultaneous_reveal: number;
  started_at: number;
  drinking_started_at: number | null;
  drink_deadline_at: number | null;
  review_started_at: number | null;
  settled_at: number | null;
};

type AttemptRow = {
  id: string;
  round_id: string;
  player_id: string;
  before_verified: number;
  wager_locked: number;
  wager_amount_minor: number;
  after_submitted: number;
  score_q: number | null;
  target_y: number | null;
  g_height: number | null;
  detected_y: number | null;
  nudge_min_y: number | null;
  nudge_max_y: number | null;
  approved_y: number | null;
  dispute_status: string;
  proposed_y: number | null;
  proposal_expires_at: number | null;
  proposal_host_id: string | null;
  nudge_count: number;
  target_glass_t: number | null;
  before_seam_t: number | null;
  before_bar_t: number | null;
  letter_t: number | null;
};

export class RoundEngine {
  constructor(private readonly deps: {
    sqlite: Database.Database;
    now: () => number;
    randomInt: (maxExclusive: number) => number;
    jobs: JobRegistry;
    isConnected: (playerId: string) => boolean;
    offlineSince: (roomId: string) => number | undefined;
    afterLedgerInsert?: (index: number) => void;
  }) {}

  createRoom(tokenHash: string, commandId: string, body: CreateInput): Mutation {
    const key = actionKey("rooms.create", [], body);
    const result = this.replayOrInsert(tokenHash, commandId, key, () => {
      let nickname: string;
      let nicknameKey: string;
      try {
        const parsed = parseNickname(body.hostNickname);
        nickname = parsed.nickname;
        nicknameKey = parsed.nicknameKey;
        const unit = canonicalUnit(body.potUnitType, body.potUnitLabel);
        assertCommonAmount(body.payoutMode, body.defaultAnteMinor);
        const now = this.deps.now();
        const roomId = randomUUID();
        const playerId = randomUUID();
        const code = allocateCode(this.deps.sqlite, this.deps.randomInt);
        run(
          this.deps.sqlite,
          `INSERT INTO rooms (
            id, code, host_player_id, version, status, pot_unit_type, pot_unit_label, unit_scale,
            payout_mode, default_ante_minor, scoring_variant, drink_window_sec, simultaneous_reveal,
            current_round_id, created_at, expires_at
          ) VALUES (?, ?, NULL, 1, 'LOBBY', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          roomId,
          code,
          body.potUnitType,
          unit.potUnitLabel,
          unit.unitScale,
          body.payoutMode,
          body.defaultAnteMinor,
          body.scoringVariant,
          body.drinkWindowSec,
          body.simultaneousReveal ? 1 : 0,
          now,
          roomExpiresAt(now),
        );
        run(
          this.deps.sqlite,
          `INSERT INTO players (
            id, room_id, nickname, avatar_emoji, nickname_key, session_token_hash, is_active, joined_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
          playerId,
          roomId,
          nickname,
          body.avatarEmoji,
          nicknameKey,
          tokenHash,
          now,
        );
        run(this.deps.sqlite, "UPDATE rooms SET host_player_id = ? WHERE id = ?", playerId, roomId);
        return { roomId, playerId, version: 1, status: 201 as const };
      } catch (err) {
        if (err instanceof UnitError) throw new CommandError("MALFORMED");
        throw err;
      }
    });
    return result.kind === "snapshot" && !result.replay ? { ...result, status: 201, noteHost: true } : result;
  }

  joinRoom(code: string, tokenHash: string, commandId: string, body: JoinInput): Mutation {
    const key = actionKey("rooms.join", [code], body);
    return this.replayOrInsert(tokenHash, commandId, key, () => {
      const room = this.roomByCode(code);
      const now = this.deps.now();
      const active = this.count(room.id, true);
      const seats = this.count(room.id, false);
      if (active >= MAX_ACTIVE_PLAYERS || seats >= MAX_SEATS_PER_NIGHT) throw new CommandError("CONFLICT");
      let nickname: string;
      let nicknameKey: string;
      try {
        const parsed = parseNickname(body.nickname);
        nickname = parsed.nickname;
        nicknameKey = parsed.nicknameKey;
      } catch (err) {
        if (err instanceof UnitError) throw new CommandError("MALFORMED");
        throw err;
      }
      const taken = get(this.deps.sqlite, "SELECT 1 AS hit FROM players WHERE room_id = ? AND nickname_key = ?", room.id, nicknameKey);
      if (taken) throw new CommandError("CONFLICT");
      const playerId = randomUUID();
      run(
        this.deps.sqlite,
        `INSERT INTO players (
          id, room_id, nickname, avatar_emoji, nickname_key, session_token_hash, is_active, joined_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        playerId,
        room.id,
        nickname,
        body.avatarEmoji,
        nicknameKey,
        tokenHash,
        now,
      );
      const version = bumpVersion(this.deps.sqlite, room.id, room.version);
      return { roomId: room.id, playerId, version, status: 201 as const };
    });
  }

  patchSettings(code: string, tokenHash: string, commandId: string, body: SettingsInput): Mutation {
    const key = actionKey("rooms.settings", [], body);
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, body.expectedVersion);
      if (room.status !== "LOBBY" && room.status !== "SETTLED") throw new CommandError("WRONG_PHASE");
      if (
        body.defaultAnteMinor === undefined
        && body.scoringVariant === undefined
        && body.drinkWindowSec === undefined
        && body.simultaneousReveal === undefined
      ) throw new CommandError("MALFORMED");
      if (body.defaultAnteMinor !== undefined) {
        try {
          assertCommonAmount(room.payout_mode as PayoutMode, body.defaultAnteMinor);
        } catch (err) {
          if (err instanceof UnitError) throw new CommandError("MALFORMED");
          throw err;
        }
        run(this.deps.sqlite, "UPDATE rooms SET default_ante_minor = ? WHERE id = ?", body.defaultAnteMinor, room.id);
      }
      if (body.scoringVariant !== undefined) {
        run(this.deps.sqlite, "UPDATE rooms SET scoring_variant = ? WHERE id = ?", body.scoringVariant, room.id);
      }
      if (body.drinkWindowSec !== undefined) {
        run(this.deps.sqlite, "UPDATE rooms SET drink_window_sec = ? WHERE id = ?", body.drinkWindowSec, room.id);
      }
      if (body.simultaneousReveal !== undefined) {
        run(this.deps.sqlite, "UPDATE rooms SET simultaneous_reveal = ? WHERE id = ?", body.simultaneousReveal ? 1 : 0, room.id);
      }
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  transferHost(code: string, tokenHash: string, commandId: string, expectedVersion: number, newHostPlayerId: string): Mutation {
    const key = actionKey("rooms.transfer", [], { expectedVersion, newHostPlayerId });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, expectedVersion);
      if (newHostPlayerId === player.id) throw new CommandError("CONFLICT");
      const target = this.playerInRoom(room.id, newHostPlayerId);
      if (!target || target.is_active !== 1) throw new CommandError("NOT_FOUND");
      if (!this.deps.isConnected(target.id)) throw new CommandError("CONFLICT");
      run(this.deps.sqlite, "UPDATE rooms SET host_player_id = ? WHERE id = ?", target.id, room.id);
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  claimHost(code: string, tokenHash: string, commandId: string, expectedVersion: number): Mutation {
    const key = actionKey("rooms.claim", [], { expectedVersion });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireVersion(room, expectedVersion);
      if (!room.host_player_id || player.id === room.host_player_id) throw new CommandError("FORBIDDEN");
      if (!this.deps.isConnected(player.id) || this.deps.isConnected(room.host_player_id)) throw new CommandError("FORBIDDEN");
      const since = this.deps.offlineSince(room.id);
      if (since === undefined || this.deps.now() - since < HOST_CLAIM_DELAY_MS) throw new CommandError("FORBIDDEN");
      const candidate = all<PlayerRow>(
        this.deps.sqlite,
        "SELECT * FROM players WHERE room_id = ? AND is_active = 1 AND id <> ?",
        room.id,
        room.host_player_id,
      ).filter((seat) => this.deps.isConnected(seat.id)).sort((a, b) =>
        compareStableSeat({ playerId: a.id, joinedAt: a.joined_at }, { playerId: b.id, joinedAt: b.joined_at }),
      )[0];
      if (!candidate || candidate.id !== player.id) throw new CommandError("FORBIDDEN");
      run(this.deps.sqlite, "UPDATE rooms SET host_player_id = ? WHERE id = ?", player.id, room.id);
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  kick(code: string, tokenHash: string, commandId: string, playerId: string, expectedVersion: number): Mutation {
    const key = actionKey("rooms.kick", [playerId], { expectedVersion });
    const result = this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, expectedVersion);
      this.retire(room, playerId);
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
    return result.kind === "snapshot" && !result.replay ? { ...result, closePlayerId: playerId } : result;
  }

  leave(code: string, tokenHash: string, commandId: string, expectedVersion: number): Mutation {
    const key = actionKey("rooms.leave", [], { expectedVersion });
    let roomId = "";
    let playerId = "";
    immediate(this.deps.sqlite, () => {
      const { room, player } = requireMember(this.deps.sqlite, code, tokenHash, this.deps.now());
      roomId = room.id;
      playerId = player.id;
      if (gateReceipt(this.deps.sqlite, player.id, commandId, key) === "replay") throw new CommandError("INVALID_SESSION");
      this.requireVersion(room, expectedVersion);
      this.retire(room, player.id);
      const version = bumpVersion(this.deps.sqlite, room.id, room.version);
      saveReceipt(this.deps.sqlite, player.id, commandId, key, version);
    });
    return { kind: "left", roomId, playerId };
  }

  startRound(code: string, tokenHash: string, commandId: string, expectedVersion: number): Mutation {
    const key = actionKey("rounds.start", [], { expectedVersion });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, expectedVersion);
      if (room.status !== "LOBBY" && room.status !== "SETTLED") throw new CommandError("WRONG_PHASE");
      if (this.count(room.id, true) < 2) throw new CommandError("CONFLICT");
      const next = (get<{ n: number }>(this.deps.sqlite, "SELECT COALESCE(MAX(round_number), 0) AS n FROM rounds WHERE room_id = ?", room.id)?.n ?? 0) + 1;
      if (next > MAX_ROUNDS_PER_NIGHT) throw new CommandError("CONFLICT");
      const now = this.deps.now();
      if (room.expires_at - now < (room.drink_window_sec + START_ROUND_BUFFER_SEC) * 1000) throw new CommandError("CONFLICT");
      const roundId = randomUUID();
      run(
        this.deps.sqlite,
        `INSERT INTO rounds (
          id, room_id, round_number, status, payout_mode, scoring_variant, ante_amount_minor,
          drink_window_sec, simultaneous_reveal, started_at
        ) VALUES (?, ?, ?, 'BEFORE_SNAP', ?, ?, ?, ?, ?, ?)`,
        roundId,
        room.id,
        next,
        room.payout_mode,
        room.scoring_variant,
        room.default_ante_minor,
        room.drink_window_sec,
        room.simultaneous_reveal,
        now,
      );
      const updated = run(
        this.deps.sqlite,
        "UPDATE rooms SET status = 'BEFORE_SNAP', current_round_id = ? WHERE id = ? AND status IN ('LOBBY', 'SETTLED')",
        roundId,
        room.id,
      );
      if (updated.changes !== 1) throw new CommandError("WRONG_PHASE");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  admitSnap(code: string, tokenHash: string, commandId: string, roundId: string, phase: "before" | "after"):
    | { kind: "replay"; roomId: string; playerId: string }
    | { kind: "ready"; roomId: string; playerId: string; variant: ScoringVariant; job: SnapJob } {
    const route = phase === "before" ? "rounds.before" : "rounds.after";
    const key = actionKey(route, [roundId], null, true);
    const ready = immediate(this.deps.sqlite, () => {
      const { room, player } = requireMember(this.deps.sqlite, code, tokenHash, this.deps.now());
      if (gateReceipt(this.deps.sqlite, player.id, commandId, key) === "replay") {
        return {
          replay: true as const,
          roomId: room.id,
          playerId: player.id,
          variant: room.scoring_variant as ScoringVariant,
        };
      }
      const round = this.currentRound(room, roundId);
      const now = this.deps.now();
      if (phase === "before") {
        if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
        const existing = this.attempt(round.id, player.id);
        if (existing) throw new CommandError("ALREADY_SUBMITTED");
      } else {
        if (round.status !== "DRINKING") throw new CommandError("WRONG_PHASE");
        if (round.drink_deadline_at === null || now >= round.drink_deadline_at) throw new CommandError("WRONG_PHASE");
        const existing = this.attempt(round.id, player.id);
        if (!existing || existing.wager_locked !== 1) throw new CommandError("FORBIDDEN");
        if (existing.after_submitted === 1) throw new CommandError("ALREADY_SUBMITTED");
      }
      return { replay: false as const, roomId: room.id, playerId: player.id, variant: round.scoring_variant };
    });
    if (ready.replay) return { kind: "replay", roomId: ready.roomId, playerId: ready.playerId };
    const job = this.deps.jobs.tryAdd(roundId, ready.playerId, phase);
    if (!job) throw new CommandError("IN_FLIGHT");
    return {
      kind: "ready",
      roomId: ready.roomId,
      playerId: ready.playerId,
      variant: ready.variant,
      job,
    };
  }

  completeBefore(
    code: string,
    tokenHash: string,
    commandId: string,
    job: SnapJob,
    isGuinness00: boolean,
    reference: GlassReference,
  ): Mutation {
    if (!this.deps.jobs.fresh(job)) throw new CommandError("CV_UNAVAILABLE");
    const { roundId } = job;
    const key = actionKey("rounds.before", [roundId], null, true);
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const round = this.roundForSnap(room, roundId);
      if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
      if (this.attempt(round.id, player.id)) throw new CommandError("ALREADY_SUBMITTED");
      const now = this.deps.now();
      run(
        this.deps.sqlite,
        `INSERT INTO attempts (
          id, round_id, player_id, before_verified, before_verified_at, is_guinness_00,
          wager_locked, wager_amount_minor, after_submitted, dispute_status, nudge_count,
          target_glass_t, before_seam_t, before_bar_t, letter_t
        ) VALUES (?, ?, ?, 1, ?, ?, 0, 0, 0, 'none', 0, ?, ?, ?, ?)`,
        randomUUID(),
        round.id,
        player.id,
        now,
        isGuinness00 ? 1 : 0,
        reference.targetT,
        reference.seamT,
        reference.barT,
        reference.letterT,
      );
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  completeAfter(code: string, tokenHash: string, commandId: string, job: SnapJob, geometry: AfterOk["geometry"]): Mutation {
    if (!this.deps.jobs.fresh(job)) throw new CommandError("CV_UNAVAILABLE");
    const { roundId } = job;
    const key = actionKey("rounds.after", [roundId], null, true);
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const round = this.roundForSnap(room, roundId);
      if (round.status !== "DRINKING") throw new CommandError("WRONG_PHASE");
      const existing = this.attempt(round.id, player.id);
      if (!existing || existing.wager_locked !== 1) throw new CommandError("FORBIDDEN");
      if (existing.after_submitted === 1) throw new CommandError("ALREADY_SUBMITTED");
      let score;
      try {
        const inputs = scoreInputsFromPair({
          targetT: existing.target_glass_t,
          seamT: existing.before_seam_t,
          barT: existing.before_bar_t,
          letterT: existing.letter_t,
        }, geometry, round.scoring_variant);
        score = { ...inputs, scoreQ: computeSplitScore(inputs).scoreQ };
      } catch (err) {
        if (err instanceof ScoringError) throw new CommandError(err.reasonCode);
        throw err;
      }
      const now = this.deps.now();
      const updated = run(
        this.deps.sqlite,
        `UPDATE attempts SET
          after_submitted = 1, after_submitted_at = ?, score_q = ?, target_y = ?, g_height = ?,
          detected_y = ?, nudge_min_y = ?, nudge_max_y = ?, approved_y = NULL, proposed_y = NULL
         WHERE id = ? AND after_submitted = 0 AND wager_locked = 1`,
        now,
        score.scoreQ,
        score.targetY,
        score.gHeight,
        score.detectedY,
        score.nudgeMinY,
        score.nudgeMaxY,
        existing.id,
      );
      if (updated.changes !== 1) throw new CommandError("ALREADY_SUBMITTED");
      const open = get<{ n: number }>(
        this.deps.sqlite,
        "SELECT COUNT(*) AS n FROM attempts WHERE round_id = ? AND wager_locked = 1 AND after_submitted = 0",
        round.id,
      )?.n ?? 0;
      const due = round.drink_deadline_at !== null && now >= round.drink_deadline_at && this.deps.jobs.count(round.id) <= 1;
      if (open === 0 || due) revealRoundNow(this.deps.sqlite, room.id, round.id, now);
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  closeSnaps(roundId: string): string | undefined {
    const round = get<RoundRow>(this.deps.sqlite, "SELECT * FROM rounds WHERE id = ?", roundId);
    if (!round || round.status !== "DRINKING" || round.drink_deadline_at === null) return undefined;
    if (this.deps.now() < round.drink_deadline_at || this.deps.jobs.count(roundId) > 0) return undefined;
    let roomId: string | undefined;
    immediate(this.deps.sqlite, () => {
      const room = get<RoomRow>(this.deps.sqlite, "SELECT * FROM rooms WHERE id = ?", round.room_id);
      if (!room || !revealRoundNow(this.deps.sqlite, room.id, round.id, this.deps.now())) return;
      bumpVersion(this.deps.sqlite, room.id, room.version);
      roomId = room.id;
    });
    return roomId;
  }

  setTarget(code: string, tokenHash: string, commandId: string, roundId: string, glassT: number): Mutation {
    const key = actionKey("rounds.target", [roundId], { glassT });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const round = this.currentRound(room, roundId);
      if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
      const existing = this.attempt(round.id, player.id);
      if (!existing || existing.before_verified !== 1) throw new CommandError("FORBIDDEN");
      if (existing.wager_locked === 1) throw new CommandError("CONFLICT");
      if (!(glassT >= 0 && glassT <= 1)) throw new CommandError("MALFORMED");
      const updated = run(
        this.deps.sqlite,
        "UPDATE attempts SET target_glass_t = ? WHERE id = ? AND wager_locked = 0 AND before_verified = 1",
        glassT,
        existing.id,
      );
      if (updated.changes !== 1) throw new CommandError("CONFLICT");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  lockWager(code: string, tokenHash: string, commandId: string, roundId: string): Mutation {
    const key = actionKey("rounds.lock", [roundId], {});
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const round = this.currentRound(room, roundId);
      if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
      const existing = this.attempt(round.id, player.id);
      if (!existing || existing.before_verified !== 1) throw new CommandError("FORBIDDEN");
      if (existing.wager_locked === 1) throw new CommandError("CONFLICT");
      const amount = round.payout_mode === "side_bets" ? 0 : round.ante_amount_minor;
      const updated = run(
        this.deps.sqlite,
        `UPDATE attempts SET wager_locked = 1, wager_amount_minor = ?, wager_locked_at = ?
         WHERE id = ? AND wager_locked = 0 AND before_verified = 1`,
        amount,
        this.deps.now(),
        existing.id,
      );
      if (updated.changes !== 1) throw new CommandError("CONFLICT");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  proposeBet(code: string, tokenHash: string, commandId: string, roundId: string, body: SideBetInput): Mutation {
    const key = actionKey("bets.propose", [roundId], body);
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const round = this.currentRound(room, roundId);
      if (round.status !== "BEFORE_SNAP" || round.payout_mode !== "side_bets") throw new CommandError("WRONG_PHASE");
      this.lockedActive(round.id, player.id);
      if (body.counterpartyPlayerId === player.id) throw new CommandError("CONFLICT");
      this.lockedActive(round.id, body.counterpartyPlayerId);
      if (body.betType === "score_threshold") {
        if (!body.targetPlayerId || body.thresholdQ === undefined) throw new CommandError("MALFORMED");
        this.lockedActive(round.id, body.targetPlayerId);
      }
      const count = get<{ n: number }>(this.deps.sqlite, "SELECT COUNT(*) AS n FROM side_bets WHERE round_id = ?", round.id)?.n ?? 0;
      if (count >= MAX_BETS_PER_ROUND) throw new CommandError("CONFLICT");
      run(
        this.deps.sqlite,
        `INSERT INTO side_bets (
          id, round_id, proposer_player_id, counterparty_player_id, bet_type, target_player_id,
          threshold_q, stake_amount_minor, status, winner_player_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', NULL, ?)`,
        randomUUID(),
        round.id,
        player.id,
        body.counterpartyPlayerId,
        body.betType,
        body.betType === "score_threshold" ? body.targetPlayerId ?? null : null,
        body.betType === "score_threshold" ? body.thresholdQ ?? null : null,
        body.stakeAmountMinor,
        this.deps.now(),
      );
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  respondBet(code: string, tokenHash: string, commandId: string, roundId: string, betId: string, action: "accept" | "decline" | "cancel"): Mutation {
    const key = actionKey("bets.respond", [betId], { action });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const round = this.currentRound(room, roundId);
      if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
      const bet = get<{
        id: string;
        proposer_player_id: string;
        counterparty_player_id: string;
        target_player_id: string | null;
        status: string;
      }>(this.deps.sqlite, "SELECT * FROM side_bets WHERE id = ? AND round_id = ?", betId, round.id);
      if (!bet || bet.status !== "proposed") throw new CommandError("CONFLICT");
      if (action === "cancel" && bet.proposer_player_id !== player.id) throw new CommandError("FORBIDDEN");
      if (action !== "cancel" && bet.counterparty_player_id !== player.id) throw new CommandError("FORBIDDEN");
      if (action === "accept") {
        this.lockedActive(round.id, bet.proposer_player_id);
        this.lockedActive(round.id, bet.counterparty_player_id);
        if (bet.target_player_id) this.lockedActive(round.id, bet.target_player_id);
      }
      const updated = run(
        this.deps.sqlite,
        "UPDATE side_bets SET status = ? WHERE id = ? AND status = 'proposed'",
        action === "accept" ? "accepted" : action === "decline" ? "declined" : "canceled",
        bet.id,
      );
      if (updated.changes !== 1) throw new CommandError("CONFLICT");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  startDrink(code: string, tokenHash: string, commandId: string, roundId: string, expectedVersion: number): Mutation {
    const key = actionKey("rounds.drink", [roundId], { expectedVersion });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, expectedVersion);
      const round = this.currentRound(room, roundId);
      if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
      const locked = get<{ n: number }>(this.deps.sqlite, "SELECT COUNT(*) AS n FROM attempts WHERE round_id = ? AND wager_locked = 1", round.id)?.n ?? 0;
      if (locked < 2) throw new CommandError("CONFLICT");
      const now = this.deps.now();
      if (room.expires_at - now < (round.drink_window_sec + DRINK_START_BUFFER_SEC) * 1000) throw new CommandError("CONFLICT");
      if (round.payout_mode === "side_bets") {
        const accepted = get<{ n: number }>(this.deps.sqlite, "SELECT COUNT(*) AS n FROM side_bets WHERE round_id = ? AND status = 'accepted'", round.id)?.n ?? 0;
        if (accepted < 1) throw new CommandError("CONFLICT");
      }
      run(this.deps.sqlite, "UPDATE side_bets SET status = 'canceled' WHERE round_id = ? AND status = 'proposed'", round.id);
      const deadline = now + round.drink_window_sec * 1000;
      const updated = run(
        this.deps.sqlite,
        "UPDATE rounds SET status = 'DRINKING', drinking_started_at = ?, drink_deadline_at = ? WHERE id = ? AND status = 'BEFORE_SNAP'",
        now,
        deadline,
        round.id,
      );
      if (updated.changes !== 1) throw new CommandError("WRONG_PHASE");
      const roomUpdate = run(this.deps.sqlite, "UPDATE rooms SET status = 'DRINKING' WHERE id = ? AND status = 'BEFORE_SNAP'", room.id);
      if (roomUpdate.changes !== 1) throw new CommandError("WRONG_PHASE");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  nudge(code: string, tokenHash: string, commandId: string, roundId: string, attemptId: string, proposalIndex: 1 | 2, nudgedLineYNorm: number): Mutation {
    const key = actionKey("disputes.nudge", [roundId, attemptId], { proposalIndex, nudgedLineYNorm });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const located = this.locateAttempt(room, roundId, attemptId);
      if (located.round.status !== "REVIEW" || located.round.review_started_at === null) throw new CommandError("WRONG_PHASE");
      if (this.deps.now() >= located.round.review_started_at + REVIEW_WINDOW_MS) throw new CommandError("WRONG_PHASE");
      const row = located.attempt;
      if (row.player_id !== player.id || row.after_submitted !== 1) throw new CommandError("FORBIDDEN");
      if (row.dispute_status === "pending") throw new CommandError("DISPUTE_PENDING");
      if (row.nudge_count >= MAX_NUDGE_PROPOSALS || proposalIndex !== row.nudge_count + 1) throw new CommandError("STALE_PROPOSAL");
      if (row.detected_y === null || row.nudge_min_y === null || row.nudge_max_y === null) throw new CommandError("UNAVAILABLE");
      const current = row.approved_y ?? row.detected_y;
      if (!Number.isFinite(nudgedLineYNorm) || nudgedLineYNorm < row.nudge_min_y || nudgedLineYNorm > row.nudge_max_y) {
        throw new CommandError("MALFORMED");
      }
      if (nudgedLineYNorm === current) throw new CommandError("CONFLICT");
      const hostId = room.host_player_id;
      const hostAttempt = hostId ? this.attempt(located.round.id, hostId) : undefined;
      const proposalHost = hostId && hostId !== row.player_id && hostAttempt?.wager_locked === 1 ? hostId : null;
      const updated = run(
        this.deps.sqlite,
        `UPDATE attempts SET dispute_status = 'pending', proposed_y = ?, proposal_expires_at = ?, proposal_host_id = ?, nudge_count = ?
         WHERE id = ? AND dispute_status <> 'pending' AND nudge_count = ?`,
        nudgedLineYNorm,
        this.deps.now() + NUDGE_PROPOSAL_MS,
        proposalHost,
        proposalIndex,
        row.id,
        row.nudge_count,
      );
      if (updated.changes !== 1) throw new CommandError("DISPUTE_PENDING");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  vote(code: string, tokenHash: string, commandId: string, roundId: string, attemptId: string, proposalIndex: 1 | 2, vote: "approve" | "reject"): Mutation {
    const key = actionKey("disputes.vote", [roundId, attemptId], { proposalIndex, vote });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      const located = this.locateAttempt(room, roundId, attemptId);
      if (located.round.status !== "REVIEW") throw new CommandError("WRONG_PHASE");
      const row = located.attempt;
      if (row.dispute_status !== "pending" || row.proposal_expires_at === null || row.proposed_y === null) {
        throw new CommandError("STALE_PROPOSAL");
      }
      if (proposalIndex !== row.nudge_count) throw new CommandError("STALE_PROPOSAL");
      if (this.deps.now() >= row.proposal_expires_at) {
        this.rejectProposal(row.id);
        return bumpVersion(this.deps.sqlite, room.id, room.version);
      }
      if (player.id === row.player_id) throw new CommandError("FORBIDDEN");
      const voter = this.attempt(located.round.id, player.id);
      if (!voter || voter.wager_locked !== 1) throw new CommandError("FORBIDDEN");
      run(
        this.deps.sqlite,
        `INSERT INTO dispute_votes (id, attempt_id, voter_player_id, proposal_index, vote, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        row.id,
        player.id,
        proposalIndex,
        vote,
        this.deps.now(),
      );
      this.resolveVotes(located.round.id, row);
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  settle(code: string, tokenHash: string, commandId: string, roundId: string, expectedVersion: number): Mutation {
    const key = actionKey("rounds.settle", [roundId], { expectedVersion });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, expectedVersion);
      const round = this.currentRound(room, roundId);
      if (round.status !== "REVIEW" || round.review_started_at === null) throw new CommandError("WRONG_PHASE");
      if (this.deps.now() < round.review_started_at + MIN_SETTLE_DELAY_MS) throw new CommandError("WRONG_PHASE");
      const pending = get<{ n: number }>(
        this.deps.sqlite,
        "SELECT COUNT(*) AS n FROM attempts WHERE round_id = ? AND dispute_status = 'pending'",
        round.id,
      )?.n ?? 0;
      if (pending > 0) throw new CommandError("DISPUTE_PENDING");
      const attemptRows = all<AttemptRow & { joined_at: number }>(
        this.deps.sqlite,
        `SELECT a.*, p.joined_at AS joined_at FROM attempts a JOIN players p ON p.id = a.player_id WHERE a.round_id = ?`,
        round.id,
      );
      const participants: SettlementParticipant[] = attemptRows.filter((row) => row.wager_locked === 1).map((row) => ({
        playerId: row.player_id,
        joinedAt: row.joined_at,
        wagerLocked: true,
        wagerAmountMinor: row.wager_amount_minor,
        afterSubmitted: row.after_submitted === 1,
        scoreQ: row.score_q,
      }));
      const sideBets: SettlementSideBet[] = all<{
        id: string;
        proposer_player_id: string;
        counterparty_player_id: string;
        bet_type: SettlementSideBet["betType"];
        target_player_id: string | null;
        threshold_q: number | null;
        stake_amount_minor: number;
        status: SettlementSideBet["status"];
      }>(this.deps.sqlite, "SELECT * FROM side_bets WHERE round_id = ?", round.id).map((bet) => ({
        id: bet.id,
        proposerPlayerId: bet.proposer_player_id,
        counterpartyPlayerId: bet.counterparty_player_id,
        betType: bet.bet_type,
        targetPlayerId: bet.target_player_id,
        thresholdQ: bet.threshold_q,
        stakeAmountMinor: bet.stake_amount_minor,
        status: bet.status,
      }));
      let outcome;
      try {
        outcome = new RoomLedgerAdapter().settleRound({
          roomId: room.id,
          roundId: round.id,
          payoutMode: round.payout_mode,
          anteAmountMinor: round.ante_amount_minor,
          participants,
          sideBets,
        });
      } catch (err) {
        if (err instanceof SettlementError) throw new CommandError("CONFLICT");
        throw err;
      }
      const now = this.deps.now();
      outcome.entries.forEach((entry, index) => {
        run(
          this.deps.sqlite,
          `INSERT INTO ledger_entries (
            id, room_id, round_id, player_id, delta_minor, source_key, reason, adapter_type, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(),
          room.id,
          round.id,
          entry.playerId,
          entry.deltaMinor,
          entry.sourceKey,
          entry.reason,
          ROOM_LEDGER_ADAPTER,
          now,
        );
        this.deps.afterLedgerInsert?.(index + 1);
      });
      for (const bet of outcome.sideBetOutcomes) {
        run(
          this.deps.sqlite,
          "UPDATE side_bets SET status = ?, winner_player_id = ? WHERE id = ? AND round_id = ?",
          bet.status,
          bet.winnerPlayerId,
          bet.betId,
          round.id,
        );
      }
      run(
        this.deps.sqlite,
        `UPDATE attempts SET
          target_glass_t = NULL, before_seam_t = NULL, before_bar_t = NULL, letter_t = NULL,
          target_y = NULL, g_height = NULL, detected_y = NULL, nudge_min_y = NULL, nudge_max_y = NULL,
          approved_y = NULL, proposed_y = NULL, proposal_expires_at = NULL, proposal_host_id = NULL,
          dispute_status = 'none'
         WHERE round_id = ?`,
        round.id,
      );
      run(this.deps.sqlite, "DELETE FROM dispute_votes WHERE attempt_id IN (SELECT id FROM attempts WHERE round_id = ?)", round.id);
      const roundUpdate = run(
        this.deps.sqlite,
        "UPDATE rounds SET status = 'SETTLED', settled_at = ? WHERE id = ? AND status = 'REVIEW'",
        now,
        round.id,
      );
      if (roundUpdate.changes !== 1) throw new CommandError("WRONG_PHASE");
      const roomUpdate = run(this.deps.sqlite, "UPDATE rooms SET status = 'SETTLED' WHERE id = ? AND status = 'REVIEW'", room.id);
      if (roomUpdate.changes !== 1) throw new CommandError("WRONG_PHASE");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  cancelRound(code: string, tokenHash: string, commandId: string, roundId: string, expectedVersion: number): Mutation {
    const key = actionKey("rounds.cancel", [roundId], { expectedVersion });
    return this.mutate(code, tokenHash, commandId, key, ({ room, player }) => {
      this.requireHost(room, player.id);
      this.requireVersion(room, expectedVersion);
      const round = this.currentRound(room, roundId);
      if (round.status !== "BEFORE_SNAP") throw new CommandError("WRONG_PHASE");
      run(this.deps.sqlite,
        "UPDATE attempts SET target_glass_t = NULL, before_seam_t = NULL, before_bar_t = NULL, letter_t = NULL WHERE round_id = ?",
        round.id,
      );
      run(
        this.deps.sqlite,
        "UPDATE side_bets SET status = 'canceled' WHERE round_id = ? AND status IN ('proposed', 'accepted')",
        round.id,
      );
      const roundUpdate = run(
        this.deps.sqlite,
        "UPDATE rounds SET status = 'CANCELED' WHERE id = ? AND status = 'BEFORE_SNAP'",
        round.id,
      );
      if (roundUpdate.changes !== 1) throw new CommandError("WRONG_PHASE");
      const roomUpdate = run(
        this.deps.sqlite,
        "UPDATE rooms SET status = 'LOBBY', current_round_id = NULL WHERE id = ? AND status = 'BEFORE_SNAP'",
        room.id,
      );
      if (roomUpdate.changes !== 1) throw new CommandError("WRONG_PHASE");
      return bumpVersion(this.deps.sqlite, room.id, room.version);
    });
  }

  private mutate(
    code: string,
    tokenHash: string,
    commandId: string,
    key: string,
    work: (ctx: { room: RoomRow; player: PlayerRow }) => number,
  ): Mutation {
    let replay = false;
    let roomId = "";
    let playerId = "";
    immediate(this.deps.sqlite, () => {
      const found = requireMember(this.deps.sqlite, code, tokenHash, this.deps.now());
      roomId = found.room.id;
      playerId = found.player.id;
      if (gateReceipt(this.deps.sqlite, found.player.id, commandId, key) === "replay") {
        replay = true;
        return;
      }
      const version = work(found);
      saveReceipt(this.deps.sqlite, found.player.id, commandId, key, version);
    });
    return { kind: "snapshot", status: 200, roomId, playerId, replay };
  }

  private replayOrInsert(
    tokenHash: string,
    commandId: string,
    key: string,
    insert: () => { roomId: string; playerId: string; version: number; status: 200 | 201 },
  ): Mutation {
    let replay = false;
    let roomId = "";
    let playerId = "";
    let status: 200 | 201 = 201;
    immediate(this.deps.sqlite, () => {
      const existing = playerByHash(this.deps.sqlite, tokenHash);
      if (existing) {
        if (existing.is_active !== 1) throw new CommandError("INVALID_SESSION");
        const room = get<RoomRow>(this.deps.sqlite, "SELECT * FROM rooms WHERE id = ?", existing.room_id);
        if (!room) throw new CommandError("NOT_FOUND");
        if (isRoomExpired(room.expires_at, this.deps.now())) throw new CommandError("ROOM_EXPIRED");
        if (gateReceipt(this.deps.sqlite, existing.id, commandId, key) === "replay") {
          replay = true;
          roomId = room.id;
          playerId = existing.id;
          status = 200;
          return;
        }
        throw new CommandError("CONFLICT");
      }
      const created = insert();
      roomId = created.roomId;
      playerId = created.playerId;
      status = created.status;
      saveReceipt(this.deps.sqlite, created.playerId, commandId, key, created.version);
    });
    return { kind: "snapshot", status, roomId, playerId, replay };
  }

  private roomByCode(code: string): RoomRow {
    const room = get<RoomRow>(this.deps.sqlite, "SELECT * FROM rooms WHERE code = ?", code);
    if (!room) throw new CommandError("NOT_FOUND");
    if (isRoomExpired(room.expires_at, this.deps.now())) throw new CommandError("ROOM_EXPIRED");
    return room;
  }

  private requireHost(room: RoomRow, playerId: string): void {
    if (room.host_player_id !== playerId) throw new CommandError("FORBIDDEN");
  }

  private requireVersion(room: RoomRow, expected: number): void {
    if (room.version !== expected) throw new CommandError("STALE_ROOM");
  }

  private count(roomId: string, activeOnly: boolean): number {
    const sql = activeOnly
      ? "SELECT COUNT(*) AS n FROM players WHERE room_id = ? AND is_active = 1"
      : "SELECT COUNT(*) AS n FROM players WHERE room_id = ?";
    return get<{ n: number }>(this.deps.sqlite, sql, roomId)?.n ?? 0;
  }

  private playerInRoom(roomId: string, playerId: string): PlayerRow | undefined {
    return get<PlayerRow>(this.deps.sqlite, "SELECT * FROM players WHERE id = ? AND room_id = ?", playerId, roomId);
  }

  private retire(room: RoomRow, playerId: string): void {
    if (room.status !== "LOBBY" && room.status !== "SETTLED") throw new CommandError("WRONG_PHASE");
    if (playerId === room.host_player_id) throw new CommandError("FORBIDDEN");
    const target = this.playerInRoom(room.id, playerId);
    if (!target || target.is_active !== 1) throw new CommandError("NOT_FOUND");
    const updated = run(this.deps.sqlite, "UPDATE players SET is_active = 0 WHERE id = ? AND is_active = 1", playerId);
    if (updated.changes !== 1) throw new CommandError("NOT_FOUND");
  }

  private currentRound(room: RoomRow, roundId: string): RoundRow {
    if (room.current_round_id !== roundId) throw new CommandError("NOT_FOUND");
    const round = get<RoundRow>(this.deps.sqlite, "SELECT * FROM rounds WHERE id = ? AND room_id = ?", roundId, room.id);
    if (!round) throw new CommandError("NOT_FOUND");
    return round;
  }

  private roundForSnap(room: RoomRow, roundId: string): RoundRow {
    const round = get<RoundRow>(this.deps.sqlite, "SELECT * FROM rounds WHERE id = ? AND room_id = ?", roundId, room.id);
    if (!round) throw new CommandError("NOT_FOUND");
    if (room.current_round_id !== roundId) throw new CommandError("WRONG_PHASE");
    return round;
  }

  private attempt(roundId: string, playerId: string): AttemptRow | undefined {
    return get<AttemptRow>(this.deps.sqlite, "SELECT * FROM attempts WHERE round_id = ? AND player_id = ?", roundId, playerId);
  }

  private locateAttempt(room: RoomRow, roundId: string, attemptId: string): { round: RoundRow; attempt: AttemptRow } {
    const round = this.currentRound(room, roundId);
    const attempt = get<AttemptRow>(this.deps.sqlite, "SELECT * FROM attempts WHERE id = ? AND round_id = ?", attemptId, roundId);
    if (!attempt) throw new CommandError("NOT_FOUND");
    return { round, attempt };
  }

  private lockedActive(roundId: string, playerId: string): void {
    const player = get<PlayerRow>(this.deps.sqlite, "SELECT * FROM players WHERE id = ?", playerId);
    const attempt = player ? this.attempt(roundId, player.id) : undefined;
    if (!player || player.is_active !== 1 || !attempt || attempt.wager_locked !== 1) throw new CommandError("CONFLICT");
  }

  private rejectProposal(attemptId: string): void {
    run(
      this.deps.sqlite,
      `UPDATE attempts SET dispute_status = 'rejected', proposed_y = NULL, proposal_expires_at = NULL, proposal_host_id = NULL
       WHERE id = ? AND dispute_status = 'pending'`,
      attemptId,
    );
  }

  private resolveVotes(roundId: string, row: AttemptRow): void {
    const locked = get<{ n: number }>(this.deps.sqlite, "SELECT COUNT(*) AS n FROM attempts WHERE round_id = ? AND wager_locked = 1", roundId)?.n ?? 0;
    const eligible = Math.max(0, locked - 1);
    const votesNeeded = Math.floor(eligible / 2) + 1;
    const votes = all<{ vote: "approve" | "reject"; voter_player_id: string }>(
      this.deps.sqlite,
      "SELECT vote, voter_player_id FROM dispute_votes WHERE attempt_id = ? AND proposal_index = ?",
      row.id,
      row.nudge_count,
    );
    const approvals = votes.filter((item) => item.vote === "approve").length;
    const hostApproved = row.proposal_host_id !== null && votes.some((item) => item.voter_player_id === row.proposal_host_id && item.vote === "approve");
    if (hostApproved || approvals >= votesNeeded) {
      this.approveProposal(row);
      return;
    }
    const remaining = eligible - votes.length;
    const hostUnused = row.proposal_host_id !== null && !votes.some((item) => item.voter_player_id === row.proposal_host_id);
    if (approvals + remaining < votesNeeded && !hostUnused) this.rejectProposal(row.id);
  }

  private approveProposal(row: AttemptRow): void {
    if (row.proposed_y === null || row.target_y === null || row.g_height === null || row.detected_y === null || row.nudge_min_y === null || row.nudge_max_y === null) {
      throw new CommandError("UNAVAILABLE");
    }
    const score = computeSplitScore({
      targetY: row.target_y,
      gHeight: row.g_height,
      detectedY: row.detected_y,
      nudgeMinY: row.nudge_min_y,
      nudgeMaxY: row.nudge_max_y,
      approvedY: row.approved_y,
      proposedY: row.proposed_y,
    }, row.proposed_y);
    run(
      this.deps.sqlite,
      `UPDATE attempts SET
        approved_y = ?, score_q = ?, dispute_status = 'table_adjusted',
        proposed_y = NULL, proposal_expires_at = NULL, proposal_host_id = NULL
       WHERE id = ? AND dispute_status = 'pending'`,
      row.proposed_y,
      score.scoreQ,
      row.id,
    );
  }
}
