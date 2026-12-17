import type { RoomSnapshot } from "@split-the-g/shared";
import type { WebSocket } from "ws";
import { HOST_CLAIM_DELAY_MS, WS_PONG_TIMEOUT_MS } from "../limits.js";

export type SeatBrief = { id: string; joinedAt: number; isActive: boolean };

type Conn = {
  socket: WebSocket;
  roomId: string;
  playerId: string;
  lastPong: number;
};

const SLOW_BYTES = 256 * 1024;

export class RoomHub {
  private rooms = new Map<string, Set<Conn>>();
  private byPlayer = new Map<string, Set<Conn>>();
  private offlineSince = new Map<string, number>();
  private offers = new Map<string, { playerId: string; claimAt: number } | null>();
  private hosts = new Map<string, string>();
  private presenceJson = new Map<string, string>();

  add(conn: Conn): void {
    let room = this.rooms.get(conn.roomId);
    if (!room) {
      room = new Set();
      this.rooms.set(conn.roomId, room);
    }
    room.add(conn);
    let mine = this.byPlayer.get(conn.playerId);
    if (!mine) {
      mine = new Set();
      this.byPlayer.set(conn.playerId, mine);
    }
    mine.add(conn);
    conn.socket.on("pong", () => {
      conn.lastPong = Date.now();
    });
  }

  remove(conn: Conn): void {
    this.rooms.get(conn.roomId)?.delete(conn);
    this.byPlayer.get(conn.playerId)?.delete(conn);
  }

  isOnline(playerId: string): boolean {
    return (this.byPlayer.get(playerId)?.size ?? 0) > 0;
  }

  closePlayer(playerId: string, code: number): void {
    for (const conn of [...(this.byPlayer.get(playerId) ?? [])]) {
      this.remove(conn);
      conn.socket.close(code);
    }
  }

  closeRoom(roomId: string, code: number): void {
    for (const conn of [...(this.rooms.get(roomId) ?? [])]) {
      this.remove(conn);
      conn.socket.close(code);
    }
    this.rooms.delete(roomId);
    this.offlineSince.delete(roomId);
    this.offers.delete(roomId);
    this.hosts.delete(roomId);
    this.presenceJson.delete(roomId);
  }

  noteCreated(roomId: string, hostId: string, now: number): void {
    this.hosts.set(roomId, hostId);
    this.offlineSince.set(roomId, now);
    this.offers.set(roomId, null);
  }

  sync(roomId: string, hostId: string, players: SeatBrief[], now: number): void {
    this.hosts.set(roomId, hostId);
    const hostOnline = this.isOnline(hostId);
    if (hostOnline) {
      this.offlineSince.delete(roomId);
      this.offers.set(roomId, null);
    } else if (!this.offlineSince.has(roomId)) {
      this.offlineSince.set(roomId, now);
    }
    const since = this.offlineSince.get(roomId);
    let offer: { playerId: string; claimAt: number } | null = null;
    if (since !== undefined && now - since >= HOST_CLAIM_DELAY_MS) {
      const candidate = players
        .filter((player) => player.isActive && player.id !== hostId && this.isOnline(player.id))
        .sort((a, b) => a.joinedAt - b.joinedAt || (a.id.toLowerCase() < b.id.toLowerCase() ? -1 : 1))[0];
      if (candidate) offer = { playerId: candidate.id, claimAt: since + HOST_CLAIM_DELAY_MS };
    }
    this.offers.set(roomId, offer);
    this.sendPresence(roomId, players, now);
  }

  claimOffer(roomId: string): { playerId: string; claimAt: number } | null {
    return this.offers.get(roomId) ?? null;
  }

  offlineFor(roomId: string): number | undefined {
    return this.offlineSince.get(roomId);
  }

  publish(roomId: string, build: (viewerId: string) => RoomSnapshot): void {
    for (const conn of [...(this.rooms.get(roomId) ?? [])]) {
      try {
        if (conn.socket.bufferedAmount > SLOW_BYTES) {
          this.remove(conn);
          conn.socket.close(1008);
          continue;
        }
        const payload = build(conn.playerId);
        conn.socket.send(JSON.stringify({ type: "room_snapshot", payload }));
      } catch {
        this.remove(conn);
        conn.socket.close(1008);
      }
    }
  }

  sendPresence(roomId: string, players: SeatBrief[], now: number): void {
    const online = players.filter((player) => this.isOnline(player.id)).map((player) => player.id);
    const offer = this.offers.get(roomId) ?? null;
    const body = {
      type: "presence",
      roomId,
      onlinePlayerIds: online,
      claimCandidateId: offer?.playerId ?? null,
      claimAt: offer?.claimAt ?? null,
      serverNow: now,
    };
    const encoded = JSON.stringify(body);
    const previous = this.presenceJson.get(roomId);
    this.presenceJson.set(roomId, encoded);
    if (previous === encoded) return;
    for (const conn of [...(this.rooms.get(roomId) ?? [])]) {
      try {
        conn.socket.send(encoded);
      } catch {
        this.remove(conn);
      }
    }
  }

  sendPresenceTo(conn: Conn, players: SeatBrief[], now: number): void {
    const online = players.filter((player) => this.isOnline(player.id)).map((player) => player.id);
    const offer = this.offers.get(conn.roomId) ?? null;
    conn.socket.send(JSON.stringify({
      type: "presence",
      roomId: conn.roomId,
      onlinePlayerIds: online,
      claimCandidateId: offer?.playerId ?? null,
      claimAt: offer?.claimAt ?? null,
      serverNow: now,
    }));
  }

  sweep(nowMs: number): void {
    for (const room of this.rooms.values()) {
      for (const conn of [...room]) {
        if (nowMs - conn.lastPong > WS_PONG_TIMEOUT_MS) {
          this.remove(conn);
          conn.socket.close(1008);
        }
      }
    }
  }

  ping(): void {
    for (const room of this.rooms.values()) {
      for (const conn of room) {
        try {
          conn.socket.ping();
        } catch {
          this.remove(conn);
        }
      }
    }
  }
}

export type { Conn };
