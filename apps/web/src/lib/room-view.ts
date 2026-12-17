import { formatMinor, type Attempt, type RoomSnapshot } from "@split-the-g/shared";
import { EXPIRY_WARNING_MS, LOSER_EXPOSURE_MULTIPLIER, MIN_SETTLE_DELAY_MS, REVIEW_WINDOW_MS } from "./timings";

type Seat = RoomSnapshot["players"][number];

export function serverNowEstimate(clock: { serverNow: number; localNow: number } | null, now = Date.now()): number {
  if (!clock) return now;
  return clock.serverNow + (now - clock.localNow);
}

export function seatById(room: RoomSnapshot, playerId: string): Seat | undefined {
  return room.players.find((seat) => seat.id === playerId);
}

export function myAttempt(room: RoomSnapshot): Attempt | null {
  return room.round?.attempts.find((attempt) => attempt.playerId === room.viewerId) ?? null;
}

export function isHost(room: RoomSnapshot): boolean {
  return room.hostPlayerId === room.viewerId;
}

export function isSpectator(room: RoomSnapshot): boolean {
  const round = room.round;
  if (!round) return false;
  if (round.status !== "DRINKING" && round.status !== "REVIEW" && round.status !== "SETTLED") return false;
  return myAttempt(room)?.wagerLocked !== true;
}

export function lockedCount(room: RoomSnapshot): number {
  return room.round?.attempts.filter((attempt) => attempt.wagerLocked).length ?? 0;
}

export function acceptedBetCount(room: RoomSnapshot): number {
  return room.round?.sideBets.filter((bet) => bet.status === "accepted").length ?? 0;
}

export function isFinishing(room: RoomSnapshot, nowMs: number): boolean {
  const round = room.round;
  if (!round || round.status !== "DRINKING" || round.drinkDeadlineAt === null) return false;
  if (nowMs < round.drinkDeadlineAt) return false;
  return round.attempts.some((attempt) => attempt.wagerLocked && !attempt.afterSubmitted);
}

export function settleBlock(room: RoomSnapshot, nowMs: number): string | null {
  const round = room.round;
  if (!round || round.status !== "REVIEW") return "Scores are not in review.";
  if (!isHost(room)) return "Only the host can settle.";
  if (round.reviewStartedAt === null || nowMs < round.reviewStartedAt + MIN_SETTLE_DELAY_MS) {
    return "Wait at least 15 seconds so the table can look.";
  }
  if (round.attempts.some((attempt) => attempt.proposal)) return "Resolve the open line adjustment first.";
  return null;
}

export function canProposeNudge(room: RoomSnapshot, nowMs: number): boolean {
  const round = room.round;
  const attempt = myAttempt(room);
  if (!round || round.status !== "REVIEW" || !attempt?.afterSubmitted || !attempt.ownReview) return false;
  if (attempt.proposal || attempt.nudgeCount >= 2) return false;
  if (round.reviewStartedAt === null || nowMs >= round.reviewStartedAt + REVIEW_WINDOW_MS) return false;
  return true;
}

export function claimAvailable(room: RoomSnapshot, presence: { claimCandidateId: string | null; claimAt: number | null } | null, nowMs: number): boolean {
  if (!presence || presence.claimCandidateId !== room.viewerId) return false;
  if (presence.claimAt !== null && nowMs < presence.claimAt) return false;
  return true;
}

export function expiryWarning(room: RoomSnapshot, nowMs: number): string | null {
  const remain = room.expiresAt - nowMs;
  if (remain <= 0) return "This room has expired.";
  if (remain <= EXPIRY_WARNING_MS) return "This room expires in under 10 minutes. Settle up before then.";
  return null;
}

export function exposureLines(room: RoomSnapshot): string[] {
  const settings = room.settings;
  const ante = room.round?.anteAmountMinor ?? settings.defaultAnteMinor;
  const amount = formatMinor(ante, settings.unitScale, settings.potUnitLabel);
  if (settings.payoutMode === "side_bets") {
    return ["No common ante. Lock in with Ready to bet, then propose side bets.", "A missing after-photo makes a scoreless seat and voids bets that needed that score."];
  }
  if (settings.payoutMode === "loser_buys_round") {
    const worst = formatMinor(LOSER_EXPOSURE_MULTIPLIER * ante, settings.unitScale, settings.potUnitLabel);
    return [
      `Loser buys the round at ${amount} a person.`,
      `If you finish last in a full room, you could owe ${worst}.`,
      "A missing after-photo forfeits. It is not scored as zero.",
    ];
  }
  return [`Everyone antes ${amount}. The best score takes the pot.`, "A missing after-photo forfeits. It is not scored as zero."];
}

export function startDrinkBlock(room: RoomSnapshot): string | null {
  if (!isHost(room)) return "Only the host can start the round.";
  if (room.round?.status !== "BEFORE_SNAP") return "The round is not waiting on photos.";
  if (lockedCount(room) < 2) return "At least two players need to lock in.";
  if (room.settings.payoutMode === "side_bets" && acceptedBetCount(room) < 1) return "Accept at least one side bet first.";
  return null;
}
