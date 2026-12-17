import { wsServerMessageSchema, type RoomSnapshot } from "@split-the-g/shared";
import { ApiError } from "./api-client";

type ServerFrame = ReturnType<typeof wsServerMessageSchema.parse>;
export type PresenceMessage = Extract<ServerFrame, { type: "presence" }>;

export type ConnectionState = "connecting" | "online" | "offline" | "unauthorized" | "expired";

export function roomReadFailure(error: unknown): "unauthorized" | "expired" | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 401 || error.code === "INVALID_SESSION") return "unauthorized";
  // The expiry sweep deletes the room, so a subsequent room GET returns NOT_FOUND.
  if (error.status === 410 || error.code === "ROOM_EXPIRED" || error.code === "NOT_FOUND") return "expired";
  return null;
}

const BACKOFF_MS = [1000, 2000, 4000, 8000, 10000];

export type SocketDeps = {
  url: string;
  code: string;
  token: string;
  roomId: string;
  viewerId: string;
  fetchRoom: () => Promise<RoomSnapshot>;
  onSnapshot: (snapshot: RoomSnapshot) => void;
  onPresence: (presence: PresenceMessage) => void;
  onConnection: (state: ConnectionState) => void;
  WebSocketImpl?: typeof WebSocket;
  setTimeoutFn?: (fn: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
  random?: () => number;
  visibility?: () => DocumentVisibilityState;
  subscribeVisible?: (listener: () => void) => () => void;
};

export type RoomSocket = {
  resync: () => void;
  stop: () => void;
};

export function socketUrl(location: Location = window.location): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/ws`;
}

export function startRoomSocket(deps: SocketDeps): RoomSocket {
  const WS = deps.WebSocketImpl ?? WebSocket;
  const schedule = deps.setTimeoutFn ?? ((fn, ms) => window.setTimeout(fn, ms));
  const cancel = deps.clearTimeoutFn ?? ((id) => window.clearTimeout(id));
  const random = deps.random ?? Math.random;
  const visibility = deps.visibility ?? (() => document.visibilityState);
  let stopped = false;
  let socketLive = false;
  let attempt = 0;
  let lastVersion = -1;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let pollTimer: number | null = null;

  const clearRetry = () => {
    if (retryTimer !== null) cancel(retryTimer);
    retryTimer = null;
  };
  const clearPoll = () => {
    if (pollTimer !== null) cancel(pollTimer);
    pollTimer = null;
  };

  const acceptSnapshot = (snapshot: RoomSnapshot) => {
    if (stopped) return;
    if (snapshot.id !== deps.roomId || snapshot.viewerId !== deps.viewerId) return;
    if (snapshot.version < lastVersion) return;
    lastVersion = snapshot.version;
    deps.onSnapshot(snapshot);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearRetry();
    clearPoll();
    removeVisible();
    socket?.close();
    socket = null;
  };

  const failAuth = (state: "unauthorized" | "expired") => {
    if (stopped) return;
    stop();
    deps.onConnection(state);
  };

  const handlePollError = (error: unknown) => {
    const failure = roomReadFailure(error);
    if (failure) failAuth(failure);
  };

  const poll = () => {
    if (stopped || pollTimer !== null) return;
    pollTimer = schedule(() => {
      pollTimer = null;
      if (stopped) return;
      if (visibility() === "hidden") {
        poll();
        return;
      }
      void deps.fetchRoom().then(acceptSnapshot).catch(handlePollError).finally(() => {
        if (!stopped && !socketLive) poll();
      });
    }, 5000);
  };

  const connect = () => {
    if (stopped) return;
    socketLive = false;
    if (attempt === 0) deps.onConnection("connecting");
    const next = new WS(deps.url);
    socket = next;
    next.onopen = () => {
      if (stopped || socket !== next) return;
      next.send(JSON.stringify({ type: "auth", code: deps.code, token: deps.token }));
    };
    next.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || event.data.length > 262_144) return;
      let message: unknown;
      try {
        message = JSON.parse(event.data) as unknown;
      } catch {
        return;
      }
      const parsed = wsServerMessageSchema.safeParse(message);
      if (!parsed.success || socket !== next) return;
      if (parsed.data.type === "room_snapshot") {
        const before = lastVersion;
        acceptSnapshot(parsed.data.payload);
        if (
          parsed.data.payload.id === deps.roomId &&
          parsed.data.payload.viewerId === deps.viewerId &&
          parsed.data.payload.version >= before
        ) {
          socketLive = true;
          attempt = 0;
          clearPoll();
          deps.onConnection("online");
        }
      } else if (parsed.data.roomId === deps.roomId) {
        deps.onPresence(parsed.data);
      }
    };
    next.onerror = () => {
      /* close carries the reconnect */
    };
    next.onclose = (event: CloseEvent) => {
      if (socket === next) socket = null;
      if (stopped) return;
      // 1008 also covers slow sockets and missed heartbeats, not a revoked seat.
      if (event.code === 4001) {
        failAuth("unauthorized");
        return;
      }
      if (event.code === 4002) {
        failAuth("expired");
        return;
      }
      socketLive = false;
      deps.onConnection("offline");
      poll();
      const base = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 10000;
      attempt += 1;
      const factor = 0.8 + random() * 0.4;
      const wait = Math.min(10_000, Math.round(base * factor));
      clearRetry();
      retryTimer = schedule(connect, wait);
    };
  };

  const resync = () => {
    if (stopped) return;
    if (socketLive && socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "resync" }));
    }
    void deps.fetchRoom().then(acceptSnapshot).catch(handlePollError);
  };

  const removeVisible = deps.subscribeVisible?.(() => {
    if (visibility() === "visible") resync();
  }) ?? subscribeDocumentVisible(resync);

  connect();

  return { resync, stop };
}

function subscribeDocumentVisible(onVisible: () => void): () => void {
  const listener = () => {
    if (document.visibilityState === "visible") onVisible();
  };
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}
