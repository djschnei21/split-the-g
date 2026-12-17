import {
  claimHostBodySchema,
  createRoomBodySchema,
  hostTransferBodySchema,
  joinBodySchema,
  membershipBodySchema,
  roomCodeSchema,
  settingsPatchSchema,
} from "@split-the-g/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { assertJson, commandId, parseBody, sendMutation, tokenHash } from "../http.js";
import { CommandError } from "../services/commands.js";
import { requireMember } from "../services/auth-token.js";
import { buildSnapshot, previewRoom } from "../services/snapshot.js";
import type { Runtime } from "../runtime.js";

function codeOf(request: FastifyRequest): string {
  const params = request.params as { code?: string };
  const parsed = roomCodeSchema.safeParse(params.code ?? "");
  if (!parsed.success) throw new CommandError("NOT_FOUND");
  return parsed.data;
}

export function registerRoomRoutes(app: FastifyInstance, runtime: Runtime): void {
  app.post("/api/rooms", { onRequest: runtime.guards.create }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(createRoomBodySchema, request.body);
    const result = runtime.engine.createRoom(tokenHash(request, "new"), commandId(request), body);
    return sendMutation(runtime, reply, result);
  });

  app.get("/api/rooms/:code/preview", { onRequest: runtime.guards.discover }, async (request, reply) => {
    return reply.send(previewRoom(runtime.sqlite, codeOf(request), runtime.now()));
  });

  app.post("/api/rooms/:code/join", { onRequest: runtime.guards.discover }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(joinBodySchema, request.body);
    const result = runtime.engine.joinRoom(codeOf(request), tokenHash(request, "new"), commandId(request), body);
    return sendMutation(runtime, reply, result);
  });

  app.get("/api/rooms/:code", { onRequest: runtime.guards.command }, async (request, reply) => {
    const code = codeOf(request);
    const hash = tokenHash(request, "member");
    const { room, player } = requireMember(runtime.sqlite, code, hash, runtime.now());
    return reply.send({ room: buildSnapshot(runtime.sqlite, room.id, player.id, runtime.now()) });
  });

  app.patch("/api/rooms/:code/settings", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(settingsPatchSchema, request.body);
    const result = runtime.engine.patchSettings(codeOf(request), tokenHash(request, "member"), commandId(request), body);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/host-transfer", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(hostTransferBodySchema, request.body);
    const result = runtime.engine.transferHost(codeOf(request), tokenHash(request, "member"), commandId(request), body.expectedVersion, body.newHostPlayerId);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/claim-host", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(claimHostBodySchema, request.body);
    const result = runtime.engine.claimHost(codeOf(request), tokenHash(request, "member"), commandId(request), body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/players/:playerId/kick", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(membershipBodySchema, request.body);
    const params = request.params as { playerId: string };
    const result = runtime.engine.kick(codeOf(request), tokenHash(request, "member"), commandId(request), params.playerId, body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/leave", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(membershipBodySchema, request.body);
    const result = runtime.engine.leave(codeOf(request), tokenHash(request, "member"), commandId(request), body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });
}
