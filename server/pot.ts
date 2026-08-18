/**
 * Payment provider boundary.
 *
 * v1 settles a mock pot only — no Cashu, Lightning, or live money.
 * To add Cashu later, implement `PotProvider` (e.g. `CashuPot`) and
 * return it from `createPotProvider()` instead of `MockPot`.
 */

export type PotKind = "mock" | "cashu";

export type LockStakeInput = {
  roundId: string;
  playerIds: string[];
  stake: number;
  unit: string;
};

export type SettleInput = {
  roundId: string;
  winnerIds: string[];
  total: number;
  unit: string;
};

export type SettleReceipt = {
  kind: PotKind;
  txId: string;
  note: string;
};

export interface PotProvider {
  readonly kind: PotKind;
  lockStake(input: LockStakeInput): Promise<{ ok: true } | { ok: false; reason: string }>;
  settle(input: SettleInput): Promise<SettleReceipt>;
}

export class MockPot implements PotProvider {
  readonly kind = "mock" as const;

  async lockStake(input: LockStakeInput) {
    if (!(input.stake > 0) || input.playerIds.length === 0) {
      return { ok: false as const, reason: "Need a stake and at least one player." };
    }
    return { ok: true as const };
  }

  async settle(input: SettleInput): Promise<SettleReceipt> {
    const txId = `mock_pot_${input.roundId}_${Date.now().toString(36)}`;
    const names =
      input.winnerIds.length > 1 ? `${input.winnerIds.length} players` : "the winner";
    return {
      kind: "mock",
      txId,
      note: `Mock payout of ${input.total} ${input.unit} to ${names}. No real funds moved.`,
    };
  }
}

/** Swap this factory when wiring Cashu. */
export function createPotProvider(): PotProvider {
  // CASHU_SEAM: return new CashuPot() once a wallet is wired.
  return new MockPot();
}
