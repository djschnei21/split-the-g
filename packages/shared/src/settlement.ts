import {
  MAX_STAKE_MINOR,
  MIN_STAKE_MINOR,
  ROOM_LEDGER_ADAPTER,
  ROUND_SOURCE_KEY,
  SCORE_Q_MAX,
  SCORE_Q_MIN,
  TIE_Q,
  type BetStatus,
  type BetType,
  type LedgerReason,
  type PayoutMode,
} from "./constants.js";

export class SettlementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettlementError";
  }
}

export interface SettlementParticipant {
  playerId: string;
  joinedAt: number;
  wagerLocked: boolean;
  wagerAmountMinor: number;
  afterSubmitted: boolean;
  scoreQ: number | null;
}

export interface SettlementSideBet {
  id: string;
  proposerPlayerId: string;
  counterpartyPlayerId: string;
  betType: BetType;
  targetPlayerId: string | null;
  thresholdQ: number | null;
  stakeAmountMinor: number;
  status: BetStatus;
}

export interface SettlementInput {
  roomId: string;
  roundId: string;
  payoutMode: PayoutMode;
  anteAmountMinor: number;
  participants: SettlementParticipant[];
  sideBets: SettlementSideBet[];
}

export interface LedgerLine {
  playerId: string;
  sourceKey: string;
  deltaMinor: number;
  reason: LedgerReason;
}

export interface SideBetOutcome {
  betId: string;
  status: "settled" | "voided";
  winnerPlayerId: string | null;
}

export interface SettlementOutput {
  entries: LedgerLine[];
  sideBetOutcomes: SideBetOutcome[];
  winnerPlayerIds: string[];
  loserPlayerIds: string[];
}

export interface PotSettlementAdapter {
  readonly adapterType: string;
  settleRound(input: SettlementInput): SettlementOutput;
}

export interface SeatBalance {
  playerId: string;
  netMinor: number;
  joinedAt: number;
}

export interface Transfer {
  fromPlayerId: string;
  toPlayerId: string;
  amountMinor: number;
}

interface SeatOrder {
  playerId: string;
  joinedAt: number;
}

export function compareStableSeat(left: SeatOrder, right: SeatOrder): number {
  if (left.joinedAt !== right.joinedAt) return left.joinedAt < right.joinedAt ? -1 : 1;
  const leftId = left.playerId.toLowerCase();
  const rightId = right.playerId.toLowerCase();
  if (leftId < rightId) return -1;
  if (leftId > rightId) return 1;
  return 0;
}

export function compareScoreboard(
  left: SeatOrder & { scoreQ: number | null },
  right: SeatOrder & { scoreQ: number | null },
): number {
  if (left.scoreQ === null && right.scoreQ === null) return compareStableSeat(left, right);
  if (left.scoreQ === null) return 1;
  if (right.scoreQ === null) return -1;
  if (left.scoreQ !== right.scoreQ) return left.scoreQ < right.scoreQ ? 1 : -1;
  return compareStableSeat(left, right);
}

export function split(total: number, count: number): number[] {
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(count) || count <= 0) {
    throw new SettlementError("invalid split");
  }
  const base = Math.floor(total / count);
  const remainder = total % count;
  const shares: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const share = base + (index < remainder ? 1 : 0);
    if (!Number.isSafeInteger(share)) throw new SettlementError("unsafe integer");
    shares.push(share);
  }
  return shares;
}

function requireSafe(value: number, message: string): void {
  if (!Number.isSafeInteger(value)) throw new SettlementError(message);
}

function multiply(left: number, right: number): number {
  const product = left * right;
  requireSafe(product, "unsafe integer");
  return product;
}

function stable<T extends SeatOrder>(rows: readonly T[]): T[] {
  return [...rows].sort(compareStableSeat);
}

function assertEntrants(participants: readonly SettlementParticipant[]): SettlementParticipant[] {
  if (participants.length < 2) throw new SettlementError("fewer than two entrants");
  const seen = new Set<string>();
  for (const participant of participants) {
    if (participant.playerId.length === 0 || seen.has(participant.playerId)) {
      throw new SettlementError("duplicate player");
    }
    seen.add(participant.playerId);
    if (!participant.wagerLocked) throw new SettlementError("unlocked participant");
    requireSafe(participant.joinedAt, "unsafe integer");
    if (participant.joinedAt < 0) throw new SettlementError("unsafe integer");
    requireSafe(participant.wagerAmountMinor, "unsafe integer");
    const submitted = participant.scoreQ !== null;
    if (participant.afterSubmitted !== submitted) throw new SettlementError("submission mismatch");
    if (
      participant.scoreQ !== null &&
      (!Number.isSafeInteger(participant.scoreQ) ||
        participant.scoreQ < SCORE_Q_MIN ||
        participant.scoreQ > SCORE_Q_MAX)
    ) {
      throw new SettlementError("score out of range");
    }
  }
  return stable(participants);
}

function assertAnte(mode: PayoutMode, ante: number, entrants: readonly SettlementParticipant[]): void {
  requireSafe(ante, "unsafe integer");
  if (mode === "side_bets") {
    if (ante !== 0) throw new SettlementError("side bets require zero common amount");
    for (const entrant of entrants) {
      if (entrant.wagerAmountMinor !== 0) throw new SettlementError("wrong common amount");
    }
    return;
  }
  if (ante < MIN_STAKE_MINOR || ante > MAX_STAKE_MINOR) throw new SettlementError("wrong common amount");
  for (const entrant of entrants) {
    if (entrant.wagerAmountMinor !== ante) throw new SettlementError("wrong common amount");
  }
}

function pushLine(entries: LedgerLine[], line: LedgerLine): void {
  requireSafe(line.deltaMinor, "unsafe integer");
  if (line.deltaMinor === 0) return;
  entries.push(line);
}

function assertZeroSum(entries: readonly LedgerLine[]): void {
  const bySource = new Map<string, number>();
  let total = 0;
  for (const entry of entries) {
    requireSafe(entry.deltaMinor, "invalid delta");
    if (entry.deltaMinor === 0) throw new SettlementError("invalid delta");
    total += entry.deltaMinor;
    requireSafe(total, "unsafe integer");
    const next = (bySource.get(entry.sourceKey) ?? 0) + entry.deltaMinor;
    requireSafe(next, "unsafe integer");
    bySource.set(entry.sourceKey, next);
  }
  if (total !== 0) throw new SettlementError("not zero-sum");
  for (const sum of bySource.values()) {
    if (sum !== 0) throw new SettlementError("not zero-sum");
  }
}

function emptyOutput(): SettlementOutput {
  return { entries: [], sideBetOutcomes: [], winnerPlayerIds: [], loserPlayerIds: [] };
}

function settlePot(entrants: readonly SettlementParticipant[], ante: number): SettlementOutput {
  const submitted = entrants.filter((entrant) => entrant.scoreQ !== null);
  if (submitted.length === 0) return emptyOutput();
  let bestQ = SCORE_Q_MIN;
  for (const entrant of submitted) {
    if (entrant.scoreQ !== null && entrant.scoreQ > bestQ) bestQ = entrant.scoreQ;
  }
  const winners = entrants.filter(
    (entrant) => entrant.scoreQ !== null && bestQ - entrant.scoreQ <= TIE_Q,
  );
  const entries: LedgerLine[] = [];
  for (const entrant of entrants) {
    pushLine(entries, {
      playerId: entrant.playerId,
      sourceKey: ROUND_SOURCE_KEY,
      deltaMinor: -ante,
      reason: "pot_ante",
    });
  }
  const shares = split(multiply(entrants.length, ante), winners.length);
  winners.forEach((winner, index) => {
    const share = shares[index];
    if (share === undefined) throw new SettlementError("invalid split");
    pushLine(entries, {
      playerId: winner.playerId,
      sourceKey: ROUND_SOURCE_KEY,
      deltaMinor: share,
      reason: "pot_win",
    });
  });
  assertZeroSum(entries);
  return {
    entries,
    sideBetOutcomes: [],
    winnerPlayerIds: winners.map((winner) => winner.playerId),
    loserPlayerIds: [],
  };
}

function settleLoser(entrants: readonly SettlementParticipant[], ante: number): SettlementOutput {
  const anyMissing = entrants.some((entrant) => entrant.scoreQ === null);
  let losers: SettlementParticipant[];
  if (anyMissing) {
    losers = entrants.filter((entrant) => entrant.scoreQ === null);
  } else {
    let worstQ = SCORE_Q_MAX;
    for (const entrant of entrants) {
      if (entrant.scoreQ !== null && entrant.scoreQ < worstQ) worstQ = entrant.scoreQ;
    }
    losers = entrants.filter((entrant) => entrant.scoreQ !== null && entrant.scoreQ - worstQ <= TIE_Q);
  }
  if (losers.length === entrants.length) return emptyOutput();
  const loserIds = new Set(losers.map((loser) => loser.playerId));
  const payers = entrants.filter((entrant) => !loserIds.has(entrant.playerId));
  const entries: LedgerLine[] = [];
  for (const payer of payers) {
    pushLine(entries, {
      playerId: payer.playerId,
      sourceKey: ROUND_SOURCE_KEY,
      deltaMinor: ante,
      reason: "loser_round_recv",
    });
  }
  const shares = split(multiply(payers.length, ante), losers.length);
  losers.forEach((loser, index) => {
    const share = shares[index];
    if (share === undefined) throw new SettlementError("invalid split");
    pushLine(entries, {
      playerId: loser.playerId,
      sourceKey: ROUND_SOURCE_KEY,
      deltaMinor: -share,
      reason: "loser_round_pay",
    });
  });
  assertZeroSum(entries);
  return {
    entries,
    sideBetOutcomes: [],
    winnerPlayerIds: [],
    loserPlayerIds: losers.map((loser) => loser.playerId),
  };
}

function entrantMap(entrants: readonly SettlementParticipant[]): Map<string, SettlementParticipant> {
  return new Map(entrants.map((entrant) => [entrant.playerId, entrant]));
}

function requireParty(parties: ReadonlyMap<string, SettlementParticipant>, playerId: string): SettlementParticipant {
  const party = parties.get(playerId);
  if (!party) throw new SettlementError("illegal bet reference");
  return party;
}

function settleSideBets(entrants: readonly SettlementParticipant[], bets: readonly SettlementSideBet[]): SettlementOutput {
  const seen = new Set<string>();
  for (const bet of bets) {
    if (bet.id.length === 0 || seen.has(bet.id)) throw new SettlementError("duplicate bet");
    seen.add(bet.id);
    if (bet.status === "proposed") throw new SettlementError("proposed bet");
  }
  const accepted = bets.filter((bet) => bet.status === "accepted").sort((left, right) => {
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    return 0;
  });
  const parties = entrantMap(entrants);
  const entries: LedgerLine[] = [];
  const sideBetOutcomes: SideBetOutcome[] = [];
  for (const bet of accepted) {
    requireSafe(bet.stakeAmountMinor, "unsafe integer");
    if (bet.stakeAmountMinor < MIN_STAKE_MINOR || bet.stakeAmountMinor > MAX_STAKE_MINOR) {
      throw new SettlementError("stake out of range");
    }
    if (bet.proposerPlayerId === bet.counterpartyPlayerId) throw new SettlementError("illegal bet reference");
    const proposer = requireParty(parties, bet.proposerPlayerId);
    const counterparty = requireParty(parties, bet.counterpartyPlayerId);
    if (bet.betType === "head_to_head") {
      if (bet.targetPlayerId !== null || bet.thresholdQ !== null) throw new SettlementError("illegal bet terms");
    } else if (bet.targetPlayerId === null || bet.thresholdQ === null) {
      throw new SettlementError("illegal bet terms");
    } else if (!Number.isSafeInteger(bet.thresholdQ) || bet.thresholdQ < SCORE_Q_MIN || bet.thresholdQ > SCORE_Q_MAX) {
      throw new SettlementError("score out of range");
    }
    const target = bet.targetPlayerId === null ? null : requireParty(parties, bet.targetPlayerId);
    const missing =
      proposer.scoreQ === null || counterparty.scoreQ === null || (target !== null && target.scoreQ === null);
    if (missing) {
      sideBetOutcomes.push({ betId: bet.id, status: "voided", winnerPlayerId: null });
      continue;
    }
    let winner: SettlementParticipant;
    let loser: SettlementParticipant;
    if (bet.betType === "head_to_head") {
      const proposerQ = proposer.scoreQ;
      const counterpartyQ = counterparty.scoreQ;
      if (proposerQ === null || counterpartyQ === null) throw new SettlementError("submission mismatch");
      if (Math.abs(proposerQ - counterpartyQ) <= TIE_Q) {
        sideBetOutcomes.push({ betId: bet.id, status: "voided", winnerPlayerId: null });
        continue;
      }
      winner = proposerQ > counterpartyQ ? proposer : counterparty;
      loser = winner === proposer ? counterparty : proposer;
    } else {
      const targetQ = target?.scoreQ;
      if (targetQ === null || targetQ === undefined || bet.thresholdQ === null) {
        throw new SettlementError("illegal bet terms");
      }
      winner = targetQ >= bet.thresholdQ ? proposer : counterparty;
      loser = winner === proposer ? counterparty : proposer;
    }
    pushLine(entries, {
      playerId: winner.playerId,
      sourceKey: bet.id,
      deltaMinor: bet.stakeAmountMinor,
      reason: "side_bet_win",
    });
    pushLine(entries, {
      playerId: loser.playerId,
      sourceKey: bet.id,
      deltaMinor: -bet.stakeAmountMinor,
      reason: "side_bet_loss",
    });
    sideBetOutcomes.push({ betId: bet.id, status: "settled", winnerPlayerId: winner.playerId });
  }
  assertZeroSum(entries);
  return { entries, sideBetOutcomes, winnerPlayerIds: [], loserPlayerIds: [] };
}

export function settleRound(input: SettlementInput): SettlementOutput {
  if (input.roomId.length === 0 || input.roundId.length === 0) throw new SettlementError("illegal bet reference");
  const entrants = assertEntrants(input.participants);
  assertAnte(input.payoutMode, input.anteAmountMinor, entrants);
  if (input.payoutMode !== "side_bets" && input.sideBets.length > 0) {
    throw new SettlementError("illegal bet reference");
  }
  if (input.payoutMode === "winner_takes_pot") return settlePot(entrants, input.anteAmountMinor);
  if (input.payoutMode === "loser_buys_round") return settleLoser(entrants, input.anteAmountMinor);
  return settleSideBets(entrants, input.sideBets);
}

export class RoomLedgerAdapter implements PotSettlementAdapter {
  readonly adapterType = ROOM_LEDGER_ADAPTER;

  settleRound(input: SettlementInput): SettlementOutput {
    return settleRound(input);
  }
}

interface BalanceNode {
  playerId: string;
  netMinor: number;
  joinedAt: number;
}

function pickExtreme(nodes: readonly BalanceNode[], direction: "creditor" | "debtor"): BalanceNode | undefined {
  const candidates = nodes.filter((node) => (direction === "creditor" ? node.netMinor > 0 : node.netMinor < 0));
  candidates.sort((left, right) => {
    if (left.netMinor !== right.netMinor) {
      if (direction === "creditor") return left.netMinor < right.netMinor ? 1 : -1;
      return left.netMinor < right.netMinor ? -1 : 1;
    }
    return compareStableSeat(left, right);
  });
  return candidates[0];
}

export function computeTransfers(balances: readonly SeatBalance[]): Transfer[] {
  let sum = 0;
  const seen = new Set<string>();
  const nodes: BalanceNode[] = [];
  for (const balance of balances) {
    if (balance.playerId.length === 0 || seen.has(balance.playerId)) {
      throw new SettlementError("duplicate player");
    }
    seen.add(balance.playerId);
    requireSafe(balance.netMinor, "unsafe integer");
    requireSafe(balance.joinedAt, "unsafe integer");
    sum += balance.netMinor;
    requireSafe(sum, "unsafe integer");
    if (balance.netMinor !== 0) {
      nodes.push({ playerId: balance.playerId, netMinor: balance.netMinor, joinedAt: balance.joinedAt });
    }
  }
  if (sum !== 0) throw new SettlementError("not zero-sum");
  const limit = Math.max(0, nodes.length - 1);
  const transfers: Transfer[] = [];
  while (nodes.length > 0) {
    const creditor = pickExtreme(nodes, "creditor");
    const debtor = pickExtreme(nodes, "debtor");
    if (!creditor || !debtor || creditor.playerId === debtor.playerId) {
      throw new SettlementError("not zero-sum");
    }
    const amountMinor = Math.min(-debtor.netMinor, creditor.netMinor);
    requireSafe(amountMinor, "unsafe integer");
    if (amountMinor <= 0) throw new SettlementError("invalid transfer");
    transfers.push({ fromPlayerId: debtor.playerId, toPlayerId: creditor.playerId, amountMinor });
    debtor.netMinor += amountMinor;
    creditor.netMinor -= amountMinor;
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node && node.netMinor === 0) nodes.splice(index, 1);
    }
    if (transfers.length > limit) throw new SettlementError("too many transfers");
  }
  return transfers;
}
