import {
  compareStableSeat,
  computeSplitScore,
  computeTransfers,
  projectAttemptForViewer,
  RoomLedgerAdapter,
  roomSnapshotSchema,
  SettlementError,
  toRoomPreview,
  type Attempt,
  type LedgerReason,
  type PayoutMode,
  type RoomPreview,
  type RoomSnapshot,
  type RoomStatus,
  type RoundStatus,
  type ScoreInputs,
  type ScoringVariant,
  type SettlementParticipant,
  type SettlementSideBet,
} from "@split-the-g/shared";
import type Database from "better-sqlite3";
import { all, get } from "../db/client.js";
import type { PlayerRow, RoomRow } from "./auth-token.js";
import { CommandError } from "./commands.js";

type AttemptRow = {
  id: string;
  round_id: string;
  player_id: string;
  before_verified: number;
  is_guinness_00: number;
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
  dispute_status: Attempt["disputeStatus"];
  proposed_y: number | null;
  proposal_expires_at: number | null;
  proposal_host_id: string | null;
  nudge_count: number;
  player_joined_at: number;
};

type RoundRow = {
  id: string;
  round_number: number;
  status: RoundStatus;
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

type BetRow = {
  id: string;
  proposer_player_id: string;
  counterparty_player_id: string;
  bet_type: "head_to_head" | "score_threshold";
  target_player_id: string | null;
  threshold_q: number | null;
  stake_amount_minor: number;
  status: SettlementSideBet["status"];
  winner_player_id: string | null;
  created_at: number;
};

function inputsOf(row: AttemptRow): ScoreInputs | undefined {
  if (
    row.target_y === null || row.g_height === null || row.detected_y === null
    || row.nudge_min_y === null || row.nudge_max_y === null
  ) return undefined;
  return {
    targetY: row.target_y,
    gHeight: row.g_height,
    detectedY: row.detected_y,
    nudgeMinY: row.nudge_min_y,
    nudgeMaxY: row.nudge_max_y,
    approvedY: row.approved_y,
    proposedY: row.dispute_status === "pending" ? row.proposed_y : null,
  };
}

function projectRow(
  sqlite: Database.Database,
  row: AttemptRow,
  round: RoundRow,
  viewerId: string,
  lockedIds: Set<string>,
  now: number,
): Attempt {
  const inputs = inputsOf(row);
  let signedDelta: number | null = null;
  if (inputs && row.score_q !== null && round.status !== "SETTLED") {
    signedDelta = computeSplitScore(inputs).signedDelta;
  }
  let proposal: Attempt["proposal"] = null;
  if (
    round.status === "REVIEW"
    && row.dispute_status === "pending"
    && inputs
    && row.proposed_y !== null
    && row.proposal_expires_at !== null
    && (row.nudge_count === 1 || row.nudge_count === 2)
  ) {
    const votes = all<{ vote: "approve" | "reject"; voter_player_id: string }>(
      sqlite,
      "SELECT vote, voter_player_id FROM dispute_votes WHERE attempt_id = ? AND proposal_index = ?",
      row.id,
      row.nudge_count,
    );
    const eligible = Math.max(0, lockedIds.size - 1);
    const mine = votes.find((vote) => vote.voter_player_id === viewerId);
    proposal = {
      index: row.nudge_count,
      expiresAt: row.proposal_expires_at,
      proposedQ: computeSplitScore(inputs, row.proposed_y).scoreQ,
      approvals: votes.filter((vote) => vote.vote === "approve").length,
      rejections: votes.filter((vote) => vote.vote === "reject").length,
      votesNeeded: Math.floor(eligible / 2) + 1,
      hostOverrideId: row.proposal_host_id,
      myVote: mine?.vote ?? null,
      canVote: lockedIds.has(viewerId) && viewerId !== row.player_id && !mine && now < row.proposal_expires_at,
    };
  }
  const full: Attempt = {
    id: row.id,
    playerId: row.player_id,
    beforeVerified: true,
    isGuinness00: row.is_guinness_00 === 1,
    wagerLocked: row.wager_locked === 1,
    afterSubmitted: row.after_submitted === 1,
    scoreQ: row.score_q,
    signedDelta,
    disputeStatus: row.dispute_status,
    nudgeCount: row.nudge_count,
    proposal,
    ownReview: inputs && viewerId === row.player_id ? inputs : null,
  };
  return projectAttemptForViewer(full, viewerId, round.status, round.simultaneous_reveal === 1);
}

export function buildSnapshot(
  sqlite: Database.Database,
  roomId: string,
  viewerId: string,
  now: number,
): RoomSnapshot {
  const room = get<RoomRow>(sqlite, "SELECT * FROM rooms WHERE id = ?", roomId);
  if (!room || !room.host_player_id) throw new CommandError("NOT_FOUND");
  const players = all<PlayerRow>(sqlite, "SELECT * FROM players WHERE room_id = ?", roomId).sort((a, b) =>
    compareStableSeat({ playerId: a.id, joinedAt: a.joined_at }, { playerId: b.id, joinedAt: b.joined_at }),
  );
  if (!players.some((player) => player.id === viewerId)) throw new CommandError("NOT_FOUND");
  const round = room.current_round_id
    ? get<RoundRow>(sqlite, "SELECT * FROM rounds WHERE id = ? AND room_id = ?", room.current_round_id, roomId)
    : undefined;
  const attempts = round
    ? all<AttemptRow>(sqlite, `SELECT a.*, p.joined_at AS player_joined_at
        FROM attempts a JOIN players p ON p.id = a.player_id
        WHERE a.round_id = ?`, round.id).sort((a, b) => compareStableSeat(
      { playerId: a.player_id, joinedAt: a.player_joined_at },
      { playerId: b.player_id, joinedAt: b.player_joined_at },
    ))
    : [];
  const bets = round
    ? all<BetRow>(sqlite, "SELECT * FROM side_bets WHERE round_id = ? ORDER BY created_at, id", round.id)
    : [];
  const lockedIds = new Set(attempts.filter((row) => row.wager_locked === 1).map((row) => row.player_id));
  const potTotalMinor = round && round.payout_mode === "winner_takes_pot"
    ? attempts.filter((row) => row.wager_locked === 1).reduce((sum, row) => sum + row.wager_amount_minor, 0)
    : 0;
  const balancesRaw = all<{ player_id: string; net: number }>(
    sqlite,
    "SELECT player_id, SUM(delta_minor) AS net FROM ledger_entries WHERE room_id = ? GROUP BY player_id",
    roomId,
  );
  const balances = players.flatMap((player) => {
    const row = balancesRaw.find((item) => item.player_id === player.id);
    return row ? [{ playerId: player.id, netMinor: row.net, joinedAt: player.joined_at }] : [];
  });
  let transfers: RoomSnapshot["transfers"] = [];
  if (balances.length > 0) {
    try {
      transfers = computeTransfers(balances).map(({ fromPlayerId, toPlayerId, amountMinor }) => ({
        fromPlayerId,
        toPlayerId,
        amountMinor,
      }));
    } catch (err) {
      if (err instanceof SettlementError) throw new CommandError("UNAVAILABLE");
      throw err;
    }
  }
  const snapshot = {
    id: room.id,
    code: room.code,
    version: room.version,
    serverNow: now,
    expiresAt: room.expires_at,
    status: room.status as RoomStatus,
    hostPlayerId: room.host_player_id,
    viewerId,
    settings: {
      potUnitType: room.pot_unit_type as RoomSnapshot["settings"]["potUnitType"],
      potUnitLabel: room.pot_unit_label,
      unitScale: room.unit_scale === 100 ? 100 : 1,
      payoutMode: room.payout_mode as PayoutMode,
      defaultAnteMinor: room.default_ante_minor,
      scoringVariant: room.scoring_variant as ScoringVariant,
      drinkWindowSec: room.drink_window_sec,
      simultaneousReveal: room.simultaneous_reveal === 1,
    },
    players: players.map((player) => ({
      id: player.id,
      nickname: player.nickname,
      avatarEmoji: player.avatar_emoji,
      isActive: player.is_active === 1,
      joinedAt: player.joined_at,
    })),
    round: round ? {
      id: round.id,
      roundNumber: round.round_number,
      status: round.status,
      payoutMode: round.payout_mode,
      scoringVariant: round.scoring_variant,
      anteAmountMinor: round.ante_amount_minor,
      drinkWindowSec: round.drink_window_sec,
      simultaneousReveal: round.simultaneous_reveal === 1,
      startedAt: round.started_at,
      drinkingStartedAt: round.drinking_started_at,
      drinkDeadlineAt: round.drink_deadline_at,
      reviewStartedAt: round.review_started_at,
      settledAt: round.settled_at,
      potTotalMinor,
      attempts: attempts.map((row) => projectRow(sqlite, row, round, viewerId, lockedIds, now)),
      sideBets: bets.map((bet) => ({
        id: bet.id,
        proposerPlayerId: bet.proposer_player_id,
        counterpartyPlayerId: bet.counterparty_player_id,
        betType: bet.bet_type,
        targetPlayerId: bet.target_player_id,
        thresholdQ: bet.threshold_q,
        stakeAmountMinor: bet.stake_amount_minor,
        status: bet.status,
        winnerPlayerId: bet.winner_player_id,
      })),
    } : null,
    balances: balances.map(({ playerId, netMinor }) => ({ playerId, netMinor })),
    transfers,
    lastSettlement: lastSettlement(sqlite, roomId),
  };
  const parsed = roomSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    if (process.env.VITEST) console.error(parsed.error.issues);
    throw new CommandError("UNAVAILABLE");
  }
  return parsed.data;
}

function lastSettlement(sqlite: Database.Database, roomId: string): RoomSnapshot["lastSettlement"] {
  const round = get<RoundRow>(
    sqlite,
    "SELECT * FROM rounds WHERE room_id = ? AND status = 'SETTLED' ORDER BY round_number DESC LIMIT 1",
    roomId,
  );
  if (!round) return null;
  const entries = all<{ player_id: string; source_key: string; reason: LedgerReason; delta_minor: number }>(
    sqlite,
    "SELECT player_id, source_key, reason, delta_minor FROM ledger_entries WHERE round_id = ? ORDER BY rowid",
    round.id,
  );
  const attemptRows = all<AttemptRow>(sqlite, `SELECT a.*, p.joined_at AS player_joined_at
    FROM attempts a JOIN players p ON p.id = a.player_id WHERE a.round_id = ?`, round.id);
  const participants: SettlementParticipant[] = attemptRows.filter((row) => row.wager_locked === 1).map((row) => ({
    playerId: row.player_id,
    joinedAt: row.player_joined_at,
    wagerLocked: true,
    wagerAmountMinor: row.wager_amount_minor,
    afterSubmitted: row.after_submitted === 1,
    scoreQ: row.score_q,
  }));
  const sideBets: SettlementSideBet[] = all<BetRow>(sqlite, "SELECT * FROM side_bets WHERE round_id = ?", round.id).map((bet) => ({
    id: bet.id,
    proposerPlayerId: bet.proposer_player_id,
    counterpartyPlayerId: bet.counterparty_player_id,
    betType: bet.bet_type,
    targetPlayerId: bet.target_player_id,
    thresholdQ: bet.threshold_q,
    stakeAmountMinor: bet.stake_amount_minor,
    status: bet.status,
  }));
  let winnerPlayerIds: string[] = [];
  let loserPlayerIds: string[] = [];
  if (participants.length >= 2) {
    try {
      const outcome = new RoomLedgerAdapter().settleRound({
        roomId,
        roundId: round.id,
        payoutMode: round.payout_mode,
        anteAmountMinor: round.ante_amount_minor,
        participants,
        sideBets,
      });
      winnerPlayerIds = outcome.winnerPlayerIds;
      loserPlayerIds = outcome.loserPlayerIds;
    } catch (err) {
      if (err instanceof SettlementError) throw new CommandError("UNAVAILABLE");
      throw err;
    }
  }
  return {
    roundId: round.id,
    winnerPlayerIds,
    loserPlayerIds,
    entries: entries.map((entry) => ({
      playerId: entry.player_id,
      sourceKey: entry.source_key,
      reason: entry.reason,
      deltaMinor: entry.delta_minor,
    })),
  };
}

export function previewRoom(sqlite: Database.Database, code: string, now: number): RoomPreview {
  const room = get<RoomRow>(sqlite, "SELECT * FROM rooms WHERE code = ?", code);
  if (!room) throw new CommandError("NOT_FOUND");
  if (now >= room.expires_at) throw new CommandError("ROOM_EXPIRED");
  const count = get<{ n: number }>(sqlite, "SELECT COUNT(*) AS n FROM players WHERE room_id = ? AND is_active = 1", room.id);
  return toRoomPreview({
    code: room.code,
    status: room.status as RoomStatus,
    playerCount: count?.n ?? 0,
    potUnitLabel: room.pot_unit_label,
    payoutMode: room.payout_mode as PayoutMode,
    scoringVariant: room.scoring_variant as ScoringVariant,
  });
}
