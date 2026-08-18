import { describe, expect, it } from "vitest";
import { HttpError, RoomStore } from "../server/rooms.ts";
import { ROOM_CODE_LENGTH } from "../shared/types.ts";

const meta = {
  foamY: 0.4,
  gY: 0.4,
  gSource: "gold-logo" as const,
  confidence: 0.9,
  notes: ["test"],
};

describe("RoomStore two-player round", () => {
  it("joins by 6-char code, locks a mock wager, scores, and pays the mock pot", async () => {
    const store = new RoomStore();
    const host = store.create("Dan");
    expect(host.room.code).toHaveLength(ROOM_CODE_LENGTH);
    expect(host.token).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(host.token).not.toBe(host.playerId);

    const guest = store.join(host.room.code, "Nico");
    expect(guest.room.players).toHaveLength(2);
    expect(guest.room.players.map((p) => p.id).sort()).toEqual(
      [host.playerId, guest.playerId].sort(),
    );

    store.proposeWager(host.room.code, host.token, 2, "pints");
    store.agree(host.room.code, host.token);
    const locked = store.agree(host.room.code, guest.token);
    expect(locked.status).toBe("scan");

    await store.submitScore(host.room.code, host.token, 91.2, meta);
    const done = await store.submitScore(guest.room.code, guest.token, 70, meta);

    expect(done.status).toBe("results");
    expect(done.pot?.kind).toBe("mock");
    expect(done.pot?.total).toBe(4);
    expect(done.pot?.winnerIds).toEqual([host.playerId]);
    expect(done.pot?.winnerIds).not.toContain(host.token);
    expect(done.pot?.txId).toMatch(/^mock_pot_/);
    expect(done.pot?.note).toMatch(/No real funds/);
  });

  it("does not put secret tokens in the public room snapshot", () => {
    const store = new RoomStore();
    const host = store.create("Dan");
    const guest = store.join(host.room.code, "Nico");
    const snap = store.snapshot(host.room.code);
    const json = JSON.stringify(snap);
    expect(json).not.toContain(host.token);
    expect(json).not.toContain(guest.token);
    expect(json).not.toMatch(/"token"/);
    for (const player of snap.players) {
      expect(player).not.toHaveProperty("token");
      expect(player.id).toBeTruthy();
      expect(player.name).toBeTruthy();
    }
  });

  it("rejects acting with someone else's public id instead of their token", () => {
    const store = new RoomStore();
    const host = store.create("Dan");
    store.join(host.room.code, "Nico");
    store.proposeWager(host.room.code, host.token, 1, "pints");
    expect(() => store.agree(host.room.code, host.playerId)).toThrow(HttpError);
    expect(() => store.agree(host.room.code, host.playerId)).toThrow(/not in this round/);
  });

  it("lets a player decline the wager and leave", () => {
    const store = new RoomStore();
    const host = store.create("Dan");
    const guest = store.join(host.room.code, "Nico");
    store.proposeWager(host.room.code, host.token, 1, "mock-sats");
    const left = store.decline(host.room.code, guest.token);
    expect(left.room?.players).toHaveLength(1);
    expect(left.room?.status).toBe("wager");
  });
});
