import { describe, expect, it } from "vitest";
import { TIE_Q } from "../constants.js";
import {
  RoomLedgerAdapter,
  SettlementError,
  compareScoreboard,
  computeTransfers,
  settleRound,
  split,
  type LedgerLine,
  type SeatBalance,
  type SettlementInput,
  type SettlementParticipant,
  type SettlementSideBet,
} from "../settlement.js";

function player(
  playerId: string,
  joinedAt: number,
  scoreQ: number | null,
  ante = 5,
): SettlementParticipant {
  return {
    playerId,
    joinedAt,
    wagerLocked: true,
    wagerAmountMinor: ante,
    afterSubmitted: scoreQ !== null,
    scoreQ,
  };
}

function pot(players: SettlementParticipant[], ante = 5, sideBets: SettlementSideBet[] = []): SettlementInput {
  return {
    roomId: "room",
    roundId: "round",
    payoutMode: "winner_takes_pot",
    anteAmountMinor: ante,
    participants: players,
    sideBets,
  };
}

function nets(entries: readonly LedgerLine[], ids: readonly string[]): number[] {
  return ids.map((id) =>
    entries.filter((entry) => entry.playerId === id).reduce((sum, entry) => sum + entry.deltaMinor, 0),
  );
}

function zeroSum(entries: readonly LedgerLine[]): void {
  const bySource = new Map<string, number>();
  let total = 0;
  for (const entry of entries) {
    expect(Number.isSafeInteger(entry.deltaMinor)).toBe(true);
    expect(entry.deltaMinor).not.toBe(0);
    total += entry.deltaMinor;
    bySource.set(entry.sourceKey, (bySource.get(entry.sourceKey) ?? 0) + entry.deltaMinor);
  }
  expect(total).toBe(0);
  for (const sum of bySource.values()) expect(sum).toBe(0);
}

describe("pot and loser settlement", () => {
  it("pays the golden pot and loser vectors", () => {
    const ids = ["A", "B", "C"];
    const potResult = settleRound(pot([player("C", 3, 9490), player("A", 1, 9500), player("B", 2, 9495)]));
    expect(nets(potResult.entries, ids)).toEqual([3, 2, -5]);
    expect(potResult.winnerPlayerIds).toEqual(["A", "B"]);
    expect(potResult.loserPlayerIds).toEqual([]);
    zeroSum(potResult.entries);

    const forfeit = settleRound(pot([player("B", 2, null, 1), player("A", 1, 0, 1)], 1));
    expect(nets(forfeit.entries, ["A", "B"])).toEqual([1, -1]);
    expect(forfeit.winnerPlayerIds).toEqual(["A"]);

    const loser = settleRound({
      ...pot([player("A", 1, 7000), player("B", 2, 7005), player("C", 3, 9900)]),
      payoutMode: "loser_buys_round",
    });
    expect(nets(loser.entries, ids)).toEqual([-3, -2, 5]);
    expect(loser.loserPlayerIds).toEqual(["A", "B"]);
    expect(loser.winnerPlayerIds).toEqual([]);

    const missed = settleRound({
      ...pot([player("A", 1, null), player("B", 2, 0), player("C", 3, 9900)]),
      payoutMode: "loser_buys_round",
    });
    expect(nets(missed.entries, ids)).toEqual([-10, 5, 5]);

    const indivisible = settleRound({
      ...pot([player("A", 1, null, 1), player("B", 2, null, 1), player("C", 3, 0, 1)], 1),
      payoutMode: "loser_buys_round",
    });
    expect(nets(indivisible.entries, ids)).toEqual([-1, 0, 1]);
    expect(indivisible.loserPlayerIds).toEqual(["A", "B"]);
    expect(indivisible.entries.some((entry) => entry.playerId === "B")).toBe(false);
  });

  it("keeps a five-hundredth tie and drops the sixth", () => {
    const tied = settleRound(pot([player("A", 1, 100, 1), player("B", 2, 105, 1)], 1));
    expect(tied.winnerPlayerIds).toEqual(["A", "B"]);
    expect(nets(tied.entries, ["A", "B"])).toEqual([0, 0]);
    const splitWin = settleRound(pot([player("B", 2, 100, 1), player("A", 1, 106, 1)], 1));
    expect(splitWin.winnerPlayerIds).toEqual(["A"]);
    expect(nets(splitWin.entries, ["A", "B"])).toEqual([1, -1]);
    expect(TIE_Q).toBe(5);
  });

  it("returns empty books when everyone ties or nobody submits", () => {
    const allTied = settleRound(pot([player("A", 1, 50), player("B", 2, 50)]));
    expect(nets(allTied.entries, ["A", "B"])).toEqual([0, 0]);
    expect(allTied.entries).toHaveLength(4);
    expect(allTied.winnerPlayerIds).toEqual(["A", "B"]);

    const none = settleRound(pot([player("A", 1, null), player("B", 2, null)]));
    expect(none.entries).toEqual([]);
    expect(none.winnerPlayerIds).toEqual([]);

    const allLosers = settleRound({
      ...pot([player("A", 1, 10), player("B", 2, 14)]),
      payoutMode: "loser_buys_round",
    });
    expect(allLosers).toEqual({ entries: [], sideBetOutcomes: [], winnerPlayerIds: [], loserPlayerIds: [] });
    const allAbsent = settleRound({
      ...pot([player("A", 1, null), player("B", 2, null)]),
      payoutMode: "loser_buys_round",
    });
    expect(allAbsent.loserPlayerIds).toEqual([]);
    expect(allAbsent.entries).toEqual([]);
  });

  it("orders tied seats by join time and then lowercase id", () => {
    const input = pot(
      [player("b", 5, 100, 1), player("c", 5, 0, 1), player("a", 5, 100, 1)],
      1,
    );
    const reversed = { ...input, participants: [...input.participants].reverse() };
    const result = settleRound(input);
    expect(settleRound(reversed)).toEqual(result);
    expect(result.winnerPlayerIds).toEqual(["a", "b"]);
    const wins = result.entries.filter((entry) => entry.reason === "pot_win").map((entry) => entry.deltaMinor);
    expect(wins).toEqual([2, 1]);
  });

  it("rejects illegal entrant rows without mutating the input", () => {
    const input = pot([player("A", 1, 1), player("B", 2, 2)]);
    const before = structuredClone(input);
    settleRound(input);
    expect(input).toEqual(before);
    expect(() => settleRound(pot([player("A", 1, 1)]))).toThrow(/fewer than two/);
    expect(() => settleRound(pot([player("A", 1, 1), { ...player("A", 2, 2) }]))).toThrow(/duplicate/);
    expect(() =>
      settleRound(pot([player("A", 1, 1), { ...player("B", 2, 2), wagerLocked: false }])),
    ).toThrow(/unlocked/);
    expect(() =>
      settleRound(pot([player("A", 1, 1), { ...player("B", 2, null), afterSubmitted: true }])),
    ).toThrow(/submission mismatch/);
    expect(() => settleRound(pot([player("A", 1, 1, 4), player("B", 2, 2, 5)]))).toThrow(/common amount/);
    expect(() => settleRound({ ...pot([player("A", 1, 1), player("B", 2, 2)]), sideBets: [bet("z", "A", "B", 1)] })).toThrow(
      /illegal bet/,
    );
  });
});

function bet(
  id: string,
  proposer: string,
  counterparty: string,
  stake: number,
  extra: Partial<SettlementSideBet> = {},
): SettlementSideBet {
  return {
    id,
    proposerPlayerId: proposer,
    counterpartyPlayerId: counterparty,
    betType: "head_to_head",
    targetPlayerId: null,
    thresholdQ: null,
    stakeAmountMinor: stake,
    status: "accepted",
    ...extra,
  };
}

describe("side bets", () => {
  const people = [
    player("A", 1, 8000, 0),
    player("B", 2, 8100, 0),
    player("C", 3, 9000, 0),
  ];

  it("settles the threshold and a second bet without charging the target", () => {
    const threshold = bet("t", "A", "B", 7, {
      betType: "score_threshold",
      targetPlayerId: "C",
      thresholdQ: 9000,
    });
    const head = bet("h", "A", "B", 3);
    const result = settleRound({
      roomId: "room",
      roundId: "round",
      payoutMode: "side_bets",
      anteAmountMinor: 0,
      participants: people,
      sideBets: [head, threshold],
    });
    expect(result.entries).toHaveLength(4);
    expect(nets(result.entries, ["A", "B", "C"])).toEqual([4, -4, 0]);
    expect(result.winnerPlayerIds).toEqual([]);
    expect(result.loserPlayerIds).toEqual([]);
    expect(result.sideBetOutcomes.map((outcome) => outcome.betId)).toEqual(["h", "t"]);
    zeroSum(result.entries);
  });

  it("treats an exact threshold as a win and a five-hundredth head-to-head as a void", () => {
    const equal = settleRound({
      roomId: "room",
      roundId: "round",
      payoutMode: "side_bets",
      anteAmountMinor: 0,
      participants: people,
      sideBets: [bet("t", "A", "B", 7, { betType: "score_threshold", targetPlayerId: "C", thresholdQ: 9000 })],
    });
    expect(equal.sideBetOutcomes).toEqual([{ betId: "t", status: "settled", winnerPlayerId: "A" }]);

    const under = settleRound({
      roomId: "room",
      roundId: "round",
      payoutMode: "side_bets",
      anteAmountMinor: 0,
      participants: [player("A", 1, 1, 0), player("B", 2, 1, 0), player("C", 3, 8999, 0)],
      sideBets: [bet("t", "A", "B", 4, { betType: "score_threshold", targetPlayerId: "C", thresholdQ: 9000 })],
    });
    expect(under.sideBetOutcomes[0]?.winnerPlayerId).toBe("B");

    const band = settleRound({
      roomId: "room",
      roundId: "round",
      payoutMode: "side_bets",
      anteAmountMinor: 0,
      participants: [player("A", 1, 100, 0), player("B", 2, 105, 0)],
      sideBets: [bet("h", "A", "B", 3)],
    });
    expect(band.sideBetOutcomes).toEqual([{ betId: "h", status: "voided", winnerPlayerId: null }]);
    expect(band.entries).toEqual([]);

    const decided = settleRound({
      roomId: "room",
      roundId: "round",
      payoutMode: "side_bets",
      anteAmountMinor: 0,
      participants: [player("A", 1, 100, 0), player("B", 2, 106, 0)],
      sideBets: [bet("h", "A", "B", 3)],
    });
    expect(decided.sideBetOutcomes[0]).toEqual({ betId: "h", status: "settled", winnerPlayerId: "B" });
    expect(nets(decided.entries, ["A", "B"])).toEqual([-3, 3]);
  });

  it("voids a threshold when the target is missing and still settles the other bet", () => {
    const result = settleRound({
      roomId: "room",
      roundId: "round",
      payoutMode: "side_bets",
      anteAmountMinor: 0,
      participants: [player("A", 1, 8000, 0), player("B", 2, 8100, 0), player("C", 3, null, 0)],
      sideBets: [
        bet("t", "A", "B", 7, { betType: "score_threshold", targetPlayerId: "C", thresholdQ: 9000 }),
        bet("h", "A", "B", 3),
        bet("old", "A", "B", 9, { status: "declined" }),
      ],
    });
    expect(result.sideBetOutcomes).toEqual([
      { betId: "h", status: "settled", winnerPlayerId: "B" },
      { betId: "t", status: "voided", winnerPlayerId: null },
    ]);
    expect(nets(result.entries, ["A", "B", "C"])).toEqual([-3, 3, 0]);
  });
});

describe("transfers and scoreboard", () => {
  it("simplifies the sample debts and clears every balance", () => {
    const balances: SeatBalance[] = [
      { playerId: "A", netMinor: -7, joinedAt: 1 },
      { playerId: "B", netMinor: -3, joinedAt: 2 },
      { playerId: "C", netMinor: 6, joinedAt: 3 },
      { playerId: "D", netMinor: 4, joinedAt: 4 },
    ];
    const original = structuredClone(balances);
    const transfers = computeTransfers(balances);
    expect(balances).toEqual(original);
    expect(transfers).toEqual([
      { fromPlayerId: "A", toPlayerId: "C", amountMinor: 6 },
      { fromPlayerId: "B", toPlayerId: "D", amountMinor: 3 },
      { fromPlayerId: "A", toPlayerId: "D", amountMinor: 1 },
    ]);
    const netsById = new Map(original.map((balance) => [balance.playerId, balance.netMinor]));
    for (const transfer of transfers) {
      netsById.set(transfer.fromPlayerId, (netsById.get(transfer.fromPlayerId) ?? 0) + transfer.amountMinor);
      netsById.set(transfer.toPlayerId, (netsById.get(transfer.toPlayerId) ?? 0) - transfer.amountMinor);
    }
    expect([...netsById.values()]).toEqual([0, 0, 0, 0]);
    expect(() => computeTransfers([{ playerId: "A", netMinor: 1, joinedAt: 1 }])).toThrow(/not zero-sum/);
  });

  it("sorts the scoreboard by score with nulls last", () => {
    const rows = [
      { playerId: "b", scoreQ: 10, joinedAt: 1 },
      { playerId: "a", scoreQ: null, joinedAt: 1 },
      { playerId: "a", scoreQ: 10, joinedAt: 1 },
      { playerId: "c", scoreQ: 30, joinedAt: 2 },
    ];
    const sorted = [...rows].sort(compareScoreboard);
    expect(sorted.map((row) => `${row.playerId}:${row.scoreQ}`)).toEqual(["c:30", "a:10", "b:10", "a:null"]);
  });

  it("splits integers without rounding fractions first", () => {
    expect(split(15, 2)).toEqual([8, 7]);
    expect(split(1, 2)).toEqual([1, 0]);
    expect(() => split(1, 0)).toThrow(SettlementError);
  });
});

describe("seeded settlement invariants", () => {
  function rng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function shuffle<T>(items: readonly T[], next: () => number): T[] {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(next() * (index + 1));
      const current = copy[index];
      const other = copy[swap];
      if (current === undefined || other === undefined) continue;
      copy[index] = other;
      copy[swap] = current;
    }
    return copy;
  }

  function clear(entries: readonly LedgerLine[], seats: readonly SettlementParticipant[]): void {
    const balances: SeatBalance[] = seats.map((seat) => ({
      playerId: seat.playerId,
      joinedAt: seat.joinedAt,
      netMinor: entries.filter((entry) => entry.playerId === seat.playerId).reduce((sum, entry) => sum + entry.deltaMinor, 0),
    }));
    const transfers = computeTransfers(balances);
    expect(transfers.length).toBeLessThanOrEqual(Math.max(0, balances.filter((balance) => balance.netMinor !== 0).length - 1));
    const remaining = new Map(balances.map((balance) => [balance.playerId, balance.netMinor]));
    for (const transfer of transfers) {
      remaining.set(transfer.fromPlayerId, (remaining.get(transfer.fromPlayerId) ?? 0) + transfer.amountMinor);
      remaining.set(transfer.toPlayerId, (remaining.get(transfer.toPlayerId) ?? 0) - transfer.amountMinor);
    }
    expect([...remaining.values()].every((value) => value === 0)).toBe(true);
  }

  it("stays zero-sum and order-independent for 2 to 12 players", () => {
    const adapter = new RoomLedgerAdapter();
    expect(adapter.adapterType).toBe("room_ledger");
    for (let count = 2; count <= 12; count += 1) {
      for (const seed of [1, 2, 3, 4]) {
        const next = rng(seed * 100 + count);
        const ante = 1 + Math.floor(next() * 9);
        let joinedAt = 1;
        const seats: SettlementParticipant[] = [];
        for (let index = 0; index < count; index += 1) {
          if (index > 0 && next() < 0.3) joinedAt = seats[index - 1]?.joinedAt ?? joinedAt;
          else joinedAt += 1;
          const missing = next() < 0.25;
          seats.push(player(String.fromCharCode(97 + index), joinedAt, missing ? null : Math.floor(next() * 10001), ante));
        }
        const modes = ["winner_takes_pot", "loser_buys_round", "side_bets"] as const;
        for (const mode of modes) {
          const participants = mode === "side_bets" ? seats.map((seat) => ({ ...seat, wagerAmountMinor: 0 })) : seats;
          const sideBets: SettlementSideBet[] = [];
          if (mode === "side_bets" && count >= 2) {
            sideBets.push(bet("b0", participants[0]!.playerId, participants[1]!.playerId, 3));
            if (count >= 3) {
              sideBets.push(
                bet("b1", participants[1]!.playerId, participants[2]!.playerId, 4, {
                  betType: "score_threshold",
                  targetPlayerId: participants[0]!.playerId,
                  thresholdQ: 5000,
                }),
              );
            }
          }
          const input: SettlementInput = {
            roomId: "room",
            roundId: "round",
            payoutMode: mode,
            anteAmountMinor: mode === "side_bets" ? 0 : ante,
            participants,
            sideBets,
          };
          const before = structuredClone(input);
          const first = adapter.settleRound(input);
          expect(input).toEqual(before);
          const second = settleRound({
            ...input,
            participants: shuffle(input.participants, next),
            sideBets: shuffle(input.sideBets, next),
          });
          expect(second).toEqual(first);
          zeroSum(first.entries);
          if (mode !== "winner_takes_pot") expect(first.winnerPlayerIds).toEqual([]);
          if (mode !== "loser_buys_round") expect(first.loserPlayerIds).toEqual([]);
          clear(first.entries, participants);
        }
      }
    }
  });
});
