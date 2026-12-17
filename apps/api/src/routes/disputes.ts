import { nudgeBodySchema, nudgeVoteBodySchema, roomCodeSchema } from "@split-the-g/shared";
import type { FastifyInstance } from "fastify";
import { assertJson, commandId, parseBody, sendMutation, tokenHash } from "../http.js";
import { CommandError } from "../services/commands.js";
import type { Runtime } from "../runtime.js";

export function registerDisputeRoutes(app: FastifyInstance, runtime: Runtime): void {
  app.post("/api/rooms/:code/rounds/:roundId/attempts/:attemptId/nudge", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const params = request.params as { code?: string; roundId: string; attemptId?: string };
    const code = roomCodeSchema.safeParse(params.code ?? "");
    if (!code.success || !params.attemptId) throw new CommandError("NOT_FOUND");
    const body = parseBody(nudgeBodySchema, request.body);
    const result = runtime.engine.nudge(
      code.data,
      tokenHash(request, "member"),
      commandId(request),
      params.roundId,
      params.attemptId,
      body.proposalIndex,
      body.nudgedLineYNorm,
    );
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/attempts/:attemptId/nudge-vote", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const params = request.params as { code?: string; roundId: string; attemptId?: string };
    const code = roomCodeSchema.safeParse(params.code ?? "");
    if (!code.success || !params.attemptId) throw new CommandError("NOT_FOUND");
    const body = parseBody(nudgeVoteBodySchema, request.body);
    const result = runtime.engine.vote(
      code.data,
      tokenHash(request, "member"),
      commandId(request),
      params.roundId,
      params.attemptId,
      body.proposalIndex,
      body.vote,
    );
    return sendMutation(runtime, reply, result);
  });
}
