import type { onRequestAsyncHookHandler } from "fastify";
import type { AppConfig } from "./config.js";
import type Database from "better-sqlite3";
import type { JobRegistry } from "./services/expiry-job.js";
import type { RoomHub } from "./services/room-hub.js";
import type { SeatBrief } from "./services/room-hub.js";
import type { RoundEngine } from "./services/round-engine.js";

export type RateGuards = {
  create: onRequestAsyncHookHandler;
  discover: onRequestAsyncHookHandler;
  command: onRequestAsyncHookHandler;
  snap: onRequestAsyncHookHandler;
};

export type Runtime = {
  sqlite: Database.Database;
  config: AppConfig;
  now: () => number;
  fetchImpl: typeof fetch;
  jobs: JobRegistry;
  hub: RoomHub;
  engine: RoundEngine;
  changed: (roomId: string) => void;
  presence: (roomId: string) => void;
  seats: (roomId: string) => SeatBrief[];
  reconcile: () => void;
  slots: { tryAcquire: () => boolean; release: () => void };
  guards: RateGuards;
};

export type BuildInput = {
  sqlite: Database.Database;
  config: AppConfig;
  now?: () => number;
  fetchImpl?: typeof fetch;
  randomInt?: (maxExclusive: number) => number;
  afterLedgerInsert?: (index: number) => void;
  https?: { key: Buffer; cert: Buffer };
  logSink?: { write: (chunk: string) => void };
};
