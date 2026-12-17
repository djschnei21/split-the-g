import type { FastifyInstance } from "fastify";
import { healthResponseSchema } from "@split-the-g/shared";
import { errorBody } from "../errors.js";
import { checkCv } from "../services/cv-client.js";
import { CommandError } from "../services/commands.js";
import type { Runtime } from "../runtime.js";

export function registerHealth(app: FastifyInstance, runtime: Runtime): void {
  app.get("/api/health", async (_request, reply) => {
    const backend = await checkCv(runtime.fetchImpl, runtime.config.cvServiceUrl, runtime.config.cvBackend);
    if (!backend) throw new CommandError("CV_UNAVAILABLE");
    const body = healthResponseSchema.parse({ ok: true, cvHealthy: true, cvBackend: backend });
    return reply.send(body);
  });
}
