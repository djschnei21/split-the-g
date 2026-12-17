import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { RoomSnapshot } from "@split-the-g/shared";
import { boot, call, create, joinRoom, roomBody, snap, token, type Lab } from "./harness.js";

const labs: Lab[] = [];
afterEach(async () => {
  await Promise.all(labs.splice(0).map((lab) => lab.close()));
});

type Player = { token: string; id: string };
type Opened = { code: string; players: Player[]; version: number; expiresAt: number };

function bodyOf(response: { statusCode: number; body: string }, status: number): { room: RoomSnapshot } {
  if (response.statusCode !== status) throw new Error(`${response.statusCode} ${response.body}`);
  return JSON.parse(response.body) as { room: RoomSnapshot };
}

async function openRoom(lab: Lab, extra: Record<string, unknown>, nicknames: string[]): Promise<Opened> {
  const hostToken = token();
  const created = await create(lab.app, hostToken, roomBody({ hostNickname: "Ada", ...extra }));
  const room = bodyOf(created.response, 201).room;
  const players: Player[] = [{ token: hostToken, id: room.viewerId }];
  let version = room.version;
  for (const nickname of nicknames) {
    lab.advance(1);
    const joined = await joinRoom(lab.app, room.code, nickname);
    const guest = bodyOf(joined.response, 201).room;
    players.push({ token: joined.guest, id: guest.viewerId });
    version = guest.version;
  }
  return { code: room.code, players, version, expiresAt: room.expiresAt };
}

async function beginRound(lab: Lab, opened: Opened): Promise<{ roundId: string; version: number }> {
  const host = opened.players[0];
  if (!host) throw new Error("no host");
  const started = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds`, {
    token: host.token,
    body: { expectedVersion: opened.version },
  });
  const room = bodyOf(started, 200).room;
  if (!room.round) throw new Error("round missing");
  return { roundId: room.round.id, version: room.version };
}

async function verifyAndLock(lab: Lab, opened: Opened, roundId: string): Promise<number> {
  let version = 0;
  for (const player of opened.players) {
    const before = await snap(lab.app, `/api/rooms/${opened.code}/rounds/${roundId}/before-snap`, player.token);
    bodyOf(before, 200);
    const locked = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${roundId}/lock-wager`, {
      token: player.token,
      body: {},
    });
    version = bodyOf(locked, 200).room.version;
  }
  return version;
}

function nets(room: RoomSnapshot, ids: string[]): number[] {
  const entries = room.lastSettlement?.entries ?? [];
  return ids.map((id) => entries.filter((entry) => entry.playerId === id).reduce((sum, entry) => sum + entry.deltaMinor, 0));
}

async function settle(lab: Lab, opened: Opened, roundId: string, key = randomUUID()): Promise<RoomSnapshot> {
  lab.advance(15_000);
  const host = opened.players[0];
  if (!host) throw new Error("no host");
  const current = await call(lab.app, "GET", `/api/rooms/${opened.code}`, { token: host.token });
  const version = bodyOf(current, 200).room.version;
  const settled = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${roundId}/settle`, {
    token: host.token,
    key,
    body: { expectedVersion: version },
  });
  return bodyOf(settled, 200).room;
}

describe("payouts", () => {
  it("pays the golden pot, then rejects a second settlement", async () => {
    const lab = await boot({ ys: [0.48, 0.4801, 0.49] });
    labs.push(lab);
    const opened = await openRoom(lab, { payoutMode: "winner_takes_pot", defaultAnteMinor: 5 }, ["Bea", "Cal"]);
    const round = await beginRound(lab, opened);
    const lockedVersion = await verifyAndLock(lab, opened, round.roundId);
    const host = opened.players[0];
    if (!host) throw new Error("no host");
    const drinking = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/start-drink`, {
      token: host.token,
      body: { expectedVersion: lockedVersion },
    });
    bodyOf(drinking, 200);
    for (const player of opened.players) {
      bodyOf(await snap(lab.app, `/api/rooms/${opened.code}/rounds/${round.roundId}/after-snap`, player.token), 200);
    }
    const key = randomUUID();
    const settled = await settle(lab, opened, round.roundId, key);
    const ids = opened.players.map((player) => player.id);
    expect(nets(settled, ids)).toEqual([3, 2, -5]);
    expect(settled.lastSettlement?.winnerPlayerIds).toEqual([ids[0], ids[1]]);
    expect(settled.lastSettlement?.loserPlayerIds).toEqual([]);
    const replay = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/settle`, {
      token: host.token,
      key,
      body: { expectedVersion: settled.version - 1 },
    });
    expect(replay.statusCode).toBe(200);
    const duplicate = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/settle`, {
      token: host.token,
      body: { expectedVersion: settled.version },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: { code: "WRONG_PHASE" } });
  });

  it("charges the players who missed the pour in loser mode", async () => {
    const lab = await boot({ ys: [0.78] });
    labs.push(lab);
    const opened = await openRoom(lab, { payoutMode: "loser_buys_round", defaultAnteMinor: 1 }, ["Bea", "Cal"]);
    const round = await beginRound(lab, opened);
    const lockedVersion = await verifyAndLock(lab, opened, round.roundId);
    const host = opened.players[0];
    const scorer = opened.players[2];
    if (!host || !scorer) throw new Error("seats missing");
    const drinking = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/start-drink`, {
      token: host.token,
      body: { expectedVersion: lockedVersion },
    });
    const deadline = bodyOf(drinking, 200).room.round?.drinkDeadlineAt;
    if (deadline === null || deadline === undefined) throw new Error("no deadline");
    bodyOf(await snap(lab.app, `/api/rooms/${opened.code}/rounds/${round.roundId}/after-snap`, scorer.token), 200);
    lab.setNow(deadline);
    lab.app.reconcile();
    const settled = await settle(lab, opened, round.roundId);
    const ids = opened.players.map((player) => player.id);
    expect(nets(settled, ids)).toEqual([-1, 0, 1]);
    expect(settled.lastSettlement?.loserPlayerIds).toEqual([ids[0], ids[1]]);
    expect(settled.lastSettlement?.winnerPlayerIds).toEqual([]);
  });

  it("voids a tied head-to-head and settles a win and a threshold", async () => {
    const lab = await boot({ ys: [0.48, 0.4801, 0.49] });
    labs.push(lab);
    const opened = await openRoom(lab, { payoutMode: "side_bets", defaultAnteMinor: 0 }, ["Bea", "Cal"]);
    const round = await beginRound(lab, opened);
    await verifyAndLock(lab, opened, round.roundId);
    const [host, guest, third] = opened.players;
    if (!host || !guest || !third) throw new Error("seats missing");
    const propose = async (body: Record<string, unknown>, counterparty: Player) => {
      const created = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/side-bets`, {
        token: host.token,
        body,
      });
      const bets = bodyOf(created, 200).room.round?.sideBets ?? [];
      const bet = bets.find((item) => item.status === "proposed" && item.counterpartyPlayerId === counterparty.id && item.stakeAmountMinor === body.stakeAmountMinor);
      if (!bet) throw new Error(created.body);
      const accepted = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/side-bets/${bet.id}/respond`, {
        token: counterparty.token,
        body: { action: "accept" },
      });
      bodyOf(accepted, 200);
      return bet.id;
    };
    const tie = await propose({ counterpartyPlayerId: guest.id, betType: "head_to_head", stakeAmountMinor: 2 }, guest);
    const win = await propose({ counterpartyPlayerId: third.id, betType: "head_to_head", stakeAmountMinor: 3 }, third);
    const threshold = await propose({
      counterpartyPlayerId: guest.id,
      betType: "score_threshold",
      targetPlayerId: third.id,
      thresholdQ: 9500,
      stakeAmountMinor: 4,
    }, guest);
    const latest = await call(lab.app, "GET", `/api/rooms/${opened.code}`, { token: host.token });
    const drinking = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/start-drink`, {
      token: host.token,
      body: { expectedVersion: bodyOf(latest, 200).room.version },
    });
    bodyOf(drinking, 200);
    for (const player of opened.players) {
      bodyOf(await snap(lab.app, `/api/rooms/${opened.code}/rounds/${round.roundId}/after-snap`, player.token), 200);
    }
    const settled = await settle(lab, opened, round.roundId);
    const bets = settled.round?.sideBets ?? [];
    expect(bets.find((bet) => bet.id === tie)).toMatchObject({ status: "voided", winnerPlayerId: null });
    expect(bets.find((bet) => bet.id === win)).toMatchObject({ status: "settled", winnerPlayerId: host.id });
    expect(bets.find((bet) => bet.id === threshold)).toMatchObject({ status: "settled", winnerPlayerId: guest.id });
    expect(nets(settled, [host.id, guest.id, third.id])).toEqual([-1, 4, -3]);
  });

  it("rolls a ledger failure back to review", async () => {
    let fail = true;
    const lab = await boot({
      ys: [0.48, 0.4801],
      afterLedgerInsert: () => {
        if (fail) throw new Error("ledger");
      },
    });
    labs.push(lab);
    const opened = await openRoom(lab, {}, ["Bea"]);
    const round = await beginRound(lab, opened);
    const lockedVersion = await verifyAndLock(lab, opened, round.roundId);
    const host = opened.players[0];
    if (!host) throw new Error("no host");
    bodyOf(await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/start-drink`, {
      token: host.token,
      body: { expectedVersion: lockedVersion },
    }), 200);
    for (const player of opened.players) {
      bodyOf(await snap(lab.app, `/api/rooms/${opened.code}/rounds/${round.roundId}/after-snap`, player.token), 200);
    }
    lab.advance(15_000);
    const current = await call(lab.app, "GET", `/api/rooms/${opened.code}`, { token: host.token });
    const version = bodyOf(current, 200).room.version;
    const failed = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/settle`, {
      token: host.token,
      body: { expectedVersion: version },
    });
    expect(failed.statusCode).toBe(503);
    expect((lab.sqlite.prepare("SELECT COUNT(*) AS n FROM ledger_entries").get() as { n: number }).n).toBe(0);
    expect((lab.sqlite.prepare("SELECT status FROM rounds WHERE id = ?").get(round.roundId) as { status: string }).status).toBe("REVIEW");
    fail = false;
    const settled = await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/settle`, {
      token: host.token,
      body: { expectedVersion: version },
    });
    expect(bodyOf(settled, 200).room.status).toBe("SETTLED");
  });

  it("reveals, expires a proposal, and purges a room after restart", async () => {
    const drinkingLab = await boot({ ys: [] });
    labs.push(drinkingLab);
    const drinkingRoom = await openRoom(drinkingLab, {}, ["Bea"]);
    const drinkingRound = await beginRound(drinkingLab, drinkingRoom);
    const drinkingLocked = await verifyAndLock(drinkingLab, drinkingRoom, drinkingRound.roundId);
    const drinkHost = drinkingRoom.players[0];
    if (!drinkHost) throw new Error("no host");
    const drinking = bodyOf(await call(drinkingLab.app, "POST", `/api/rooms/${drinkingRoom.code}/rounds/${drinkingRound.roundId}/start-drink`, {
      token: drinkHost.token,
      body: { expectedVersion: drinkingLocked },
    }), 200);
    const deadline = drinking.room.round?.drinkDeadlineAt;
    if (deadline === null || deadline === undefined) throw new Error("no deadline");
    const drinkPath = drinkingLab.dbPath;
    labs.splice(labs.indexOf(drinkingLab), 1);
    await drinkingLab.close();
    const resumed = await boot({ dbPath: drinkPath, now: deadline, ys: [] });
    labs.push(resumed);
    const revealed = bodyOf(await call(resumed.app, "GET", `/api/rooms/${drinkingRoom.code}`, { token: drinkHost.token }), 200);
    expect(revealed.room.status).toBe("REVIEW");

    const proposalLab = await boot({ ys: [0.48, 0.48] });
    labs.push(proposalLab);
    const proposalRoom = await openRoom(proposalLab, {}, ["Bea"]);
    const proposalRound = await beginRound(proposalLab, proposalRoom);
    const proposalLocked = await verifyAndLock(proposalLab, proposalRoom, proposalRound.roundId);
    const proposalHost = proposalRoom.players[0];
    const proposalGuest = proposalRoom.players[1];
    if (!proposalHost || !proposalGuest) throw new Error("seats missing");
    bodyOf(await call(proposalLab.app, "POST", `/api/rooms/${proposalRoom.code}/rounds/${proposalRound.roundId}/start-drink`, {
      token: proposalHost.token,
      body: { expectedVersion: proposalLocked },
    }), 200);
    for (const player of proposalRoom.players) {
      bodyOf(await snap(proposalLab.app, `/api/rooms/${proposalRoom.code}/rounds/${proposalRound.roundId}/after-snap`, player.token), 200);
    }
    const review = bodyOf(await call(proposalLab.app, "GET", `/api/rooms/${proposalRoom.code}`, { token: proposalGuest.token }), 200);
    const attempt = review.room.round?.attempts.find((item) => item.playerId === proposalGuest.id);
    if (!attempt) throw new Error("attempt missing");
    const nudged = bodyOf(await call(proposalLab.app, "POST", `/api/rooms/${proposalRoom.code}/rounds/${proposalRound.roundId}/attempts/${attempt.id}/nudge`, {
      token: proposalGuest.token,
      body: { proposalIndex: 1, nudgedLineYNorm: 0.49 },
    }), 200);
    const proposalExpiresAt = nudged.room.round?.attempts.find((item) => item.id === attempt.id)?.proposal?.expiresAt;
    if (proposalExpiresAt === undefined) throw new Error("proposal missing");
    const proposalPath = proposalLab.dbPath;
    labs.splice(labs.indexOf(proposalLab), 1);
    await proposalLab.close();
    const expired = await boot({ dbPath: proposalPath, now: proposalExpiresAt, ys: [] });
    labs.push(expired);
    const afterExpiry = bodyOf(await call(expired.app, "GET", `/api/rooms/${proposalRoom.code}`, { token: proposalGuest.token }), 200);
    const expiredAttempt = afterExpiry.room.round?.attempts.find((item) => item.id === attempt.id);
    expect(expiredAttempt?.disputeStatus).toBe("rejected");
    expect(expiredAttempt?.proposal).toBeNull();

    const ttlLab = await boot();
    labs.push(ttlLab);
    const ttlRoom = await openRoom(ttlLab, {}, []);
    const ttlHost = ttlRoom.players[0];
    if (!ttlHost) throw new Error("no host");
    const ttlPath = ttlLab.dbPath;
    labs.splice(labs.indexOf(ttlLab), 1);
    await ttlLab.close();
    const purged = await boot({ dbPath: ttlPath, now: ttlRoom.expiresAt });
    labs.push(purged);
    const gone = await call(purged.app, "GET", `/api/rooms/${ttlRoom.code}`, { token: ttlHost.token });
    expect(gone.statusCode).toBe(404);
  });

  it("hides drinking scores until reveal is off, and passes retakes through", async () => {
    const hidden = await boot({ ys: [0.48] });
    labs.push(hidden);
    const hiddenRoom = await openRoom(hidden, { simultaneousReveal: true }, ["Bea"]);
    const hiddenRound = await beginRound(hidden, hiddenRoom);
    const hiddenLocked = await verifyAndLock(hidden, hiddenRoom, hiddenRound.roundId);
    const host = hiddenRoom.players[0];
    const guest = hiddenRoom.players[1];
    if (!host || !guest) throw new Error("seats missing");
    bodyOf(await call(hidden.app, "POST", `/api/rooms/${hiddenRoom.code}/rounds/${hiddenRound.roundId}/start-drink`, {
      token: host.token,
      body: { expectedVersion: hiddenLocked },
    }), 200);
    bodyOf(await snap(hidden.app, `/api/rooms/${hiddenRoom.code}/rounds/${hiddenRound.roundId}/after-snap`, host.token), 200);
    const masked = bodyOf(await call(hidden.app, "GET", `/api/rooms/${hiddenRoom.code}`, { token: guest.token }), 200);
    expect(masked.room.status).toBe("DRINKING");
    expect(masked.room.round?.attempts.find((item) => item.playerId === host.id)?.scoreQ).toBeNull();

    const open = await boot({ ys: [0.48] });
    labs.push(open);
    const openRoomState = await openRoom(open, { simultaneousReveal: false }, ["Bea"]);
    const openRound = await beginRound(open, openRoomState);
    const openLocked = await verifyAndLock(open, openRoomState, openRound.roundId);
    const openHost = openRoomState.players[0];
    const openGuest = openRoomState.players[1];
    if (!openHost || !openGuest) throw new Error("seats missing");
    bodyOf(await call(open.app, "POST", `/api/rooms/${openRoomState.code}/rounds/${openRound.roundId}/start-drink`, {
      token: openHost.token,
      body: { expectedVersion: openLocked },
    }), 200);
    bodyOf(await snap(open.app, `/api/rooms/${openRoomState.code}/rounds/${openRound.roundId}/after-snap`, openHost.token), 200);
    const shown = bodyOf(await call(open.app, "GET", `/api/rooms/${openRoomState.code}`, { token: openGuest.token }), 200);
    const shownAttempt = shown.room.round?.attempts.find((item) => item.playerId === openHost.id);
    expect(shown.room.status).toBe("DRINKING");
    expect(shownAttempt?.scoreQ).toBe(10000);
    expect(typeof shownAttempt?.signedDelta).toBe("number");

    let cvCalls = 0;
    const retake = await boot({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/health")) return Response.json({ ok: true, backend: "heuristic", modelVersion: "heuristic-dev" });
        cvCalls += 1;
        if (cvCalls === 1) return Response.json({ ok: false, reasonCode: "TOO_DARK" }, { status: 422 });
        return Response.json({ ok: true, verified: true, isGuinness00: false, confidence: 0.9, modelVersion: "heuristic-dev", debug: true });
      },
    });
    labs.push(retake);
    const retakeRoom = await openRoom(retake, {}, ["Bea"]);
    const retakeRound = await beginRound(retake, retakeRoom);
    const retakeHost = retakeRoom.players[0];
    if (!retakeHost) throw new Error("no host");
    const dark = await snap(retake.app, `/api/rooms/${retakeRoom.code}/rounds/${retakeRound.roundId}/before-snap`, retakeHost.token);
    expect(dark.statusCode).toBe(422);
    expect(dark.json()).toMatchObject({ error: { code: "TOO_DARK", retryable: false } });
    const extra = await snap(retake.app, `/api/rooms/${retakeRoom.code}/rounds/${retakeRound.roundId}/before-snap`, retakeHost.token);
    expect(extra.statusCode).toBe(503);
    expect(extra.json()).toMatchObject({ error: { code: "CV_UNAVAILABLE", retryable: true } });
  });

  it("needs two other entrants, rejects a self vote, and lets the host settle a line", async () => {
    const lab = await boot({ ys: [0.48, 0.48, 0.48] });
    labs.push(lab);
    const opened = await openRoom(lab, {}, ["Bea", "Cal"]);
    const round = await beginRound(lab, opened);
    const lockedVersion = await verifyAndLock(lab, opened, round.roundId);
    const [host, guest, third] = opened.players;
    if (!host || !guest || !third) throw new Error("seats missing");
    bodyOf(await call(lab.app, "POST", `/api/rooms/${opened.code}/rounds/${round.roundId}/start-drink`, {
      token: host.token,
      body: { expectedVersion: lockedVersion },
    }), 200);
    for (const player of opened.players) {
      bodyOf(await snap(lab.app, `/api/rooms/${opened.code}/rounds/${round.roundId}/after-snap`, player.token), 200);
    }
    const review = bodyOf(await call(lab.app, "GET", `/api/rooms/${opened.code}`, { token: guest.token }), 200);
    const attempt = review.room.round?.attempts.find((item) => item.playerId === guest.id);
    if (!attempt) throw new Error("attempt missing");
    const nudgeUrl = `/api/rooms/${opened.code}/rounds/${round.roundId}/attempts/${attempt.id}/nudge`;
    const voteUrl = `/api/rooms/${opened.code}/rounds/${round.roundId}/attempts/${attempt.id}/nudge-vote`;
    const otherRound = randomUUID();
    const wrongNudge = await call(lab.app, "POST", nudgeUrl.replace(round.roundId, otherRound), {
      token: guest.token,
      body: { proposalIndex: 1, nudgedLineYNorm: 0.49 },
    });
    expect(wrongNudge.statusCode).toBe(404);
    const proposed = bodyOf(await call(lab.app, "POST", nudgeUrl, {
      token: guest.token,
      body: { proposalIndex: 1, nudgedLineYNorm: 0.49 },
    }), 200);
    expect(proposed.room.round?.attempts.find((item) => item.id === attempt.id)?.proposal?.votesNeeded).toBe(2);
    const wrongVote = await call(lab.app, "POST", voteUrl.replace(round.roundId, otherRound), {
      token: host.token,
      body: { proposalIndex: 1, vote: "approve" },
    });
    expect(wrongVote.statusCode).toBe(404);
    const selfVote = await call(lab.app, "POST", voteUrl, {
      token: guest.token,
      body: { proposalIndex: 1, vote: "approve" },
    });
    expect(selfVote.statusCode).toBe(403);
    const stale = await call(lab.app, "POST", voteUrl, {
      token: third.token,
      body: { proposalIndex: 2, vote: "reject" },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "STALE_PROPOSAL" } });
    const single = bodyOf(await call(lab.app, "POST", voteUrl, {
      token: third.token,
      body: { proposalIndex: 1, vote: "reject" },
    }), 200);
    expect(single.room.round?.attempts.find((item) => item.id === attempt.id)?.proposal?.rejections).toBe(1);
    const approved = bodyOf(await call(lab.app, "POST", voteUrl, {
      token: host.token,
      body: { proposalIndex: 1, vote: "approve" },
    }), 200);
    const adjusted = approved.room.round?.attempts.find((item) => item.id === attempt.id);
    expect(adjusted?.disputeStatus).toBe("table_adjusted");
    expect(adjusted?.scoreQ).not.toBe(10000);
    bodyOf(await call(lab.app, "POST", nudgeUrl, {
      token: guest.token,
      body: { proposalIndex: 2, nudgedLineYNorm: 0.47 },
    }), 200);
    lab.advance(30_000);
    lab.app.reconcile();
    const timedOut = bodyOf(await call(lab.app, "GET", `/api/rooms/${opened.code}`, { token: guest.token }), 200);
    expect(timedOut.room.round?.attempts.find((item) => item.id === attempt.id)?.disputeStatus).toBe("rejected");
  });
});
