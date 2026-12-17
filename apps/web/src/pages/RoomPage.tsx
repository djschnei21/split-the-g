import { useEffect, useState } from "react";
import { ArrowRight, Beer, CheckCircle2, Clock3, LockKeyhole, WifiOff, X } from "lucide-react";
import { CameraCapture } from "../components/CameraCapture";
import { TargetBar } from "../components/TargetBar";
import { DisputeModal } from "../components/DisputeModal";
import { LedgerSummary } from "../components/LedgerSummary";
import { QrInviteCard } from "../components/QrInviteCard";
import { RevealBoard } from "../components/RevealBoard";
import { SideBetPanel } from "../components/SideBetPanel";
import { TablePanel } from "../components/TablePanel";
import { formatMinor } from "@split-the-g/shared";
import { MIN_SETTLE_DELAY_MS } from "../lib/timings";
import { ApiError, type GlassPlacement } from "../lib/api-client";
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
  const {
    snapshot,
    connection,
    presence,
    clock,
    api,
    seat,
    frameAvailable,
    frameToken,
    acceptSnapshot,
    holdFrame,
    dropFrame,
    peekFrame,
    signOut,
  } = roomState;
  const nowMs = useServerNow(clock);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSettle, setConfirmSettle] = useState(false);
  const [aim, setAim] = useState<(GlassPlacement & { canvas: HTMLCanvasElement; width: number; height: number; y: number; roundId: string }) | null>(null);
  const [lineSet, setLineSet] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    setConfirmSettle(false);
    setError(null);
    setLineSet(false);
    setAim((current) => {
      if (current) releaseCanvas(current.canvas);
      return null;
    });
  }, [snapshot?.status, snapshot?.round?.id]);

  if (!snapshot)
    return (
      <main className="panel stack">
        <p role="status">{connection === "offline" ? "Trying to reconnect to the table…" : "Joining the table…"}</p>
        {connection === "offline" ? (
          <button type="button" className="btn" onClick={roomState.resync}>
            Try again
          </button>
        ) : null}
      </main>
    );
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
    const kept = kind === "before" ? shot.canvas : null;
    if (kind === "after" && shot.canvas) {
      holdFrame(shot.canvas, { roomId: room.id, roundId: round.id, viewerId: room.viewerId, commandId: key });
    } else if (!kept) {
      releaseCanvas(shot.canvas);
    }
    let aimed = false;
    await run(async () => {
      try {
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
          throw (
            result.error ??
            new ApiError(0, "NETWORK", true, "Couldn't confirm the photo. Snap again if the round is still open.")
          );
        }
        if (kept && result.placement) {
          setAim({
            ...result.placement,
            canvas: kept,
            width: shot.width,
            height: shot.height,
            y: result.placement.suggestedY,
            roundId: round.id,
          });
          setLineSet(false);
          aimed = true;
        }
      } finally {
        if (!aimed) releaseCanvas(kept);
      }
    });
    shot.bytes.fill(0);
  }

  const version = snapshot.version;
  const { settings, status } = snapshot;
  const activeCount = snapshot.players.filter((player) => player.isActive).length;
  const lobby = status === "LOBBY";
  const sideBets = settings.payoutMode === "side_bets";
  const amount = formatMinor(settings.defaultAnteMinor, settings.unitScale, settings.potUnitLabel);
  const pot =
    round && settings.payoutMode === "winner_takes_pot" && (round.status !== "BEFORE_SNAP" || round.potTotalMinor > 0)
      ? formatMinor(round.potTotalMinor, settings.unitScale, settings.potUnitLabel)
      : null;
  const drinkBlock = startDrinkBlock(snapshot);
  const settleReason = settleBlock(snapshot, nowMs);
  const showLedger = snapshot.status === "SETTLED" || snapshot.balances.length > 0 || snapshot.lastSettlement !== null;
  const stage = {
    LOBBY: "Room lobby",
    BEFORE_SNAP: "Before the pint",
    DRINKING: "Drinking",
    REVIEW: "Review scores",
    SETTLED: "Round results",
  }[status];

  return (
    <main className="stack room">
      {connection === "offline" ? (
        <p className="notice flex gap-2" role="status">
          <WifiOff size={20} /> Reconnecting…
        </p>
      ) : null}
      {warning ? <p className="notice">{warning}</p> : null}
      {error ? (
        <div className="row room-error" role="alert">
          <span>{error}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss error" onClick={() => setError(null)}>
            <X />
          </button>
        </div>
      ) : null}
      <header className="stage">
        {!lobby && round ? (
          <p className="eyebrow">
            Round {round.roundNumber}
            {pot ? ` · Pot ${pot}` : ""}
          </p>
        ) : null}
        <h1 aria-live="polite">{stage}</h1>
        <p className="muted">
          {modeLabel(settings.payoutMode)} · {sideBets ? settings.potUnitLabel : `${amount} each`}
          <br />
          {variantLabel(settings.scoringVariant)} · {formatRemain(settings.drinkWindowSec * 1000)} window
        </p>
      </header>
      {claimAvailable(snapshot, presence, nowMs) ? (
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() =>
            void run(async () =>
              acceptSnapshot(await api.claimHost(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version })),
            )
          }
        >
          Claim host
        </button>
      ) : null}
      {lobby ? <QrInviteCard code={snapshot.code} /> : null}
      {lobby && !host ? (
        <p className="success">
          <CheckCircle2 /> You're in. Waiting for the host to start.
        </p>
      ) : null}
      {lobby && host ? (
        <button
          type="button"
          className="btn primary"
          disabled={busy || activeCount < 2}
          onClick={() =>
            void run(async () =>
              acceptSnapshot(await api.startRound(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version })),
            )
          }
        >
          Start round <ArrowRight />
        </button>
      ) : null}
      {round?.status === "BEFORE_SNAP" ? (
        <>
          {!mine ? (
            <CameraCapture title="Full pint check" after={false} retake={!!error} busy={busy} onShot={(shot) => onShot("before", shot)} />
          ) : null}
          {aim && aim.roundId === round.id && !mine?.wagerLocked ? (
            <TargetBar
              source={aim.canvas}
              imageWidth={aim.width}
              imageHeight={aim.height}
              glassTop={aim.glassTop}
              glassBottom={aim.glassBottom}
              snapped={aim.snapped && aim.y === aim.suggestedY}
              variant={settings.scoringVariant}
              y={aim.y}
              busy={busy}
              onY={(y) => {
                setLineSet(false);
                setAim((current) => (current ? { ...current, y } : current));
              }}
              onConfirm={() => {
                const span = aim.glassBottom - aim.glassTop;
                const glassT = span > 0 ? Math.min(1, Math.max(0, (aim.y - aim.glassTop) / span)) : 0;
                void run(async () => {
                  acceptSnapshot(await api.setTarget(seat.code, round.id, seat.token, crypto.randomUUID(), glassT));
                  setLineSet(true);
                });
              }}
            />
          ) : null}
          <section className="panel stack wager">
            {mine ? (
              <p className="success" role="status">
                <CheckCircle2 />
                {mine.wagerLocked ? "You're ready." : "Full pint verified."}
                {mine.isGuinness00 ? " · Guinness 0.0" : ""}
              </p>
            ) : null}
            <div>
              <h2>{mine?.wagerLocked ? "Wager locked" : "Your wager"}</h2>
              {exposureLines(snapshot).map((line, i) => (
                <p className={i ? "muted" : ""} key={line}>
                  {line}
                </p>
              ))}
            </div>
            {mine && !mine.wagerLocked && (!aim || lineSet) ? (
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    acceptSnapshot(await api.lockWager(seat.code, round.id, seat.token, crypto.randomUUID()));
                    setAim((current) => {
                      if (current) releaseCanvas(current.canvas);
                      return null;
                    });
                  })
                }
              >
                <LockKeyhole /> {sideBets ? "Ready to bet" : "Lock wager"}
              </button>
            ) : null}
            <div className="row">
              <strong>
                {lockedCount(snapshot)} of {activeCount} ready
              </strong>
              {sideBets ? <span className="muted">{acceptedBetCount(snapshot)} accepted bets</span> : null}
            </div>
            {mine?.wagerLocked && !host ? <p className="muted">Wait for the host to call Sláinte before you sip.</p> : null}
          </section>
          {sideBets ? (
            <SideBetPanel
              room={snapshot}
              busy={busy}
              onPropose={(body) =>
                run(async () =>
                  acceptSnapshot(await api.proposeBet(seat.code, round.id, seat.token, crypto.randomUUID(), body)),
                )
              }
              onRespond={(betId, action) =>
                run(async () =>
                  acceptSnapshot(await api.respondBet(seat.code, round.id, betId, seat.token, crypto.randomUUID(), action)),
                )
              }
            />
          ) : null}
          {host ? (
            <div className="space-y-2 text-center">
              <button
                type="button"
                className="btn primary"
                disabled={busy || drinkBlock !== null}
                onClick={() =>
                  void run(async () =>
                    acceptSnapshot(
                      await api.startDrink(seat.code, round.id, seat.token, crypto.randomUUID(), {
                        expectedVersion: version,
                      }),
                    ),
                  )
                }
              >
                <Beer /> Sláinte
              </button>
              <p className="muted">{drinkBlock ?? "Starts the timer. Anyone not locked in will watch."}</p>
              <button
                type="button"
                className="btn quiet danger"
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    acceptSnapshot(
                      await api.cancelRound(seat.code, round.id, seat.token, crypto.randomUUID(), {
                        expectedVersion: version,
                      }),
                    ),
                  )
                }
              >
                Cancel round
              </button>
            </div>
          ) : null}
          <QrInviteCard code={snapshot.code} />
        </>
      ) : null}
      {round?.status === "DRINKING" ? (
        <>
          {round.drinkDeadlineAt !== null ? (
            <div role="timer" className="timer row" data-urgent={round.drinkDeadlineAt - nowMs <= 20_000}>
              <span className="flex items-center gap-2">
                <Clock3 /> Time left
              </span>
              <strong>{formatRemain(round.drinkDeadlineAt - nowMs)}</strong>
            </div>
          ) : null}
          {isFinishing(snapshot, nowMs) ? (
            <p className="notice" role="status">
              Finishing submissions
            </p>
          ) : null}
          {isSpectator(snapshot) ? <p className="notice">You're watching this round.</p> : null}
          {mine?.wagerLocked && !mine.afterSubmitted ? (
            <CameraCapture title="Photograph the split" after retake={!!error} busy={busy} onShot={(shot) => onShot("after", shot)} />
          ) : null}
          {mine?.afterSubmitted && round.simultaneousReveal ? (
            <p className="success" role="status">
              <CheckCircle2 /> Photo sent. Scores stay hidden until everyone is in.
            </p>
          ) : null}
          <RevealBoard room={snapshot} />
        </>
      ) : null}
      {round?.status === "REVIEW" ? (
        <>
          <RevealBoard key={round.id} room={snapshot} />
          <DisputeModal
            key={`${frameToken}:${mine?.nudgeCount ?? 0}`}
            room={snapshot}
            nowMs={nowMs}
            frame={frame}
            busy={busy}
            onNudge={(body) =>
              run(async () => {
                if (!mine) return;
                acceptSnapshot(await api.nudge(seat.code, round.id, mine.id, seat.token, crypto.randomUUID(), body));
              })
            }
            onVote={(attemptId, body) =>
              run(async () =>
                acceptSnapshot(await api.voteNudge(seat.code, round.id, attemptId, seat.token, crypto.randomUUID(), body)),
              )
            }
          />
          {host ? (
            <form
              className="panel stack"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () =>
                  acceptSnapshot(
                    await api.settle(seat.code, round.id, seat.token, crypto.randomUUID(), { expectedVersion: version }),
                  ),
                );
              }}
            >
              <h2>Ready to settle?</h2>
              <p className="muted">Settling closes review and records the scores.</p>
              {settleReason ? (
                <p className="notice">
                  {round.reviewStartedAt !== null && nowMs < round.reviewStartedAt + MIN_SETTLE_DELAY_MS
                    ? `Earliest settlement in ${formatRemain(round.reviewStartedAt + MIN_SETTLE_DELAY_MS - nowMs)}`
                    : settleReason}
                </p>
              ) : null}
              <label className="check confirm">
                <input
                  type="checkbox"
                  checked={confirmSettle}
                  onChange={(event) => setConfirmSettle(event.target.checked)}
                />
                The table has seen the scores
              </label>
              <button type="submit" className="btn primary" disabled={busy || !confirmSettle || settleReason !== null}>
                Settle round
              </button>
            </form>
          ) : null}
        </>
      ) : null}
      {round?.status === "SETTLED" ? <RevealBoard room={snapshot} /> : null}
      {showLedger ? <LedgerSummary room={snapshot} /> : null}
      {host && snapshot.status === "SETTLED" ? (
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() =>
            void run(async () =>
              acceptSnapshot(await api.startRound(seat.code, seat.token, crypto.randomUUID(), { expectedVersion: version })),
            )
          }
        >
          Next round <ArrowRight />
        </button>
      ) : null}
      <TablePanel room={snapshot} busy={busy} run={run} />
    </main>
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
