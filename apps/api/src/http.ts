import type { FastifyReply, FastifyRequest } from "fastify";
import { CommandError, hashToken, normalizeCommandId } from "./services/commands.js";
import type { Mutation } from "./services/round-engine.js";
import { buildSnapshot } from "./services/snapshot.js";
import type { Runtime } from "./runtime.js";

type Parser<T> = { safeParse: (data: unknown) => { success: true; data: T } | { success: false } };

export function assertJson(request: FastifyRequest): void {
  const type = request.headers["content-type"];
  if (typeof type !== "string" || !type.toLowerCase().startsWith("application/json")) {
    throw new CommandError("MALFORMED");
  }
}

export function commandId(request: FastifyRequest): string {
  const raw = request.headers["idempotency-key"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return normalizeCommandId(value);
}

export function tokenHash(request: FastifyRequest, mode: "new" | "member"): string {
  const raw = request.headers["x-session-token"];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (typeof token !== "string") throw new CommandError(mode === "new" ? "MALFORMED" : "INVALID_SESSION");
  const hash = hashToken(token);
  if (!hash) throw new CommandError(mode === "new" ? "MALFORMED" : "INVALID_SESSION");
  return hash;
}

export function parseBody<T>(schema: Parser<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new CommandError("MALFORMED");
  return parsed.data;
}

export function guestKey(request: FastifyRequest): string {
  const raw = request.headers["x-session-token"];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (typeof token === "string") {
    const hash = hashToken(token);
    if (hash) return hash;
  }
  return request.ip;
}

export function sendMutation(
  runtime: Runtime,
  reply: FastifyReply,
  result: Mutation,
  extra?: Record<string, unknown>,
): FastifyReply {
  if (result.kind === "left") {
    runtime.hub.closePlayer(result.playerId, 4001);
    runtime.changed(result.roomId);
    return reply.code(200).send({ left: true });
  }
  if (result.noteHost) runtime.hub.noteCreated(result.roomId, result.playerId, runtime.now());
  if (result.closePlayerId) runtime.hub.closePlayer(result.closePlayerId, 4001);
  const room = buildSnapshot(runtime.sqlite, result.roomId, result.playerId, runtime.now());
  if (!result.replay) runtime.changed(result.roomId);
  return reply.code(result.status).send(extra ? { room, ...extra } : { room });
}
