import type Database from "better-sqlite3";
import { AFTER_JOB_MS } from "../limits.js";
import { all, get, run } from "../db/client.js";
import { bumpVersion } from "./commands.js";

export type SnapJob = { key: string; roundId: string; admittedAt: number };

export class JobRegistry {
  private jobs = new Map<string, SnapJob>();

  tryAdd(roundId: string, playerId: string, phase: "before" | "after"): SnapJob | undefined {
    const key = `${roundId}:${playerId}:${phase}`;
    const now = Date.now();
    const current = this.jobs.get(key);
    if (current && now <= current.admittedAt + AFTER_JOB_MS) return undefined;
    const job = { key, roundId, admittedAt: now };
    this.jobs.set(key, job);
    return job;
  }

  // A late CV response must not complete or release a newer retake in the same slot.
  fresh(job: SnapJob): boolean {
    return this.jobs.get(job.key) === job && Date.now() <= job.admittedAt + AFTER_JOB_MS;
  }

  release(job: SnapJob): void {
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
  }

  expire(): void {
    const now = Date.now();
    for (const [key, job] of this.jobs) {
      if (now > job.admittedAt + AFTER_JOB_MS) this.jobs.delete(key);
    }
  }

  count(roundId: string): number {
    let total = 0;
    for (const job of this.jobs.values()) if (job.roundId === roundId) total += 1;
    return total;
  }
}

export function purgeExpired(sqlite: Database.Database, now: number): string[] {
  const rows = all<{ id: string }>(sqlite, "SELECT id FROM rooms WHERE expires_at <= ?", now);
  for (const row of rows) run(sqlite, "DELETE FROM rooms WHERE id = ?", row.id);
  return rows.map((row) => row.id);
}

export function revealIfDue(sqlite: Database.Database, now: number, jobs: JobRegistry): string[] {
  const due = all<{ id: string; room_id: string }>(
    sqlite,
    `SELECT id, room_id FROM rounds
     WHERE status = 'DRINKING' AND drink_deadline_at IS NOT NULL AND drink_deadline_at <= ?`,
    now,
  );
  const changed: string[] = [];
  for (const round of due) {
    if (jobs.count(round.id) > 0) continue;
    const room = get<{ version: number; status: string }>(sqlite, "SELECT version, status FROM rooms WHERE id = ?", round.room_id);
    if (!room || room.status !== "DRINKING") continue;
    const did = sqlite.transaction(() => {
      const roundUpdate = run(
        sqlite,
        "UPDATE rounds SET status = 'REVIEW', review_started_at = ? WHERE id = ? AND status = 'DRINKING'",
        now,
        round.id,
      );
      if (roundUpdate.changes !== 1) return false;
      const current = get<{ version: number }>(sqlite, "SELECT version FROM rooms WHERE id = ? AND status = 'DRINKING'", round.room_id);
      if (!current) return false;
      run(sqlite, "UPDATE rooms SET status = 'REVIEW' WHERE id = ? AND status = 'DRINKING'", round.room_id);
      bumpVersion(sqlite, round.room_id, current.version);
      return true;
    }).immediate();
    if (did) changed.push(round.room_id);
  }
  return changed;
}

export function expireProposals(sqlite: Database.Database, now: number): string[] {
  const rows = all<{ round_id: string; room_id: string }>(
    sqlite,
    `SELECT a.round_id, r.room_id FROM attempts a
     JOIN rounds r ON r.id = a.round_id
     WHERE a.dispute_status = 'pending' AND a.proposal_expires_at IS NOT NULL AND a.proposal_expires_at <= ?`,
    now,
  );
  const rooms = [...new Set(rows.map((row) => row.room_id))];
  const changed: string[] = [];
  for (const roomId of rooms) {
    const did = sqlite.transaction(() => {
      const update = run(
        sqlite,
        `UPDATE attempts SET dispute_status = 'rejected', proposed_y = NULL, proposal_expires_at = NULL, proposal_host_id = NULL
         WHERE dispute_status = 'pending' AND proposal_expires_at <= ?
           AND round_id IN (SELECT id FROM rounds WHERE room_id = ?)`,
        now,
        roomId,
      );
      if (update.changes < 1) return false;
      const room = get<{ version: number }>(sqlite, "SELECT version FROM rooms WHERE id = ?", roomId);
      if (!room) return false;
      bumpVersion(sqlite, roomId, room.version);
      return true;
    }).immediate();
    if (did) changed.push(roomId);
  }
  return changed;
}

export function reconcileDatabase(
  sqlite: Database.Database,
  now: number,
  jobs: JobRegistry,
): { expired: string[]; changed: string[] } {
  const expired = new Set(purgeExpired(sqlite, now));
  jobs.expire();
  const changed = [...revealIfDue(sqlite, now, jobs), ...expireProposals(sqlite, now)]
    .filter((id) => !expired.has(id));
  return { expired: [...expired], changed };
}

export function revealRoundNow(sqlite: Database.Database, roomId: string, roundId: string, now: number): boolean {
  const roundUpdate = run(
    sqlite,
    "UPDATE rounds SET status = 'REVIEW', review_started_at = ? WHERE id = ? AND status = 'DRINKING'",
    now,
    roundId,
  );
  if (roundUpdate.changes !== 1) return false;
  run(sqlite, "UPDATE rooms SET status = 'REVIEW' WHERE id = ? AND status = 'DRINKING'", roomId);
  return true;
}
