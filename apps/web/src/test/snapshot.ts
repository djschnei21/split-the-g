import type { RoomSnapshot } from "@split-the-g/shared";

export const ROOM_ID = "11111111-1111-4111-8111-111111111111";
export const VIEWER_ID = "22222222-2222-4222-8222-222222222222";

export function lobbySnapshot(version = 1, viewerId = VIEWER_ID): RoomSnapshot {
  return {
    id: ROOM_ID,
    code: "2345",
    version,
    serverNow: 1_700_000_000_000,
    expiresAt: 1_700_000_060_000,
    status: "LOBBY",
    hostPlayerId: VIEWER_ID,
    viewerId,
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
    players: [],
    round: null,
    balances: [],
    transfers: [],
    lastSettlement: null,
  };
}
