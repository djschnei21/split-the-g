import { describe, expect, it } from "vitest";
import { RoomStore } from "../server/rooms.ts";

const meta = {
  foamY: 0.4,
  gY: 0.4,
  gSource: "gold-logo" as const,
  confidence: 0.9,
  notes: ["test"],
};

describe("RoomStore two-player round", () => {
  it("joins by code, locks a mock wager, scores, and pays the mock pot", async () => {
    const store = new RoomStore();
    const host = store.create("Dan");
    const guest = store.join(host.room.code, "Nico");
    expect(guest.room.players).toHaveLength(2);

    store.proposeWager(host.room.code, host.playerId, 2, "pints");
    store.agree(host.room.code, host.playerId);
    const locked = store.agree(host.room.code, guest.playerId);
    expect(locked.status).toBe("scan");

    await store.submitScore(host.room.code, host.playerId, 91.2, meta);
    const done = await store.submitScore(guest.room.code, guest.playerId, 70, meta);

    expect(done.status).toBe("results");
    expect(done.pot?.kind).toBe("mock");
    expect(done.pot?.total).toBe(4);
    expect(done.pot?.winnerIds).toEqual([host.playerId]);
    expect(done.pot?.txId).toMatch(/^mock_pot_/);
    expect(done.pot?.note).toMatch(/No real funds/);
  });

  it("lets a player decline the wager and leave", () => {
    const store = new RoomStore();
    const host = store.create("Dan");
    const guest = store.join(host.room.code, "Nico");
    store.proposeWager(host.room.code, host.playerId, 1, "mock-sats");
    const left = store.decline(host.room.code, guest.playerId);
    expect(left.room?.players).toHaveLength(1);
    expect(left.room?.status).toBe("wager");
  });
});
