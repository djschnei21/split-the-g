import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as pathJoin, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AFTER_JOB_MS } from "../limits.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/client.js";
import { migrate } from "../db/migrate.js";
import {
  assertNoLeak,
  beforeOk,
  boot,
  call,
  connect,
  create,
  hangingCv,
  joinRoom,
  listen,
  makeJpeg,
  queuedCv,
  roomBody,
  snap,
  token,
  waitFor,
  type Lab,
} from "./harness.js";

const labs: Lab[] = [];
afterEach(async () => {
  await Promise.all(labs.splice(0).map((lab) => lab.close()));
});

describe("room engine", () => {
  it("serves the built web shell and deep links without shadowing API routes", async () => {
    const dist = mkdtempSync(pathJoin(tmpdir(), "stg-web-"));
    try {
      writeFileSync(pathJoin(dist, "index.html"), "<title>Split the G</title>");
      writeFileSync(pathJoin(dist, "sw.js"), "// worker");
      const lab = await boot({ webDist: relative(process.cwd(), dist) });
      labs.push(lab);
      for (const url of ["/", "/join/2345", "/room/2345"]) {
        const response = await lab.app.inject({ url });
        expect(response.statusCode).toBe(200);
        expect(response.body).toBe("<title>Split the G</title>");
      }
      expect((await lab.app.inject({ url: "/sw.js" })).body).toBe("// worker");
      expect((await lab.app.inject({ url: "/api/missing" })).statusCode).toBe(404);
      expect((await create(lab.app)).response.statusCode).toBe(201);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it("boots cleanly, migrates once, and rejects a bad production config", () => {
    const dir = mkdtempSync(pathJoin(tmpdir(), "stg-boot-"));
    const dbPath = pathJoin(dir, "rooms.sqlite");
    const first = openDatabase(dbPath);
    migrate(first.sqlite);
    migrate(first.sqlite);
    const rows = first.sqlite.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get() as { n: number };
    expect(rows.n).toBe(3);
    first.sqlite.prepare("INSERT INTO rooms (id, code, host_player_id, version, status, pot_unit_type, pot_unit_label, unit_scale, payout_mode, default_ante_minor, scoring_variant, drink_window_sec, simultaneous_reveal, created_at, expires_at) VALUES ('11111111-1111-4111-8111-111111111111', 'ABCD', NULL, 1, 'LOBBY', 'points', 'pts', 1, 'winner_takes_pot', 5, 'g_crossbar', 60, 1, 1, 2)").run();
    first.sqlite.prepare("INSERT INTO players (id, room_id, nickname, avatar_emoji, nickname_key, session_token_hash, is_active, joined_at) VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'A', '🍺', 'a', 'abc', 1, 1)").run();
    first.sqlite.prepare("INSERT INTO command_receipts (player_id, command_id, action_key, committed_version) VALUES ('22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', 'rooms.create', 1)").run();
    first.sqlite.prepare("DELETE FROM rooms WHERE id = '11111111-1111-4111-8111-111111111111'").run();
    expect((first.sqlite.prepare("SELECT COUNT(*) AS n FROM players").get() as { n: number }).n).toBe(0);
    expect((first.sqlite.prepare("SELECT COUNT(*) AS n FROM command_receipts").get() as { n: number }).n).toBe(0);
    first.sqlite.close();
    expect(() => loadConfig({ NODE_ENV: "production", CV_BACKEND: "heuristic", PUBLIC_ORIGIN: "http://localhost" })).toThrow(/INVALID_CONFIG/);
    expect(() => migrate(openDatabase(":memory:").sqlite, pathJoin(dir, "missing"))).toThrow(/MIGRATIONS_MISSING/);
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps the locked reference through retakes and accepts a small drop", async () => {
    const placement = { glassTop: 0.1, glassBottom: 0.9, suggestedY: 0.42, snapped: true };
    const before = { ...beforeOk(), ...placement, seamT: 0.2, letterT: 0.08 };
    const after = (detectedY: number) => ({
      ok: true, confidence: 0.9, modelVersion: "heuristic-dev",
      geometry: { glassBox: { x1: 0.2, x2: 0.8, y1: 0.1, y2: 0.9, confidence: 0.9 }, detectedY, barY: 0.42 },
    });
    const queue = ["BAD_ANGLE", before, before, "LINE_UNCERTAIN", after(0.26), after(0.268), after(0.42)];
    const lab = await boot({ fetchImpl: async (input) => {
      if (String(input).endsWith("/health")) return queuedCv([])(input);
      const next = queue.shift();
      return typeof next === "string" ? Response.json({ ok: false, reasonCode: next }, { status: 422 }) : Response.json(next);
    } });
    labs.push(lab);
    const { app } = lab;
    const { host, room } = await create(app);
    const code = room.room.code;
    const guest = await joinRoom(app, code, "Bea");
    const rounds = `/api/rooms/${code}/rounds`;
    const started = await call(app, "POST", rounds, { token: host, body: { expectedVersion: guest.room.room.version } });
    const path = `${rounds}/${started.json().room.round.id}`;
    const failed = await snap(app, `${path}/before-snap`, host);
    expect(failed.statusCode).toBe(422);
    expect(failed.json().error.code).toBe("BAD_ANGLE");
    expect((await snap(app, `${path}/before-snap`, host)).json().placement).toEqual(placement);
    await snap(app, `${path}/before-snap`, guest.guest);
    // Even placing the target directly on the full line can't earn credit for a duplicate.
    await call(app, "POST", `${path}/target`, { token: host, body: { glassT: 0.2 } });
    await call(app, "POST", `${path}/lock-wager`, { token: host, body: {} });
    const lock = await call(app, "POST", `${path}/lock-wager`, { token: guest.guest, body: {} });
    await call(app, "POST", `${path}/start-drink`, { token: host, body: { expectedVersion: lock.json().room.version } });
    for (const code of ["LINE_UNCERTAIN", "LINE_UNCHANGED"]) {
      const retry = await snap(app, `${path}/after-snap`, host);
      expect(retry.statusCode).toBe(422);
      expect(retry.json().error.code).toBe(code);
      expect(lab.sqlite.prepare("SELECT wager_locked, target_glass_t, score_q, after_submitted FROM attempts WHERE player_id = ?")
        .get(room.room.viewerId)).toEqual({ wager_locked: 1, target_glass_t: 0.2, score_q: null, after_submitted: 0 });
    }
    expect((await snap(app, `${path}/after-snap`, host)).statusCode).toBe(200);
    const review = (await snap(app, `${path}/after-snap`, guest.guest)).json().room;
    expect(review.status).toBe("REVIEW");
    expect(review.round.attempts.map((a: { scoreQ: number }) => a.scoreQ).sort((a: number, b: number) => a - b))
      .toEqual([9268, 10000]);
    assertNoLeak(review);
  });

  it("creates, joins, and hides scores through reveal", async () => {
    const lab = await boot({ ys: [0.48, 0.485] });
    labs.push(lab);
    const hostToken = token();
    const createKey = randomUUID();
    const created = await call(lab.app, "POST", "/api/rooms", { token: hostToken, key: createKey, body: roomBody() });
    expect(created.statusCode).toBe(201);
    const code = (created.json() as { room: { code: string; version: number } }).room.code;
    expect((created.json() as { room: { version: number } }).room.version).toBe(1);
    assertNoLeak(created.json());
    const replay = await call(lab.app, "POST", "/api/rooms", { token: hostToken, key: createKey, body: roomBody() });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { room: { code: string } }).room.code).toBe(code);
    const reused = await call(lab.app, "POST", "/api/rooms", {
      token: hostToken,
      key: createKey,
      body: roomBody({ hostNickname: "Other" }),
    });
    expect(reused.statusCode).toBe(409);
    expect(reused.json()).toMatchObject({ error: { code: "KEY_REUSED" } });
    const again = await call(lab.app, "POST", "/api/rooms", { token: hostToken, body: roomBody() });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: "CONFLICT" } });

    const guest = await joinRoom(lab.app, code, "Bea");
    expect(guest.response.statusCode).toBe(201);
    expect(guest.room.room.players).toHaveLength(2);
    const preview = await call(lab.app, "GET", `/api/rooms/${code}/preview`);
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toEqual({
      code,
      status: "LOBBY",
      playerCount: 2,
      potUnitLabel: "pts",
      payoutMode: "winner_takes_pot",
      scoringVariant: "g_crossbar",
    });
    expect(JSON.stringify(preview.json())).not.toContain("Ada");

    const started = await call(lab.app, "POST", `/api/rooms/${code}/rounds`, {
      token: hostToken,
      body: { expectedVersion: guest.room.room.version },
    });
    expect(started.statusCode).toBe(200);
    const roundId = (started.json() as { room: { round: { id: string } } }).room.round.id;
    const beforeHost = await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/before-snap`, hostToken);
    const beforeGuest = await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/before-snap`, guest.guest);
    expect(beforeHost.statusCode).toBe(200);
    expect(beforeGuest.statusCode).toBe(200);
    assertNoLeak(beforeHost.json());
    const lockHost = await call(lab.app, "POST", `/api/rooms/${code}/rounds/${roundId}/lock-wager`, { token: hostToken, body: {} });
    const lockGuest = await call(lab.app, "POST", `/api/rooms/${code}/rounds/${roundId}/lock-wager`, { token: guest.guest, body: {} });
    expect(lockHost.statusCode).toBe(200);
    expect(lockGuest.statusCode).toBe(200);
    const drinking = await call(lab.app, "POST", `/api/rooms/${code}/rounds/${roundId}/start-drink`, {
      token: hostToken,
      body: { expectedVersion: (lockGuest.json() as { room: { version: number } }).room.version },
    });
    expect(drinking.statusCode).toBe(200);
    const afterHost = await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/after-snap`, hostToken);
    expect(afterHost.statusCode).toBe(200);
    const hidden = afterHost.json() as { room: { status: string; round: { attempts: Array<{ scoreQ: number | null; ownReview: unknown }> } } };
    expect(hidden.room.status).toBe("DRINKING");
    expect(hidden.room.round.attempts.every((attempt) => attempt.scoreQ === null && attempt.ownReview === null)).toBe(true);
    assertNoLeak(hidden);
    const afterGuest = await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/after-snap`, guest.guest);
    const review = afterGuest.json() as { room: { status: string; round: { attempts: Array<{ playerId: string; scoreQ: number | null; ownReview: { targetY: number } | null }> } } };
    expect(review.room.status).toBe("REVIEW");
    const mine = review.room.round.attempts.find((attempt) => attempt.playerId === guest.room.room.viewerId);
    expect(mine?.ownReview?.targetY).toBeCloseTo(0.48);
    expect(mine?.scoreQ).not.toBeNull();
    const hostView = await call(lab.app, "GET", `/api/rooms/${code}`, { token: hostToken });
    const hostAttempt = (hostView.json() as { room: { round: { attempts: Array<{ playerId: string; ownReview: unknown }> } } }).room.round.attempts.find((attempt) => attempt.playerId === guest.room.room.viewerId);
    expect(hostAttempt?.ownReview).toBeNull();
    assertNoLeak(hostView.json());
    assertNoLeak(review);
  });

  it("replays a snap without calling CV again and rejects a reused key", async () => {
    let calls = 0;
    const lab = await boot({
      fetchImpl: async (input) => {
        calls += 1;
        return queuedCv([0.48])(input);
      },
    });
    labs.push(lab);
    const hostToken = token();
    const guestToken = token();
    const created = await create(lab.app, hostToken);
    const guest = await joinRoom(lab.app, created.room.room.code, "Bea", guestToken);
    const started = await call(lab.app, "POST", `/api/rooms/${created.room.room.code}/rounds`, {
      token: hostToken,
      body: { expectedVersion: guest.room.room.version },
    });
    const roundId = (started.json() as { room: { round: { id: string } } }).room.round.id;
    const key = randomUUID();
    const jpeg = makeJpeg("SNAPONCE");
    const first = await lab.app.inject({
      method: "POST",
      url: `/api/rooms/${created.room.room.code}/rounds/${roundId}/before-snap`,
      headers: { "content-type": "image/jpeg", "x-session-token": hostToken, "idempotency-key": key },
      payload: jpeg,
    });
    const beforeCalls = calls;
    const second = await lab.app.inject({
      method: "POST",
      url: `/api/rooms/${created.room.room.code}/rounds/${roundId}/before-snap`,
      headers: { "content-type": "image/jpeg", "x-session-token": hostToken, "idempotency-key": key },
      payload: jpeg,
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(calls).toBe(beforeCalls);
    const conflict = await lab.app.inject({
      method: "POST",
      url: `/api/rooms/${created.room.room.code}/rounds/${roundId}/before-snap`,
      headers: { "content-type": "image/jpeg", "x-session-token": hostToken, "idempotency-key": key },
      payload: makeJpeg("OTHERBYTES"),
    });
    expect(conflict.statusCode).toBe(200);
    const other = await snap(lab.app, `/api/rooms/${created.room.room.code}/rounds/${roundId}/before-snap`, hostToken);
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ error: { code: "ALREADY_SUBMITTED", retryable: false } });
  });

  it("limits creates and failed sessions", async () => {
    const lab = await boot();
    labs.push(lab);
    for (let i = 0; i < 10; i += 1) {
      const response = await create(lab.app, token(), roomBody({ hostNickname: `Host${i}` }));
      expect(response.response.statusCode).toBe(201);
    }
    const blocked = await create(lab.app, token(), roomBody({ hostNickname: "Late" }));
    expect(blocked.response.statusCode).toBe(429);
    expect(blocked.response.headers["retry-after"]).toBeTruthy();
    const bad = await call(lab.app, "GET", "/api/rooms/ABCD", { token: "nope" });
    expect(bad.statusCode).toBe(401);
    expect(bad.json()).toMatchObject({ error: { code: "INVALID_SESSION" } });
  });

  it("counts preview and join against one limit", async () => {
    const lab = await boot();
    labs.push(lab);
    const created = await create(lab.app, token());
    const code = created.room.room.code;
    for (let i = 0; i < 60; i += 1) {
      const preview = await call(lab.app, "GET", `/api/rooms/${code}/preview`);
      expect(preview.statusCode).toBe(200);
    }
    const joined = await joinRoom(lab.app, code, "Bea");
    expect(joined.response.statusCode).toBe(429);
    expect(joined.response.headers["retry-after"]).toBeTruthy();
  });

  it("claims the host only after the offline clock and keeps one presence for two sockets", async () => {
    const lab = await boot();
    labs.push(lab);
    const hostToken = token();
    const created = await create(lab.app, hostToken);
    const guest = await joinRoom(lab.app, created.room.room.code, "Bea");
    const port = await listen(lab.app);
    const first = await connect(port, created.room.room.code, guest.guest);
    const second = await connect(port, created.room.room.code, guest.guest);
    await waitFor(() => first.messages.find((message) => message.type === "room_snapshot"));
    await waitFor(() => second.messages.find((message) => message.type === "presence"));
    const presence = second.messages.filter((message) => message.type === "presence").at(-1);
    expect(presence?.onlinePlayerIds).toEqual([guest.room.room.viewerId]);
    lab.advance(90_000);
    lab.app.reconcile();
    await waitFor(() => first.messages.find((message) => message.type === "presence" && message.claimCandidateId === guest.room.room.viewerId));
    const claim = await call(lab.app, "POST", `/api/rooms/${created.room.room.code}/claim-host`, {
      token: guest.guest,
      body: { expectedVersion: guest.room.room.version },
    });
    expect(claim.statusCode).toBe(200);
    expect((claim.json() as { room: { hostPlayerId: string } }).room.hostPlayerId).toBe(guest.room.room.viewerId);
    first.ws.close();
    second.ws.close();
  });

  it("drops an in-flight before snap when the round is canceled", async () => {
    const cv = hangingCv();
    const lab = await boot({ fetchImpl: cv.fetchImpl });
    labs.push(lab);
    const hostToken = token();
    const created = await create(lab.app, hostToken);
    const guest = await joinRoom(lab.app, created.room.room.code, "Bea");
    const started = await call(lab.app, "POST", `/api/rooms/${created.room.room.code}/rounds`, {
      token: hostToken,
      body: { expectedVersion: guest.room.room.version },
    });
    const roundId = (started.json() as { room: { round: { id: string }; version: number } }).room.round.id;
    const version = (started.json() as { room: { version: number } }).room.version;
    const pending = snap(lab.app, `/api/rooms/${created.room.room.code}/rounds/${roundId}/before-snap`, hostToken);
    const hang = await cv.hang();
    const canceled = await call(lab.app, "POST", `/api/rooms/${created.room.room.code}/rounds/${roundId}/cancel`, {
      token: hostToken,
      body: { expectedVersion: version },
    });
    expect(canceled.statusCode).toBe(200);
    hang.release({ ok: true, verified: true, isGuinness00: false, confidence: 0.9, modelVersion: "heuristic-dev" });
    const finished = await pending;
    expect(finished.statusCode).toBe(409);
    expect((lab.sqlite.prepare("SELECT COUNT(*) AS n FROM attempts").get() as { n: number }).n).toBe(0);
  });

  it("does not commit a timed-out CV result or clear its in-flight replacement", async () => {
    const cv = hangingCv();
    const lab = await boot({ fetchImpl: cv.fetchImpl });
    labs.push(lab);
    const { host, room: { room: { code } } } = await create(lab.app);
    const guest = await joinRoom(lab.app, code, "Bea");
    const started = await call(lab.app, "POST", `/api/rooms/${code}/rounds`, {
      token: host,
      body: { expectedVersion: guest.room.room.version },
    });
    const url = `/api/rooms/${code}/rounds/${started.json().room.round.id}/before-snap`;
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const first = snap(lab.app, url, host);
      const oldJob = await cv.hang();
      clock.mockReturnValue(now + AFTER_JOB_MS + 1);
      const second = snap(lab.app, url, host);
      const newJob = await cv.hang();
      oldJob.release(beforeOk());
      const stale = await first;
      newJob.release({ ...beforeOk(), isGuinness00: true });
      const replacement = await second;
      expect(stale.json()).toMatchObject({ error: { code: "CV_UNAVAILABLE" } });
      expect(replacement.json().room.round.attempts).toMatchObject([{ isGuinness00: true }]);
    } finally {
      clock.mockRestore();
    }
  });

  it("waits for an in-flight after snap at the deadline, then reveals", async () => {
    const cv = hangingCv();
    const lab = await boot({ fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/verify-before")) {
        return Response.json({ ok: true, verified: true, isGuinness00: false, confidence: 0.9, modelVersion: "heuristic-dev" });
      }
      return cv.fetchImpl(input);
    } });
    labs.push(lab);
    const hostToken = token();
    const created = await create(lab.app, hostToken);
    const guest = await joinRoom(lab.app, created.room.room.code, "Bea");
    const code = created.room.room.code;
    const started = await call(lab.app, "POST", `/api/rooms/${code}/rounds`, {
      token: hostToken,
      body: { expectedVersion: guest.room.room.version },
    });
    const roundId = (started.json() as { room: { round: { id: string } } }).room.round.id;
    expect((await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/before-snap`, hostToken)).statusCode).toBe(200);
    expect((await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/before-snap`, guest.guest)).statusCode).toBe(200);
    expect((await call(lab.app, "POST", `/api/rooms/${code}/rounds/${roundId}/lock-wager`, { token: hostToken, body: {} })).statusCode).toBe(200);
    const locked = await call(lab.app, "POST", `/api/rooms/${code}/rounds/${roundId}/lock-wager`, { token: guest.guest, body: {} });
    const drinking = await call(lab.app, "POST", `/api/rooms/${code}/rounds/${roundId}/start-drink`, {
      token: hostToken,
      body: { expectedVersion: (locked.json() as { room: { version: number } }).room.version },
    });
    expect(drinking.statusCode).toBe(200);
    const deadline = (drinking.json() as { room: { round: { drinkDeadlineAt: number } } }).room.round.drinkDeadlineAt;
    const pending = snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/after-snap`, hostToken);
    const hang = await cv.hang();
    lab.setNow(deadline);
    lab.app.reconcile();
    const still = lab.sqlite.prepare("SELECT status FROM rounds WHERE id = ?").get(roundId) as { status: string };
    expect(still.status).toBe("DRINKING");
    hang.release({
      ok: true,
      geometry: {
        glassBox: { x1: 0.2, y1: 0.1, x2: 0.8, y2: 0.95, confidence: 0.9 },
        gBox: { x1: 0.4, y1: 0.42, x2: 0.6, y2: 0.52, confidence: 0.9 },
        barBox: { x1: 0.42, y1: 0.475, x2: 0.58, y2: 0.485, confidence: 0.9 },
        harpBox: null,
        wordmarkBox: null,
        detectedY: 0.48,
      },
      confidence: 0.9,
      modelVersion: "heuristic-dev",
    });
    const finished = await pending;
    expect(finished.statusCode).toBe(200);
    expect((finished.json() as { room: { status: string } }).room.status).toBe("REVIEW");
    const guestSnap = await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/after-snap`, guest.guest);
    expect(guestSnap.statusCode).toBe(409);
    expect(guestSnap.json()).toMatchObject({ error: { code: "WRONG_PHASE", retryable: false } });
  });
});
