import { describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@split-the-g/shared";
import { ApiError, type SnapOutcome } from "./api-client";
import { followSnap } from "./snap-flow";

const room = { id: "room-1", version: 3 } as RoomSnapshot;

describe("followSnap", () => {
  it("resyncs after a lost acknowledgement and keeps a committed attempt", async () => {
    const result = await followSnap({
      post: async (): Promise<SnapOutcome> => ({ ok: false, ambiguous: true }),
      resync: async () => room,
      isCommitted: () => true,
    });
    expect(result.status).toBe("committed");
    expect(result.room).toBe(room);
  });

  it("asks for a fresh snap when the resync shows nothing committed", async () => {
    const result = await followSnap({
      post: async () => ({ ok: false, ambiguous: false, error: new ApiError(409, "IN_FLIGHT", true, "Still checking that photo…") }),
      resync: async () => room,
      isCommitted: () => false,
      sleep: async () => undefined,
    });
    expect(result.status).toBe("retake");
  });
});
