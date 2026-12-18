import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  hostPlayerId: text("host_player_id"),
  version: integer("version").notNull(),
  status: text("status").notNull(),
  potUnitType: text("pot_unit_type").notNull(),
  potUnitLabel: text("pot_unit_label").notNull(),
  unitScale: integer("unit_scale").notNull(),
  payoutMode: text("payout_mode").notNull(),
  defaultAnteMinor: integer("default_ante_minor").notNull(),
  scoringVariant: text("scoring_variant").notNull(),
  drinkWindowSec: integer("drink_window_sec").notNull().default(180),
  simultaneousReveal: integer("simultaneous_reveal").notNull().default(1),
  currentRoundId: text("current_round_id"),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
}, (t) => [
  index("rooms_expires_at_idx").on(t.expiresAt),
  check("rooms_status_chk", sql`${t.status} IN ('LOBBY', 'BEFORE_SNAP', 'DRINKING', 'REVIEW', 'SETTLED')`),
  check("rooms_scale_chk", sql`${t.unitScale} IN (1, 100)`),
]);

export const players = sqliteTable("players", {
  id: text("id").primaryKey(),
  roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  nickname: text("nickname").notNull(),
  avatarEmoji: text("avatar_emoji").notNull().default("🍺"),
  nicknameKey: text("nickname_key").notNull(),
  sessionTokenHash: text("session_token_hash").notNull().unique(),
  isActive: integer("is_active").notNull().default(1),
  joinedAt: integer("joined_at").notNull(),
}, (t) => [
  uniqueIndex("players_room_nick_uidx").on(t.roomId, t.nicknameKey),
]);

export const rounds = sqliteTable("rounds", {
  id: text("id").primaryKey(),
  roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  roundNumber: integer("round_number").notNull(),
  status: text("status").notNull(),
  payoutMode: text("payout_mode").notNull(),
  scoringVariant: text("scoring_variant").notNull(),
  anteAmountMinor: integer("ante_amount_minor").notNull(),
  drinkWindowSec: integer("drink_window_sec").notNull(),
  simultaneousReveal: integer("simultaneous_reveal").notNull(),
  startedAt: integer("started_at").notNull(),
  drinkingStartedAt: integer("drinking_started_at"),
  drinkDeadlineAt: integer("drink_deadline_at"),
  reviewStartedAt: integer("review_started_at"),
  settledAt: integer("settled_at"),
}, (t) => [
  uniqueIndex("rounds_room_number_uidx").on(t.roomId, t.roundNumber),
]);

export const attempts = sqliteTable("attempts", {
  id: text("id").primaryKey(),
  roundId: text("round_id").notNull().references(() => rounds.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  beforeVerified: integer("before_verified").notNull().default(0),
  beforeVerifiedAt: integer("before_verified_at"),
  isGuinness00: integer("is_guinness_00").notNull().default(0),
  wagerLocked: integer("wager_locked").notNull().default(0),
  wagerAmountMinor: integer("wager_amount_minor").notNull().default(0),
  wagerLockedAt: integer("wager_locked_at"),
  afterSubmitted: integer("after_submitted").notNull().default(0),
  afterSubmittedAt: integer("after_submitted_at"),
  scoreQ: integer("score_q"),
  targetY: real("target_y"),
  gHeight: real("g_height"),
  detectedY: real("detected_y"),
  nudgeMinY: real("nudge_min_y"),
  nudgeMaxY: real("nudge_max_y"),
  approvedY: real("approved_y"),
  disputeStatus: text("dispute_status").notNull().default("none"),
  proposedY: real("proposed_y"),
  proposalExpiresAt: integer("proposal_expires_at"),
  proposalHostId: text("proposal_host_id"),
  nudgeCount: integer("nudge_count").notNull().default(0),
  targetGlassT: real("target_glass_t"),
  beforeSeamT: real("before_seam_t"),
  beforeBarT: real("before_bar_t"),
  letterT: real("letter_t"),
}, (t) => [
  uniqueIndex("attempts_round_player_uidx").on(t.roundId, t.playerId),
]);

export const disputeVotes = sqliteTable("dispute_votes", {
  id: text("id").primaryKey(),
  attemptId: text("attempt_id").notNull().references(() => attempts.id, { onDelete: "cascade" }),
  voterPlayerId: text("voter_player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  proposalIndex: integer("proposal_index").notNull(),
  vote: text("vote").notNull(),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  uniqueIndex("dispute_votes_once_uidx").on(t.attemptId, t.voterPlayerId, t.proposalIndex),
]);

export const sideBets = sqliteTable("side_bets", {
  id: text("id").primaryKey(),
  roundId: text("round_id").notNull().references(() => rounds.id, { onDelete: "cascade" }),
  proposerPlayerId: text("proposer_player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  counterpartyPlayerId: text("counterparty_player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  betType: text("bet_type").notNull(),
  targetPlayerId: text("target_player_id").references(() => players.id, { onDelete: "cascade" }),
  thresholdQ: integer("threshold_q"),
  stakeAmountMinor: integer("stake_amount_minor").notNull(),
  status: text("status").notNull().default("proposed"),
  winnerPlayerId: text("winner_player_id").references(() => players.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
});

export const ledgerEntries = sqliteTable("ledger_entries", {
  id: text("id").primaryKey(),
  roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  roundId: text("round_id").notNull().references(() => rounds.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  deltaMinor: integer("delta_minor").notNull(),
  sourceKey: text("source_key").notNull(),
  reason: text("reason").notNull(),
  adapterType: text("adapter_type").notNull().default("room_ledger"),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  index("ledger_room_player_idx").on(t.roomId, t.playerId),
  uniqueIndex("ledger_source_uidx").on(t.roundId, t.sourceKey, t.playerId, t.reason),
]);

export const commandReceipts = sqliteTable("command_receipts", {
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  commandId: text("command_id").notNull(),
  actionKey: text("action_key").notNull(),
  committedVersion: integer("committed_version").notNull(),
}, (t) => [
  primaryKey({ columns: [t.playerId, t.commandId] }),
]);
