import { describe, expect, it } from "vitest";
import { lobbySnapshot } from "../test/snapshot";
import { createApiClient } from "./api-client";

const room = lobbySnapshot(2);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("api client", () => {
  it("retries a retryable failure twice with the same key and then succeeds", async () => {
    const calls: RequestInit[] = [];
    let n = 0;
    const sleeps: number[] = [];
    const client = createApiClient({
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetch: async (_url, init) => {
        calls.push(init ?? {});
        n += 1;
        if (n < 3) throw new TypeError("offline");
        return jsonResponse({ room });
      },
    });
    const result = await client.lockWager("2345", "round-1", "secret", "key-1");
    expect(result.version).toBe(2);
    expect(sleeps).toEqual([1000, 2000]);
    expect(calls).toHaveLength(3);
    for (const init of calls) {
      expect(new Headers(init.headers).get("idempotency-key")).toBe("key-1");
      expect(init.cache).toBe("no-store");
      expect(init.redirect).toBe("error");
      expect(String(init.body)).toBe("{}");
    }
  });

  it("does not retry a non-retryable error", async () => {
    let n = 0;
    const client = createApiClient({
      fetch: async () => {
        n += 1;
        return jsonResponse({ error: { code: "STALE_ROOM", message: "The room changed. Review the latest state before trying again.", retryable: false } }, 409);
      },
    });
    await expect(client.startRound("2345", "secret", "key-2", { expectedVersion: 1 })).rejects.toMatchObject({ code: "STALE_ROOM", retryable: false });
    expect(n).toBe(1);
  });

  it("treats a lost snap as ambiguous and wipes the bytes", async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const client = createApiClient({
      fetch: async (_url, init) => {
        expect(new Headers(init?.headers).get("content-type")).toBe("image/jpeg");
        expect(init?.keepalive).toBeUndefined();
        throw new TypeError("reset");
      },
    });
    await expect(client.beforeSnap("2345", "round-1", "secret", "key-3", bytes)).resolves.toEqual({ ok: false, ambiguous: true });
    expect(Array.from(bytes)).toEqual([0, 0, 0]);
  });
});
