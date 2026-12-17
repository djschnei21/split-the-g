import { wsClientMessageSchema } from "@split-the-g/shared";
import type { FastifyInstance } from "fastify";
import type { RawData, WebSocket } from "ws";
import { MAX_WS_FRAME_BYTES, WS_AUTH_TIMEOUT_MS } from "../limits.js";
import { CommandError, hashToken } from "../services/commands.js";
import { requireMember } from "../services/auth-token.js";
import { buildSnapshot } from "../services/snapshot.js";
import type { Conn } from "../services/room-hub.js";
import type { Runtime } from "../runtime.js";

function frameText(data: RawData, isBinary: boolean): string | undefined {
  if (isBinary) return undefined;
  const buffer = Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
  if (buffer.byteLength > MAX_WS_FRAME_BYTES) return undefined;
  return buffer.toString("utf8");
}

export function registerWs(app: FastifyInstance, runtime: Runtime): void {
  app.get("/ws", { websocket: true }, (socket: WebSocket, _request) => {
    let authed = false;
    let conn: Conn | undefined;
    const timer = setTimeout(() => {
      if (!authed) socket.close(1008);
    }, WS_AUTH_TIMEOUT_MS);
    timer.unref();
    socket.on("error", () => {
      socket.close(1008);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      if (!conn) return;
      runtime.hub.remove(conn);
      runtime.presence(conn.roomId);
      conn = undefined;
    });
    socket.on("message", (data, isBinary) => {
      const text = frameText(data, isBinary);
      if (text === undefined) {
        socket.close(1008);
        return;
      }
      let json: unknown;
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        socket.close(1008);
        return;
      }
      const parsed = wsClientMessageSchema.safeParse(json);
      if (!parsed.success) {
        socket.close(1008);
        return;
      }
      if (!authed) {
        if (parsed.data.type !== "auth") {
          socket.close(1008);
          return;
        }
        try {
          runtime.reconcile();
          const hash = hashToken(parsed.data.token);
          if (!hash) {
            socket.close(4001);
            return;
          }
          const found = requireMember(runtime.sqlite, parsed.data.code, hash, runtime.now());
          if (!found.room.host_player_id) {
            socket.close(1008);
            return;
          }
          authed = true;
          clearTimeout(timer);
          conn = { socket, roomId: found.room.id, playerId: found.player.id, lastPong: Date.now() };
          runtime.hub.add(conn);
          socket.send(JSON.stringify({
            type: "room_snapshot",
            payload: buildSnapshot(runtime.sqlite, found.room.id, found.player.id, runtime.now()),
          }));
          runtime.presence(found.room.id);
          runtime.hub.sendPresenceTo(conn, runtime.seats(found.room.id), runtime.now());
        } catch (err) {
          if (err instanceof CommandError && err.code === "ROOM_EXPIRED") socket.close(4002);
          else if (err instanceof CommandError && err.code === "INVALID_SESSION") socket.close(4001);
          else socket.close(1008);
        }
        return;
      }
      if (parsed.data.type !== "resync" || !conn) {
        socket.close(1008);
        return;
      }
      try {
        runtime.reconcile();
        socket.send(JSON.stringify({
          type: "room_snapshot",
          payload: buildSnapshot(runtime.sqlite, conn.roomId, conn.playerId, runtime.now()),
        }));
      } catch {
        socket.close(1008);
      }
    });
  });
}
