import { sideBetBodySchema, sideBetRespondBodySchema } from "@split-the-g/shared";
import type { FastifyInstance } from "fastify";
import { assertJson, commandId, parseBody, sendMutation, tokenHash } from "../http.js";
import { roomCodeSchema } from "@split-the-g/shared";
import { CommandError } from "../services/commands.js";
import type { Runtime } from "../runtime.js";

export function registerSideBetRoutes(app: FastifyInstance, runtime: Runtime): void {
  app.post("/api/rooms/:code/rounds/:roundId/side-bets", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const params = request.params as { code?: string; roundId?: string };
    const code = roomCodeSchema.safeParse(params.code ?? "");
    if (!code.success || !params.roundId) throw new CommandError("NOT_FOUND");
    const body = parseBody(sideBetBodySchema, request.body);
    const result = runtime.engine.proposeBet(code.data, tokenHash(request, "member"), commandId(request), params.roundId, body);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/side-bets/:betId/respond", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const params = request.params as { code?: string; roundId?: string; betId?: string };
    const code = roomCodeSchema.safeParse(params.code ?? "");
    if (!code.success || !params.roundId || !params.betId) throw new CommandError("NOT_FOUND");
    const body = parseBody(sideBetRespondBodySchema, request.body);
    const result = runtime.engine.respondBet(code.data, tokenHash(request, "member"), commandId(request), params.roundId, params.betId, body.action);
    return sendMutation(runtime, reply, result);
  });
}
