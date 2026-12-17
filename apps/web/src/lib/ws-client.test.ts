import { describe, expect, it, vi } from "vitest";
import type { RoomSnapshot } from "@split-the-g/shared";
import { ROOM_ID, VIEWER_ID, lobbySnapshot } from "../test/snapshot";
import { ApiError } from "./api-client";
import { startRoomSocket } from "./ws-client";

class FakeSocket {
  static latest: FakeSocket | null = null;
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.latest = this;
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }
  receive(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  end(code: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const room = (version: number, viewerId = VIEWER_ID) => lobbySnapshot(version, viewerId);

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("room socket", () => {
  it("authenticates on open, ignores stale and foreign snapshots, and backs off", async () => {
    const snapshots: RoomSnapshot[] = [];
    const states: string[] = [];
    const timers: Array<{ fn: () => void; ms: number }> = [];
    startRoomSocket({
      url: "ws://127.0.0.1/ws",
      code: "2345",
      token: "secret",
      roomId: ROOM_ID,
      viewerId: VIEWER_ID,
      fetchRoom: async () => room(3),
      onSnapshot: (snapshot) => snapshots.push(snapshot),
      onPresence: () => undefined,
      onConnection: (state) => states.push(state),
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
      random: () => 0.5,
      setTimeoutFn: (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length;
      },
      clearTimeoutFn: () => undefined,
      visibility: () => "visible",
      subscribeVisible: () => () => undefined,
    });
    await flush();
    const socket = FakeSocket.latest;
    expect(JSON.parse(socket?.sent[0] ?? "{}")).toEqual({ type: "auth", code: "2345", token: "secret" });
    socket?.receive({ type: "room_snapshot", payload: room(2) });
    socket?.receive({ type: "room_snapshot", payload: room(1) });
    socket?.receive({ type: "room_snapshot", payload: room(4, "33333333-3333-4333-8333-333333333333") });
    expect(snapshots.map((item) => item.version)).toEqual([2]);
    socket?.end(1008);
    expect(states.at(-1)).toBe("offline");
    expect(timers.some((timer) => timer.ms === 1000)).toBe(true);
    timers.find((timer) => timer.ms === 1000)?.fn();
    await flush();
    expect(states.at(-1)).toBe("offline");
    FakeSocket.latest?.end(1006);
    expect(timers.some((timer) => timer.ms === 2000)).toBe(true);
  });

  it.each([[4001, "unauthorized"], [4002, "expired"]] as const)(
    "handles terminal code %i once and ignores pending fetches",
    async (code, expected) => {
      const onConnection = vi.fn();
      const onSnapshot = vi.fn();
      const unsubscribe = vi.fn();
      const handle = startRoomSocket({
        url: "ws://127.0.0.1/ws",
        code: "2345",
        token: "secret",
        roomId: ROOM_ID,
        viewerId: VIEWER_ID,
        fetchRoom: async () => room(3),
        onSnapshot,
        onPresence: () => undefined,
        onConnection,
        WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
        subscribeVisible: () => unsubscribe,
      });
      handle.resync();
      FakeSocket.latest?.end(code);
      await flush();
      handle.stop();
      expect(onConnection).toHaveBeenLastCalledWith(expected);
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(onSnapshot).not.toHaveBeenCalled();
    },
  );

  it("stops polling after an unauthorized resync", async () => {
    const states: string[] = [];
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const handle = startRoomSocket({
      url: "ws://127.0.0.1/ws",
      code: "2345",
      token: "secret",
      roomId: ROOM_ID,
      viewerId: VIEWER_ID,
      fetchRoom: async () => {
        throw new ApiError(401, "INVALID_SESSION", false, "Your seat is no longer valid.");
      },
      onSnapshot: () => undefined,
      onPresence: () => undefined,
      onConnection: (state) => states.push(state),
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
      setTimeoutFn: (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length;
      },
      clearTimeoutFn: () => undefined,
      visibility: () => "visible",
      subscribeVisible: () => () => undefined,
    });
    await flush();
    FakeSocket.latest?.end(1006);
    const poll = timers.find((timer) => timer.ms === 5000);
    poll?.fn();
    await flush();
    expect(states.at(-1)).toBe("unauthorized");
    handle.stop();
    handle.stop();
  });
});
