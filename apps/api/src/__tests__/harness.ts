import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";
import type { FastifyInstance } from "fastify";
import type { RoomSnapshot } from "@split-the-g/shared";
import WebSocket from "ws";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { migrate } from "../db/migrate.js";
import type Database from "better-sqlite3";

export const T0 = 1_700_000_000_000;

export function token(): string {
  return randomBytes(32).toString("base64url");
}

export function geometry(detectedY: number) {
  return {
    glassBox: { x1: 0.2, y1: 0.1, x2: 0.8, y2: 0.95, confidence: 0.9 },
    gBox: { x1: 0.4, y1: 0.42, x2: 0.6, y2: 0.52, confidence: 0.9 },
    barBox: { x1: 0.42, y1: 0.475, x2: 0.58, y2: 0.485, confidence: 0.9 },
    harpBox: null,
    wordmarkBox: null,
    detectedY,
  };
}

export function beforeOk() {
  return { ok: true, verified: true, isGuinness00: false, confidence: 0.9, modelVersion: "heuristic-dev" };
}

export function afterOk(detectedY: number) {
  return { ok: true, geometry: geometry(detectedY), confidence: 0.9, modelVersion: "heuristic-dev" };
}

export function makeJpeg(marker = "STGPROBE7f3a9c"): Buffer {
  const entropy = Buffer.from(marker, "ascii");
  if (entropy.includes(0xff)) throw new Error("marker contains 0xff");
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]),
    Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]),
    entropy,
    Buffer.from([0xff, 0xd9]),
  ]);
}

export function queuedCv(ys: number[]): typeof fetch {
  let next = 0;
  return async (input) => {
    const url = String(input);
    if (url.endsWith("/health")) {
      return Response.json({ ok: true, backend: "heuristic", modelVersion: "heuristic-dev" });
    }
    if (url.endsWith("/v1/verify-before")) return Response.json(beforeOk());
    const detectedY = ys[next] ?? ys.at(-1) ?? 0.48;
    if (next < ys.length) next += 1;
    return Response.json(afterOk(detectedY));
  };
}

export type Hang = { release: (body: unknown, status?: number) => void };

export function hangingCv(): { fetchImpl: typeof fetch; hang: () => Promise<Hang> } {
  const waiters: Array<(hang: Hang) => void> = [];
  const ready: Hang[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/health")) {
      return Response.json({ ok: true, backend: "heuristic", modelVersion: "heuristic-dev" });
    }
    return new Promise<Response>((resolve) => {
      const hang: Hang = {
        release: (body, status = 200) => resolve(Response.json(body, { status })),
      };
      const waiter = waiters.shift();
      if (waiter) waiter(hang);
      else ready.push(hang);
    });
  };
  return {
    fetchImpl,
    hang: () => new Promise<Hang>((resolve) => {
      const existing = ready.shift();
      if (existing) resolve(existing);
      else waiters.push(resolve);
    }),
  };
}

export type Lab = {
  app: FastifyInstance;
  sqlite: Database.Database;
  dir: string;
  dbPath: string;
  lines: string[];
  setNow: (value: number) => void;
  advance: (ms: number) => void;
  close: () => Promise<void>;
};

export async function boot(opts?: {
  ys?: number[];
  fetchImpl?: typeof fetch;
  afterLedgerInsert?: (index: number) => void;
  dbPath?: string;
  webDist?: string;
  migrate?: boolean;
  now?: number;
}): Promise<Lab> {
  const dir = opts?.dbPath ? pathJoin(opts.dbPath, "..") : mkdtempSync(pathJoin(tmpdir(), "stg-"));
  const dbPath = opts?.dbPath ?? pathJoin(dir, "rooms.sqlite");
  const { sqlite } = openDatabase(dbPath);
  if (opts?.migrate !== false) migrate(sqlite);
  let clock = opts?.now ?? T0;
  const lines: string[] = [];
  const app = await buildApp({
    sqlite,
    config: loadConfig({
      NODE_ENV: "test",
      PORT: "0",
      PUBLIC_ORIGIN: "http://localhost:5173",
      DB_PATH: dbPath,
      WEB_DIST: opts?.webDist,
      CV_SERVICE_URL: "http://127.0.0.1:8001",
      CV_BACKEND: "heuristic",
    }),
    now: () => clock,
    fetchImpl: opts?.fetchImpl ?? queuedCv(opts?.ys ?? [0.48]),
    afterLedgerInsert: opts?.afterLedgerInsert,
    logSink: { write: (chunk) => lines.push(String(chunk)) },
  });
  return {
    app,
    sqlite,
    dir,
    dbPath,
    lines,
    setNow: (value) => {
      clock = value;
    },
    advance: (ms) => {
      clock += ms;
    },
    close: async () => {
      await app.close();
      sqlite.close();
    },
  };
}

export function roomBody(extra: Record<string, unknown> = {}) {
  return {
    hostNickname: "Ada",
    potUnitType: "points",
    potUnitLabel: "pts",
    defaultAnteMinor: 5,
    payoutMode: "winner_takes_pot",
    scoringVariant: "g_crossbar",
    drinkWindowSec: 60,
    simultaneousReveal: true,
    ...extra,
  };
}

export async function call(
  app: FastifyInstance,
  method: string,
  url: string,
  opts?: { token?: string; body?: unknown; key?: string; headers?: Record<string, string> },
) {
  return app.inject({
    method,
    url,
    headers: {
      ...(opts?.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(opts?.token ? { "x-session-token": opts.token } : {}),
      ...(opts?.key !== "" ? { "idempotency-key": opts?.key ?? randomUUID() } : {}),
      ...opts?.headers,
    },
    payload: opts?.body === undefined ? undefined : opts.body,
  });
}

export async function create(app: FastifyInstance, host = token(), body = roomBody()) {
  const response = await call(app, "POST", "/api/rooms", { token: host, body });
  return { response, host, room: response.json() as { room: RoomSnapshot } };
}

export async function joinRoom(app: FastifyInstance, code: string, nickname: string, guest = token()) {
  const response = await call(app, "POST", `/api/rooms/${code}/join`, {
    token: guest,
    body: { nickname },
  });
  return { response, guest, room: response.json() as { room: RoomSnapshot } };
}

export async function snap(app: FastifyInstance, methodUrl: string, guest: string, jpeg = makeJpeg()) {
  return app.inject({
    method: "POST",
    url: methodUrl,
    headers: {
      "content-type": "image/jpeg",
      "x-session-token": guest,
      "idempotency-key": randomUUID(),
    },
    payload: jpeg,
  });
}

const LEAK_KEYS = new Set([
  "targetY", "gHeight", "detectedY", "nudgeMinY", "nudgeMaxY", "approvedY", "proposedY",
  "glassBox", "gBox", "barBox", "token", "modelVersion", "sessionTokenHash", "jpeg", "photo",
]);

export function assertNoLeak(value: unknown, insideOwnReview = false): void {
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const own = key === "ownReview";
    if (!insideOwnReview && !own && LEAK_KEYS.has(key)) {
      throw new Error(`leaked ${key}`);
    }
    assertNoLeak(child, insideOwnReview || own);
  }
}

export async function listen(app: FastifyInstance): Promise<number> {
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return address.port;
}

export function connect(port: number, code: string, secret: string): Promise<{ ws: WebSocket; messages: Array<{ type: string; payload?: RoomSnapshot; onlinePlayerIds?: string[]; claimCandidateId?: string | null }> }> {
  const messages: Array<{ type: string; payload?: RoomSnapshot }> = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    headers: { origin: `http://127.0.0.1:${port}` },
  });
  return new Promise((resolve, reject) => {
    ws.on("message", (data) => {
      messages.push(JSON.parse(String(data)) as { type: string; payload?: RoomSnapshot });
    });
    ws.on("error", reject);
    ws.on("open", () => {
      ws.send(JSON.stringify({ type: "auth", code, token: secret }));
      resolve({ ws, messages });
    });
  });
}

export async function waitFor<T>(read: () => T | undefined, ms = 2000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const found = read();
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("timed out waiting");
}
