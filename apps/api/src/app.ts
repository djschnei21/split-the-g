import { existsSync } from "node:fs";
import { resolve } from "node:path";
import websocket from "@fastify/websocket";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { originAllowed, socketOrigin } from "./config.js";
import { errorBody } from "./errors.js";
import { MAX_JSON_COMMAND_BYTES, MAX_WS_FRAME_BYTES, RATE_AUTH_FAIL_PER_MIN, RATE_COMMAND_PER_MIN, RATE_CREATE_PER_MIN, RATE_PREVIEW_JOIN_PER_MIN, RATE_SNAP_PER_MIN, UPLOAD_SLOTS, WS_PING_MS } from "./limits.js";
import { guestKey } from "./http.js";
import type { BuildInput, Runtime } from "./runtime.js";
import { all, get } from "./db/client.js";
import type { PlayerRow, RoomRow } from "./services/auth-token.js";
import { CommandError, cryptoRandomInt } from "./services/commands.js";
import { JobRegistry, reconcileDatabase } from "./services/expiry-job.js";
import { RoomHub, type SeatBrief } from "./services/room-hub.js";
import { RoundEngine } from "./services/round-engine.js";
import { buildSnapshot } from "./services/snapshot.js";
import { registerDisputeRoutes } from "./routes/disputes.js";
import { registerHealth } from "./routes/health.js";
import { registerRoomRoutes } from "./routes/rooms.js";
import { registerRoundRoutes } from "./routes/rounds.js";
import { registerSideBetRoutes } from "./routes/side-bets.js";
import { registerWs } from "./routes/ws.js";

declare module "fastify" {
  interface FastifyInstance {
    reconcile: () => void;
    sweepSockets: (nowMs: number) => void;
  }
}

function rateError(): Error {
  return new CommandError("RATE_LIMITED");
}

export async function buildApp(input: BuildInput): Promise<FastifyInstance> {
  const now = input.now ?? (() => Date.now());
  const jobs = new JobRegistry();
  const hub = new RoomHub();
  const slots = { held: 0 };
  const common = {
    bodyLimit: MAX_JSON_COMMAND_BYTES,
    disableRequestLogging: true,
    logger: {
      level: "warn" as const,
      redact: ["req.headers.x-session-token", "req.headers.authorization", "req.body"],
      ...(input.logSink ? { stream: input.logSink } : {}),
    },
  };
  const app = (
    input.https
      ? Fastify({ ...common, https: input.https })
      : Fastify(common)
  ) as FastifyInstance;
  const seatsOf = (roomId: string): SeatBrief[] => all<PlayerRow>(input.sqlite, "SELECT * FROM players WHERE room_id = ?", roomId)
    .map((player) => ({ id: player.id, joinedAt: player.joined_at, isActive: player.is_active === 1 }));
  const sync = (roomId: string, broadcast: boolean): void => {
    try {
      const room = get<RoomRow>(input.sqlite, "SELECT * FROM rooms WHERE id = ?", roomId);
      if (!room?.host_player_id) return;
      const seats = seatsOf(roomId);
      hub.sync(room.id, room.host_player_id, seats, now());
      if (broadcast) hub.publish(room.id, (viewerId) => buildSnapshot(input.sqlite, room.id, viewerId, now()));
    } catch {
      // A socket can close after the database has already shut down.
    }
  };
  const runtime: Runtime = {
    sqlite: input.sqlite,
    config: input.config,
    now,
    fetchImpl: input.fetchImpl ?? fetch,
    jobs,
    hub,
    engine: new RoundEngine({
      sqlite: input.sqlite,
      now,
      randomInt: input.randomInt ?? cryptoRandomInt,
      jobs,
      isConnected: (playerId) => hub.isOnline(playerId),
      offlineSince: (roomId) => hub.offlineFor(roomId),
      afterLedgerInsert: input.afterLedgerInsert,
    }),
    changed: (roomId) => sync(roomId, true),
    presence: (roomId) => sync(roomId, false),
    seats: seatsOf,
    reconcile: () => undefined,
    slots: {
      tryAcquire: () => {
        if (slots.held >= UPLOAD_SLOTS) return false;
        slots.held += 1;
        return true;
      },
      release: () => {
        slots.held = Math.max(0, slots.held - 1);
      },
    },
    guards: undefined as unknown as Runtime["guards"],
  };
  const reconcile = (): void => {
    const result = reconcileDatabase(input.sqlite, now(), jobs);
    for (const id of result.expired) hub.closeRoom(id, 4002);
    const rooms = all<{ id: string }>(input.sqlite, "SELECT id FROM rooms");
    for (const room of rooms) sync(room.id, result.changed.includes(room.id));
  };
  runtime.reconcile = reconcile;
  app.decorate("reconcile", reconcile);
  app.decorate("sweepSockets", (nowMs: number) => hub.sweep(nowMs));

  await app.register(websocket, { options: { maxPayload: MAX_WS_FRAME_BYTES, perMessageDeflate: false } });
  await app.register(rateLimit, {
    global: false,
    addHeaders: {
      "x-ratelimit-limit": false,
      "x-ratelimit-remaining": false,
      "x-ratelimit-reset": false,
      "retry-after": true,
    },
    errorResponseBuilder: () => rateError(),
  });
  const authFail = app.createRateLimit({
    max: RATE_AUTH_FAIL_PER_MIN,
    timeWindow: 60_000,
  });
  runtime.guards = {
    create: app.rateLimit({ max: RATE_CREATE_PER_MIN, timeWindow: 60_000, keyGenerator: (request) => request.ip }),
    discover: app.rateLimit({ max: RATE_PREVIEW_JOIN_PER_MIN, timeWindow: 60_000, keyGenerator: (request) => request.ip }),
    command: app.rateLimit({ max: RATE_COMMAND_PER_MIN, timeWindow: 60_000, keyGenerator: guestKey }),
    snap: app.rateLimit({ max: RATE_SNAP_PER_MIN, timeWindow: 60_000, keyGenerator: guestKey }),
  };

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0] ?? request.url;
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Content-Security-Policy", `default-src 'self'; connect-src 'self' ${socketOrigin(input.config)}; img-src 'self' data:; style-src 'self'; script-src 'self'`);
    reply.header("Permissions-Policy", "camera=(self)");
    if (path.startsWith("/api")) reply.header("Cache-Control", "no-store");
    if (path === "/ws" && !originAllowed(typeof request.headers.origin === "string" ? request.headers.origin : undefined, input.config)) {
      throw new CommandError("FORBIDDEN");
    }
    if (path.startsWith("/api")) reconcile();
  });

  app.setErrorHandler(async (err: unknown, request, reply) => {
    const status = typeof err === "object" && err !== null && "statusCode" in err && typeof err.statusCode === "number" ? err.statusCode : 500;
    request.log.warn({ statusCode: status });
    if (err instanceof CommandError && err.code === "INVALID_SESSION") {
      const limit = await authFail(request);
      if (!limit.isAllowed && limit.isExceeded) {
        reply.header("retry-after", String(limit.ttlInSeconds));
        return reply.code(429).send(errorBody("RATE_LIMITED"));
      }
    }
    if (err instanceof CommandError) return reply.code(err.status).send(errorBody(err.code));
    if (status === 429) return reply.code(429).send(errorBody("RATE_LIMITED"));
    const snap = request.url.includes("-snap");
    if (status === 413 || status === 415) return reply.code(status).send(errorBody(snap ? "INVALID_IMAGE" : "MALFORMED"));
    if (status >= 500) return reply.code(503).send(errorBody("UNAVAILABLE"));
    return reply.code(400).send(errorBody("MALFORMED"));
  });

  registerHealth(app, runtime);
  registerRoomRoutes(app, runtime);
  await registerRoundRoutes(app, runtime);
  registerSideBetRoutes(app, runtime);
  registerDisputeRoutes(app, runtime);
  registerWs(app, runtime);

  if (input.config.webDist && existsSync(input.config.webDist)) {
    const root = resolve(input.config.webDist);
    await app.register(fastifyStatic, { root, wildcard: false });
    // Static registration already serves index.html at the root.
    const index = (_request: unknown, reply: { sendFile: (file: string) => unknown }) => reply.sendFile("index.html");
    app.get("/join/:code", index);
    app.get("/room/:code", index);
  }

  const ping = setInterval(() => {
    hub.ping();
    hub.sweep(Date.now());
  }, WS_PING_MS);
  const tick = setInterval(() => reconcile(), 1000);
  ping.unref();
  tick.unref();
  app.addHook("onClose", async () => {
    clearInterval(ping);
    clearInterval(tick);
  });
  reconcile();
  await app.ready();
  return app;
}
