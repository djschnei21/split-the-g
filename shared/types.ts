/** Shoutable at a table; 32^6 ≈ 1B codes so spraying is unrewarding. */
export const ROOM_CODE_LENGTH = 6;

export const WAGER_UNITS = ["pints", "mock-sats"] as const;
export type WagerUnit = (typeof WAGER_UNITS)[number];

export const ROUND_STATUSES = ["lobby", "wager", "scan", "results"] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

export type WagerVote = "pending" | "agreed";

export type ScoreMeta = {
  foamY: number;
  gY: number;
  gSource: "gold-logo" | "glass-estimate";
  confidence: number;
  notes: string[];
};

export type PlayerPublic = {
  id: string;
  name: string;
  isHost: boolean;
  connected: boolean;
  wager: WagerVote;
  score: number | null;
  scoreMeta: ScoreMeta | null;
  submittedAt: number | null;
};

export type PotPublic = {
  /** v1 is always mock. Cashu would set kind to "cashu". */
  kind: "mock";
  unit: WagerUnit;
  stake: number;
  total: number;
  settled: boolean;
  winnerIds: string[];
  txId: string | null;
  note: string;
};

export type RoomPublic = {
  code: string;
  status: RoundStatus;
  wagerAmount: number | null;
  wagerUnit: WagerUnit;
  players: PlayerPublic[];
  pot: PotPublic | null;
  calledEarly: boolean;
};

export type SessionInfo = {
  /** Public id — safe to show in the lobby. */
  playerId: string;
  /** Secret capability token — stays on this device, never in RoomPublic. */
  token: string;
  code: string;
  name: string;
};

export type JoinResult = {
  playerId: string;
  token: string;
  room: RoomPublic;
};
