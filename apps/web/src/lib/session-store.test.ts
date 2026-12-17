import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSeat, createGuestSecret, loadSeat, saveSeat, type SeatRecord } from "./session-store";

const seat: SeatRecord = {
  roomId: "11111111-1111-4111-8111-111111111111",
  code: "2345",
  playerId: "22222222-2222-4222-8222-222222222222",
  token: "a".repeat(43),
  expiresAt: 5_000,
};

afterEach(() => {
  clearSeat();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("session store", () => {
  it("keeps only the seat record and drops it at expiry", () => {
    expect(saveSeat(seat).persisted).toBe(true);
    expect(loadSeat(4_000)?.playerId).toBe(seat.playerId);
    expect(loadSeat(5_000)).toBeNull();
    expect(sessionStorage.getItem("stg.seat")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("does not restore a stale seat when a new save fails", () => {
    saveSeat({ ...seat, code: "ABCD" });
    vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(saveSeat(seat).persisted).toBe(false);
    expect(loadSeat(1)).toEqual(seat);
    expect(sessionStorage.getItem("stg.seat")).toBeNull();
  });

  it("mints a 32-byte secret and refuses image-shaped records", () => {
    const secret = createGuestSecret();
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(() => saveSeat({ ...seat, token: "data:image/jpeg;base64,aaaa" })).toThrow(/invalid seat/i);
  });
});
