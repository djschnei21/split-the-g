import { io, type Socket } from "socket.io-client";
import type { JoinResult, RoomPublic, ScoreMeta, WagerUnit } from "../shared/types.ts";

const SESSION_KEY = "split-the-g:session";

export type Session = { playerId: string; token: string; code: string; name: string };

export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Session>) : null;
    if (!parsed?.playerId || !parsed.token || !parsed.code) return null;
    return parsed as Session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

/** QR and typed-join links always use this page's origin — the hosted HTTPS app in production. */
export function joinUrl(code: string) {
  return `${window.location.origin}/join/${code.toUpperCase()}`;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

export const client = {
  info: () => api<{ mockPayments: boolean; publicJoin: boolean }>("/api/info"),
  create: (name: string) =>
    api<JoinResult>("/api/rooms", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  get: (code: string) => api<RoomPublic>(`/api/rooms/${code}`),
  join: (code: string, name: string, token?: string) =>
    api<JoinResult>(`/api/rooms/${code}/join`, {
      method: "POST",
      body: JSON.stringify({ name, token }),
    }),
  wager: (code: string, token: string, amount: number, unit: WagerUnit) =>
    api<RoomPublic>(`/api/rooms/${code}/wager`, {
      method: "POST",
      body: JSON.stringify({ token, amount, unit }),
    }),
  agree: (code: string, token: string) =>
    api<RoomPublic>(`/api/rooms/${code}/agree`, {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  decline: (code: string, token: string) =>
    api<{ left: boolean; room: RoomPublic | null }>(`/api/rooms/${code}/decline`, {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  leave: (code: string, token: string) =>
    api<{ left: boolean; room: RoomPublic | null }>(`/api/rooms/${code}/leave`, {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  score: (code: string, token: string, score: number, meta: ScoreMeta) =>
    api<RoomPublic>(`/api/rooms/${code}/score`, {
      method: "POST",
      body: JSON.stringify({ token, score, meta }),
    }),
  callTime: (code: string, token: string) =>
    api<RoomPublic>(`/api/rooms/${code}/call-time`, {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  again: (code: string, token: string) =>
    api<RoomPublic>(`/api/rooms/${code}/again`, {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
};

let socket: Socket | null = null;

export function bindRoom(
  code: string,
  token: string,
  onRoom: (room: RoomPublic) => void,
) {
  if (!socket) {
    socket = io({
      path: "/socket.io",
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 5000,
    });
  }
  socket.off("room");
  socket.on("room", onRoom);
  const bind = () => socket?.emit("bind", { code, token });
  socket.on("connect", bind);
  bind();

  const poll = window.setInterval(() => {
    client.get(code).then(onRoom).catch(() => {});
  }, 2500);

  return () => {
    window.clearInterval(poll);
    socket?.off("room", onRoom);
    socket?.off("connect", bind);
  };
}
