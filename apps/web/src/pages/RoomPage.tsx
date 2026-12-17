import { useEffect, useState } from "react";
import { CameraCapture } from "../components/CameraCapture";
import { DisputeModal } from "../components/DisputeModal";
import { LedgerSummary } from "../components/LedgerSummary";
import { QrInviteCard } from "../components/QrInviteCard";
import { RevealBoard } from "../components/RevealBoard";
import { SideBetPanel } from "../components/SideBetPanel";
import { formatMinor, type ScoringVariant } from "@split-the-g/shared";
import { readMinor } from "../lib/amounts";
import { ApiError } from "../lib/api-client";
import { releaseCanvas, type CaptureFrame } from "../lib/camera";
import { messageFor } from "../lib/messages";
import {
  acceptedBetCount,
  claimAvailable,
  expiryWarning,
  exposureLines,
  isFinishing,
  isHost,
  isSpectator,
  lockedCount,
  myAttempt,
  serverNowEstimate,
  settleBlock,
  startDrinkBlock,
} from "../lib/room-view";
import { followSnap } from "../lib/snap-flow";
import { modeLabel, variantLabel } from "../lib/terms";
import { useRoom } from "../state/room-context";

export function RoomPage() {
  const roomState = useRoom();
  const { snapshot, connection, presence, clock, api, seat, frameAvailable, frameToken, acceptSnapshot, holdFrame, dropFrame, peekFrame, signOut } = roomState;
  const nowMs = useServerNow(clock);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSettle, setConfirmSettle] = useState(false);
  const [ante, setAnte] = useState("");
  const [variant, setVariant] = useState<ScoringVariant>("g_crossbar");
  const [seconds, setSeconds] = useState("180");
  const [reveal, setReveal] = useState(true);

  useEffect(() => {
    if (!snapshot) return;
    setAnte(snapshot.settings.unitScale === 100
      ? formatMinor(snapshot.settings.defaultAnteMinor, 100, "").replace(snapshot.settings.potUnitLabel, "")
      : String(snapshot.settings.defaultAnteMinor));
    setVariant(snapshot.settings.scoringVariant);
    setSeconds(String(snapshot.settings.drinkWindowSec));
    setReveal(snapshot.settings.simultaneousReveal);
  }, [snapshot]);

  if (!snapshot) return <p>Joining the table…</p>;
  const round = snapshot.round;
  const mine = myAttempt(snapshot);
  const host = isHost(snapshot);
  const warning = expiryWarning(snapshot, nowMs);
  const frame = frameAvailable ? peekFrame() : null;

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (caught) {
      if (caught instanceof ApiError && (caught.code === "INVALID_SESSION" || caught.status === 401)) {
        signOut(messageFor(caught));
        return;
      }
      if (caught instanceof ApiError && (caught.code === "ROOM_EXPIRED" || caught.status === 410)) {
        signOut(messageFor(caught));
        return;
      }
      if (caught instanceof ApiError && caught.code === "STALE_ROOM") {
        try {
          acceptSnapshot(await api.getRoom(seat.code, seat.token));
        } catch {
          /* the banner still explains the stale action */
        }
      }
      setError(caught instanceof ApiError ? messageFor(caught) : "Something went wrong. Check the room and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onShot(kind: "before" | "after", shot: CaptureFrame) {
    const room = snapshot;
    if (!room || !round) {
      releaseCanvas(shot.canvas);
      shot.bytes.fill(0);
      return;
    }
    const key = crypto.randomUUID();
    if (kind === "after" && shot.canvas) {
      holdFrame(shot.canvas, { roomId: room.id, roundId: round.id, viewerId: room.viewerId, commandId: key });
    } else {
      releaseCanvas(shot.canvas);
    }
    await run(async () => {
      const result = await followSnap({
        post: () =>
          kind === "before"
            ? api.beforeSnap(seat.code, round.id, seat.token, key, shot.bytes)
            : api.afterSnap(seat.code, round.id, seat.token, key, shot.bytes),
        resync: () => api.getRoom(seat.code, seat.token),
        isCommitted: (next) => {
          const attempt = next.round?.attempts.find((item) => item.playerId === next.viewerId);
          return kind === "before" ? attempt?.beforeVerified === true : attempt?.afterSubmitted === true;
        },
      });
      if (result.room) acceptSnapshot(result.room);
      if (result.status !== "committed") {
        dropFrame();
        throw result.error ?? new ApiError(0, "NETWORK", true, "Couldn't confirm the photo. Snap again if the round is still open.");
      }
    });
    shot.bytes.fill(0);
  }

  const version = snapshot.version;
  const activeOthers = snapshot.players.filter((player) => player.isActive && player.id !== snapshot.viewerId);
  const drinkBlock = startDrinkBlock(snapshot);
  const settleReason = settleBlock(snapshot, nowMs);
  const showLedger = snapshot.status === "SETTLED" || snapshot.balances.length > 0 || snapshot.lastSettlement !== null;
  const lockLabel = snapshot.settings.payoutMode === "side_bets" ? "Ready to bet" : "Lock wager";

  return (
    <div className="space-y-5">
      {connection === "offline" ? (
        <p className="rounded-full border border-gold/50 px-3 py-2 text-sm" role="status">
          Reconnecting...
        </p>
      ) : null}
      {warning ? <p className="text-gold">{warning}</p> : null}
      {error ? <p className="text-gold" role="alert">{error}</p> : null}
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold">{modeLabel(snapshot.settings.payoutMode)}</h1>
        <p>
          {variantLabel(snapshot.settings.scoringVariant)} · {snapshot.settings.potUnitLabel} · {snapshot.status}
          {round ? ` · round ${round.roundNumber}` : ""}
        </p>
        {round && snapshot.settings.payoutMode === "winner_takes_pot" ? <p>Pot {formatMinor(round.potTotalMinor, snapshot.settings.unitScale, snapshot.settings.potUnitLabel)}</p> : null}
      </section>
      <section aria-label="Players">
        <h2 className="text-lg font-semibold">Players</h2>
        <ul className="space-y-2">
          {snapshot.players.map((player) => {
            const attempt = round?.attempts.find((item) => item.playerId === player.id);
            const online = presence?.onlinePlayerIds.includes(player.id);
            return (
              <li key={player.id} className="flex items-center justify-between gap-2">
                <span>
                  {player.avatarEmoji} {player.nickname}
                  {player.id === snapshot.hostPlayerId ? " · Host" : ""}
                  {player.id === snapshot.viewerId ? " · You" : ""}
                  {!player.isActive ? " · Left" : ""}
                  {presence ? ` · ${online ? "Online" : "Offline"}` : ""}
                  {attempt ? ` · ${attemptLabel(snapshot.status, attempt.wagerLocked, attempt.afterSubmitted, attempt.scoreQ)}` : round?.status === "BEFORE_SNAP" ? " · Needs a photo" : ""}
                </span>
                {host && player.id !== snapshot.viewerId && player.isActive && (snapshot.status === "LOBBY" || snapshot.status === "SETTLED") ? (
                  <button type="button" className="min-h-11 rounded-full border border-cream/40 px-3 text-sm" disabled={busy} onClick={() => void run(async () => acceptSnapshot(await api.kick(seat.code, player.id, seat.token, crypto.randomUUID(), { expectedVersion: version })))}>
                    Remove
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      {(snapshot.status === "LOBBY" || snapshot.status === "BEFORE_SNAP") ? <QrInviteCard code={snapshot.code} /> : null}
      {claimAvailable(snapshot, presence, nowMs) ? (
        <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" disabled={busy} onClick={() => void run(async () => acceptSnapshot(await api.claimHost(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version })))}>
          Claim host
        </button>
      ) : null}
      {host && activeOthers.length > 0 ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const newHostPlayerId = String(data.get("host") ?? "");
            if (!newHostPlayerId) return;
            void run(async () => acceptSnapshot(await api.transferHost(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version, newHostPlayerId })));
          }}
        >
          <label className="text-sm">
            Hand over host
            <select name="host" className="mt-1 min-h-11 rounded-xl border border-cream/30 bg-stout px-3">
              {activeOthers.map((player) => (
                <option key={player.id} value={player.id}>{player.nickname}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="min-h-11 rounded-full border border-cream/40 px-4" disabled={busy}>Transfer host</button>
        </form>
      ) : null}
      {host && (snapshot.status === "LOBBY" || snapshot.status === "SETTLED") ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const windowSec = Number(seconds);
              const anteMinor = snapshot.settings.payoutMode === "side_bets" ? 0 : readMinor(ante, snapshot.settings.unitScale);
              if (snapshot.settings.payoutMode !== "side_bets" && (anteMinor === null || anteMinor < 1 || anteMinor > 1_000_000)) {
                throw new ApiError(400, "BAD_RESPONSE", false, "Enter the common amount for this room.");
              }
              if (!Number.isInteger(windowSec) || windowSec < 60 || windowSec > 600) {
                throw new ApiError(400, "BAD_RESPONSE", false, "The drink window is a whole number of seconds from 60 to 600.");
              }
              acceptSnapshot(await api.patchSettings(seat.code, seat.token, crypto.randomUUID(), {
                expectedVersion: version,
                defaultAnteMinor: anteMinor ?? 0,
                scoringVariant: variant,
                drinkWindowSec: windowSec,
                simultaneousReveal: reveal,
              }));
            });
          }}
        >
          <h2 className="text-lg font-semibold">Room settings</h2>
          {snapshot.settings.payoutMode !== "side_bets" ? (
            <label className="block text-sm">
              Amount
              <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" value={ante} onChange={(event) => setAnte(event.target.value)} />
            </label>
          ) : null}
          <label className="block text-sm">
            Target
            <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={variant} onChange={(event) => setVariant(event.target.value as ScoringVariant)}>
              <option value="g_crossbar">Through the G</option>
              <option value="bottom_of_harp">Bottom of the harp</option>
              <option value="top_of_guinness">Top of GUINNESS</option>
            </select>
          </label>
          <label className="block text-sm">
            Drink window (seconds)
            <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" value={seconds} onChange={(event) => setSeconds(event.target.value)} />
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={reveal} onChange={(event) => setReveal(event.target.checked)} />
            Reveal scores together
          </label>
          <button type="submit" className="min-h-11 rounded-full border border-cream/40 px-4" disabled={busy}>Save settings</button>
        </form>
      ) : null}
      {snapshot.status === "LOBBY" && host ? (
        <button
          type="button"
          className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50"
          disabled={busy || snapshot.players.filter((player) => player.isActive).length < 2}
          onClick={() => void run(async () => acceptSnapshot(await api.startRound(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version })))}
        >
          Start round
        </button>
      ) : null}
      {round?.status === "BEFORE_SNAP" ? (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Before the pint</h2>
          {exposureLines(snapshot).map((line) => <p key={line}>{line}</p>)}
          <p>{lockedCount(snapshot)} ready{snapshot.settings.payoutMode === "side_bets" ? ` · ${acceptedBetCount(snapshot)} accepted bets` : ""}</p>
          {!mine ? <CameraCapture title="Full pint check" retain={false} busy={busy} onShot={(shot) => onShot("before", shot)} /> : null}
          {mine && !mine.wagerLocked ? (
            <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" disabled={busy} onClick={() => void run(async () => acceptSnapshot(await api.lockWager(seat.code, round.id, seat.token, crypto.randomUUID())))}>
              {lockLabel}
            </button>
          ) : null}
          {mine?.wagerLocked ? <p>You're ready.</p> : null}
          {mine?.isGuinness00 ? <p>Guinness 0.0</p> : null}
          {snapshot.settings.payoutMode === "side_bets" ? (
            <SideBetPanel
              room={snapshot}
              busy={busy}
              onPropose={(body) => run(async () => acceptSnapshot(await api.proposeBet(seat.code, round.id, seat.token, crypto.randomUUID(), body)))}
              onRespond={(betId, action) => run(async () => acceptSnapshot(await api.respondBet(seat.code, round.id, betId, seat.token, crypto.randomUUID(), action)))}
            />
          ) : null}
          {host ? (
            <>
              <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50" disabled={busy || drinkBlock !== null} onClick={() => void run(async () => acceptSnapshot(await api.startDrink(seat.code, round.id, seat.token, crypto.randomUUID(), { expectedVersion: version })))}>
                Sláinte
              </button>
              {drinkBlock ? <p className="text-sm">{drinkBlock}</p> : null}
              <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" disabled={busy} onClick={() => void run(async () => acceptSnapshot(await api.cancelRound(seat.code, round.id, seat.token, crypto.randomUUID(), { expectedVersion: version })))}>
                Cancel round
              </button>
            </>
          ) : null}
        </section>
      ) : null}
      {round?.status === "DRINKING" ? (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Drinking</h2>
          {round.drinkDeadlineAt !== null ? <p>Time left {formatRemain(round.drinkDeadlineAt - nowMs)}</p> : null}
          {isFinishing(snapshot, nowMs) ? <p>Finishing submissions</p> : null}
          {isSpectator(snapshot) ? <p>You're watching this round.</p> : null}
          {mine?.wagerLocked && !mine.afterSubmitted ? <CameraCapture title="Photograph the split" retain busy={busy} onShot={(shot) => onShot("after", shot)} /> : null}
          {mine?.afterSubmitted && round.simultaneousReveal ? <p>Photo sent. Scores stay hidden until everyone is in.</p> : null}
          <RevealBoard room={snapshot} />
        </section>
      ) : null}
      {round?.status === "REVIEW" ? (
        <section className="space-y-4">
          <RevealBoard key={round.id} room={snapshot} />
          <DisputeModal
            key={frameToken}
            room={snapshot}
            nowMs={nowMs}
            frame={frame}
            busy={busy}
            onNudge={(body) => run(async () => {
              if (!mine) return;
              acceptSnapshot(await api.nudge(seat.code, round.id, mine.id, seat.token, crypto.randomUUID(), body));
            })}
            onVote={(attemptId, body) => run(async () => acceptSnapshot(await api.voteNudge(seat.code, round.id, attemptId, seat.token, crypto.randomUUID(), body)))}
          />
          {host ? (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => acceptSnapshot(await api.settle(seat.code, round.id, seat.token, crypto.randomUUID(), { expectedVersion: version })));
              }}
            >
              <p>Settling closes review and records the scores.</p>
              {settleReason ? <p>{settleReason}</p> : null}
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={confirmSettle} onChange={(event) => setConfirmSettle(event.target.checked)} />
                The table has seen the scores
              </label>
              <button type="submit" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50" disabled={busy || !confirmSettle || settleReason !== null}>
                Settle round
              </button>
            </form>
          ) : null}
        </section>
      ) : null}
      {round?.status === "SETTLED" ? <RevealBoard room={snapshot} /> : null}
      {showLedger ? <LedgerSummary room={snapshot} /> : null}
      {host && snapshot.status === "SETTLED" ? (
        <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" disabled={busy} onClick={() => void run(async () => acceptSnapshot(await api.startRound(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version })))}>
          Next round
        </button>
      ) : null}
      {!host && (snapshot.status === "LOBBY" || snapshot.status === "SETTLED") ? (
        <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" disabled={busy} onClick={() => void run(async () => {
          await api.leave(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version });
          signOut("You left the room.");
        })}>
          Leave room
        </button>
      ) : null}
      {!host && snapshot.status !== "LOBBY" && snapshot.status !== "SETTLED" ? <p className="text-sm">You can leave between rounds.</p> : null}
    </div>
  );
}

function useServerNow(clock: { serverNow: number; localNow: number } | null): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  return serverNowEstimate(clock, tick);
}

function formatRemain(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function attemptLabel(status: string, locked: boolean, submitted: boolean, scoreQ: number | null): string {
  if (status === "BEFORE_SNAP") return locked ? "Ready" : "Photo checked";
  if (status === "DRINKING") return submitted ? "Photo sent" : locked ? "Drinking" : "Watching";
  if (!submitted) return "No score";
  if (scoreQ === null) return "Photo sent";
  return "Scored";
}
