import { cancelRoundBodySchema, computeSplitScore, lockWagerBodySchema, MAX_IMAGE_BYTES, scoreInputsFromGlassTarget, ScoringError, setTargetBodySchema, settleBodySchema, startDrinkBodySchema, startRoundBodySchema } from "@split-the-g/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { UPLOAD_READ_TIMEOUT_MS } from "../limits.js";
import { assertJson, commandId, parseBody, sendMutation, tokenHash } from "../http.js";
import { roomCodeSchema } from "@split-the-g/shared";
import { CommandError } from "../services/commands.js";
import { postCv } from "../services/cv-client.js";
import type { SnapJob } from "../services/expiry-job.js";
import { inspectJpeg } from "../services/jpeg.js";
import { buildSnapshot } from "../services/snapshot.js";
import type { Runtime } from "../runtime.js";

function codeOnly(request: FastifyRequest): string {
  const params = request.params as { code?: string };
  const code = roomCodeSchema.safeParse(params.code ?? "");
  if (!code.success) throw new CommandError("NOT_FOUND");
  return code.data;
}

function ids(request: FastifyRequest): { code: string; roundId: string } {
  const params = request.params as { code?: string; roundId?: string };
  const code = roomCodeSchema.safeParse(params.code ?? "");
  if (!code.success || !params.roundId) throw new CommandError("NOT_FOUND");
  return { code: code.data, roundId: params.roundId };
}

export async function registerRoundRoutes(app: FastifyInstance, runtime: Runtime): Promise<void> {
  app.post("/api/rooms/:code/rounds", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(startRoundBodySchema, request.body);
    const result = runtime.engine.startRound(codeOnly(request), tokenHash(request, "member"), commandId(request), body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/target", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(setTargetBodySchema, request.body);
    const { code, roundId } = ids(request);
    const result = runtime.engine.setTarget(code, tokenHash(request, "member"), commandId(request), roundId, body.glassT);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/lock-wager", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    parseBody(lockWagerBodySchema, request.body);
    const { code, roundId } = ids(request);
    const result = runtime.engine.lockWager(code, tokenHash(request, "member"), commandId(request), roundId);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/start-drink", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(startDrinkBodySchema, request.body);
    const { code, roundId } = ids(request);
    const result = runtime.engine.startDrink(code, tokenHash(request, "member"), commandId(request), roundId, body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/settle", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(settleBodySchema, request.body);
    const { code, roundId } = ids(request);
    const result = runtime.engine.settle(code, tokenHash(request, "member"), commandId(request), roundId, body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });

  app.post("/api/rooms/:code/rounds/:roundId/cancel", { onRequest: runtime.guards.command }, async (request, reply) => {
    assertJson(request);
    const body = parseBody(cancelRoundBodySchema, request.body);
    const { code, roundId } = ids(request);
    const result = runtime.engine.cancelRound(code, tokenHash(request, "member"), commandId(request), roundId, body.expectedVersion);
    return sendMutation(runtime, reply, result);
  });

  await app.register(async (snap) => {
    snap.addContentTypeParser("image/jpeg", { parseAs: "buffer", bodyLimit: MAX_IMAGE_BYTES }, (_request, body, done) => {
      done(null, body);
    });
    snap.addHook("onRequest", runtime.guards.snap);
    snap.addHook("onRequest", async (request, reply) => {
      const encoding = request.headers["content-encoding"];
      if (encoding !== undefined && encoding !== "identity") throw new CommandError("INVALID_IMAGE");
      if (request.headers["content-type"]?.toLowerCase() !== "image/jpeg") throw new CommandError("INVALID_IMAGE", 415);
      if (!runtime.slots.tryAcquire()) throw new CommandError("UNAVAILABLE");
      if (typeof request.raw.setTimeout === "function") request.raw.setTimeout(UPLOAD_READ_TIMEOUT_MS);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        runtime.slots.release();
      };
      reply.raw.on("finish", release);
      reply.raw.on("close", release);
    });

    snap.post("/api/rooms/:code/rounds/:roundId/before-snap", { bodyLimit: MAX_IMAGE_BYTES }, async (request, reply) => {
      const body = request.body as Buffer;
      let job: SnapJob | undefined;
      try {
        const { code, roundId } = ids(request);
        const hash = tokenHash(request, "member");
        const id = commandId(request);
        inspectJpeg(body);
        const admission = runtime.engine.admitSnap(code, hash, id, roundId, "before");
        if (admission.kind === "replay") {
          return reply.code(200).send({ room: buildSnapshot(runtime.sqlite, admission.roomId, admission.playerId, runtime.now()) });
        }
        job = admission.job;
        const outcome = await postCv({
          fetchImpl: runtime.fetchImpl,
          baseUrl: runtime.config.cvServiceUrl,
          path: "/v1/verify-before",
          variant: admission.variant,
          body,
        });
        if (!outcome.ok) throw new CommandError(outcome.code, outcome.code === "INVALID_IMAGE" ? 400 : undefined);
        if (outcome.kind !== "before") throw new CommandError("CV_UNAVAILABLE");
        const placement = outcome.placement;
        const glassT = placement
          ? (placement.suggestedY - placement.glassTop) / (placement.glassBottom - placement.glassTop)
          : null;
        const result = runtime.engine.completeBefore(code, hash, id, job, outcome.isGuinness00, glassT);
        return sendMutation(runtime, reply, result, placement ? { placement } : undefined);
      } finally {
        body.fill(0);
        if (job) {
          runtime.jobs.release(job);
          const roomId = runtime.engine.closeSnaps(job.roundId);
          if (roomId) runtime.changed(roomId);
        }
      }
    });

    snap.post("/api/rooms/:code/rounds/:roundId/after-snap", { bodyLimit: MAX_IMAGE_BYTES }, async (request, reply) => {
      const body = request.body as Buffer;
      let job: SnapJob | undefined;
      try {
        const { code, roundId } = ids(request);
        const hash = tokenHash(request, "member");
        const id = commandId(request);
        inspectJpeg(body);
        const admission = runtime.engine.admitSnap(code, hash, id, roundId, "after");
        if (admission.kind === "replay") {
          return reply.code(200).send({ room: buildSnapshot(runtime.sqlite, admission.roomId, admission.playerId, runtime.now()) });
        }
        job = admission.job;
        const outcome = await postCv({
          fetchImpl: runtime.fetchImpl,
          baseUrl: runtime.config.cvServiceUrl,
          path: "/v1/score-after",
          variant: admission.variant,
          body,
        });
        if (!outcome.ok) throw new CommandError(outcome.code, outcome.code === "INVALID_IMAGE" ? 400 : undefined);
        if (outcome.kind !== "after") throw new CommandError("CV_UNAVAILABLE");
        let inputs = outcome.inputs;
        let scoreQ = outcome.scoreQ;
        if (admission.targetGlassT != null) {
          try {
            inputs = scoreInputsFromGlassTarget(
              outcome.glassTop,
              outcome.glassBottom,
              outcome.detectedY,
              admission.targetGlassT,
            );
            scoreQ = computeSplitScore(inputs).scoreQ;
          } catch (err) {
            if (err instanceof ScoringError) throw new CommandError(err.reasonCode);
            throw new CommandError("CV_UNAVAILABLE");
          }
        }
        const result = runtime.engine.completeAfter(code, hash, id, job, {
          scoreQ,
          targetY: inputs.targetY,
          gHeight: inputs.gHeight,
          detectedY: inputs.detectedY,
          nudgeMinY: inputs.nudgeMinY,
          nudgeMaxY: inputs.nudgeMaxY,
        });
        return sendMutation(runtime, reply, result);
      } finally {
        body.fill(0);
        if (job) {
          runtime.jobs.release(job);
          const roomId = runtime.engine.closeSnaps(job.roundId);
          if (roomId) runtime.changed(roomId);
        }
      }
    });
  });
}
