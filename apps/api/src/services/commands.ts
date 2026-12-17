import { createHash, randomInt } from "node:crypto";
import type { ApiErrorCode } from "@split-the-g/shared";
import type Database from "better-sqlite3";
import { statusFor } from "../errors.js";

export class CommandError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  readonly statusCode: number;

  constructor(code: ApiErrorCode, status = statusFor(code)) {
    super(code);
    this.name = "CommandError";
    this.code = code;
    this.status = status;
    this.statusCode = status;
  }
}

export function immediate<T>(sqlite: Database.Database, fn: () => T): T {
  try {
    return sqlite.transaction(fn).immediate();
  } catch (err) {
    if (err instanceof CommandError) throw err;
    const code = (err as { code?: string }).code;
    if (typeof code === "string" && code.startsWith("SQLITE_CONSTRAINT")) {
      throw new CommandError("CONFLICT");
    }
    throw err;
  }
}

export function hashToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const buf = Buffer.from(token, "base64url");
  if (buf.length !== 32) return null;
  return createHash("sha256").update(buf).digest("hex");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeCommandId(value: string | undefined): string {
  if (!value || !UUID_RE.test(value)) throw new CommandError("MALFORMED");
  return value.toLowerCase();
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(",")}}`;
}

export function actionKey(route: string, ids: string[], body: unknown, snap = false): string {
  if (snap) return `${route}|${ids.join("|")}`;
  const digest = createHash("sha256").update(canonical(body)).digest("hex");
  return `${route}|${ids.join("|")}|${digest}`;
}

export function cryptoRandomInt(maxExclusive: number): number {
  return randomInt(0, maxExclusive);
}

export function bumpVersion(sqlite: Database.Database, roomId: string, version: number): number {
  const result = sqlite.prepare(
    "UPDATE rooms SET version = version + 1 WHERE id = ? AND version = ?",
  ).run(roomId, version);
  if (result.changes !== 1) throw new CommandError("STALE_ROOM");
  return version + 1;
}

export function saveReceipt(
  sqlite: Database.Database,
  playerId: string,
  commandId: string,
  key: string,
  version: number,
): void {
  sqlite.prepare(
    "INSERT INTO command_receipts (player_id, command_id, action_key, committed_version) VALUES (?, ?, ?, ?)",
  ).run(playerId, commandId, key, version);
}

export type ReceiptRow = { action_key: string; committed_version: number };

export function gateReceipt(
  sqlite: Database.Database,
  playerId: string,
  commandId: string,
  key: string,
): "replay" | "fresh" {
  const row = sqlite.prepare(
    "SELECT action_key, committed_version FROM command_receipts WHERE player_id = ? AND command_id = ?",
  ).get(playerId, commandId) as ReceiptRow | undefined;
  if (!row) return "fresh";
  if (row.action_key !== key) throw new CommandError("KEY_REUSED");
  return "replay";
}
