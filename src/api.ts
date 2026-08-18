import { io, type Socket } from "socket.io-client";
import type { RoomPublic, ScoreMeta, WagerUnit } from "../shared/types.ts";

const SESSION_KEY = "split-the-g:session";

export type Session = { playerId: string; code: string; name: string };

export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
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
  info: () => api<{ lanOrigins: string[]; mockPayments: boolean }>("/api/info"),
  create: (name: string) =>
    api<{ playerId: string; room: RoomPublic }>("/api/rooms", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  get: (code: string) => api<RoomPublic>(`/api/rooms/${code}`),
  join: (code: string, name: string, playerId?: string) =>
    api<{ playerId: string; room: RoomPublic }>(`/api/rooms/${code}/join`, {
      method: "POST",
      body: JSON.stringify({ name, playerId }),
    }),
  wager: (code: string, playerId: string, amount: number, unit: WagerUnit) =>
    api<RoomPublic>(`/api/rooms/${code}/wager`, {
      method: "POST",
      body: JSON.stringify({ playerId, amount, unit }),
    }),
  agree: (code: string, playerId: string) =>
    api<RoomPublic>(`/api/rooms/${code}/agree`, {
      method: "POST",
      body: JSON.stringify({ playerId }),
    }),
  decline: (code: string, playerId: string) =>
    api<{ left: boolean; room: RoomPublic | null }>(`/api/rooms/${code}/decline`, {
      method: "POST",
      body: JSON.stringify({ playerId }),
    }),
  leave: (code: string, playerId: string) =>
    api<{ left: boolean; room: RoomPublic | null }>(`/api/rooms/${code}/leave`, {
      method: "POST",
      body: JSON.stringify({ playerId }),
    }),
  score: (code: string, playerId: string, score: number, meta: ScoreMeta) =>
    api<RoomPublic>(`/api/rooms/${code}/score`, {
      method: "POST",
      body: JSON.stringify({ playerId, score, meta }),
    }),
  callTime: (code: string, playerId: string) =>
    api<RoomPublic>(`/api/rooms/${code}/call-time`, {
      method: "POST",
      body: JSON.stringify({ playerId }),
    }),
  again: (code: string, playerId: string) =>
    api<RoomPublic>(`/api/rooms/${code}/again`, {
      method: "POST",
      body: JSON.stringify({ playerId }),
    }),
};

let socket: Socket | null = null;

export function bindRoom(
  code: string,
  playerId: string,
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
  const bind = () => socket?.emit("bind", { code, playerId });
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
