import { useState } from "react";
import { formatMinor, formatScore, type RoomSnapshot } from "@split-the-g/shared";
import { readMinor, readThreshold } from "../lib/amounts";
import type { SideBetBody } from "../lib/api-client";
import { seatById } from "../lib/room-view";

type Props = {
  room: RoomSnapshot;
  busy: boolean;
  onPropose: (body: SideBetBody) => Promise<void>;
  onRespond: (betId: string, action: "accept" | "decline" | "cancel") => Promise<void>;
};

export function SideBetPanel({ room, busy, onPropose, onRespond }: Props) {
  const round = room.round;
  const [counterpartyId, setCounterpartyId] = useState("");
  const [betType, setBetType] = useState<"head_to_head" | "score_threshold">("head_to_head");
  const [targetId, setTargetId] = useState("");
  const [threshold, setThreshold] = useState("90.00");
  const [stake, setStake] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!round) return null;
  const locked = round.attempts.filter((attempt) => attempt.wagerLocked);
  const others = locked.filter((attempt) => attempt.playerId !== room.viewerId);
  const mineLocked = locked.some((attempt) => attempt.playerId === room.viewerId);

  async function propose() {
    setError(null);
    const stakeAmountMinor = readMinor(stake, room.settings.unitScale);
    if (stakeAmountMinor === null || stakeAmountMinor < 1 || stakeAmountMinor > 1_000_000) {
      setError("Enter a stake in the room's unit.");
      return;
    }
    if (!counterpartyId) {
      setError("Choose who you're betting.");
      return;
    }
    const body: SideBetBody = { counterpartyPlayerId: counterpartyId, betType, stakeAmountMinor };
    if (betType === "score_threshold") {
      const thresholdQ = readThreshold(threshold);
      if (thresholdQ === null || !targetId) {
        setError("A threshold bet needs a player and a score from 0.00 to 100.00.");
        return;
      }
      body.targetPlayerId = targetId;
      body.thresholdQ = thresholdQ;
    }
    await onPropose(body);
  }

  const names = (id: string) => seatById(room, id)?.nickname ?? "Player";
  const groups = [
    ["Proposed", round.sideBets.filter((bet) => bet.status === "proposed")],
    ["Accepted", round.sideBets.filter((bet) => bet.status === "accepted")],
    ["Closed", round.sideBets.filter((bet) => bet.status === "declined" || bet.status === "canceled" || bet.status === "voided" || bet.status === "settled")],
  ] as const;

  return (
    <section className="space-y-3" aria-label="Side bets">
      <h2 className="text-xl font-semibold">Side bets</h2>
      {mineLocked ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void propose();
          }}
        >
          <label className="block text-sm">
            Opponent
            <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={counterpartyId} onChange={(event) => setCounterpartyId(event.target.value)}>
              <option value="">Choose</option>
              {others.map((attempt) => (
                <option key={attempt.playerId} value={attempt.playerId}>
                  {names(attempt.playerId)}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="space-y-2">
            <legend className="text-sm">Bet</legend>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="bet-type" checked={betType === "head_to_head"} onChange={() => setBetType("head_to_head")} />
              Higher score wins
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="bet-type" checked={betType === "score_threshold"} onChange={() => setBetType("score_threshold")} />
              Score threshold
            </label>
          </fieldset>
          {betType === "score_threshold" ? (
            <>
              <label className="block text-sm">
                Player
                <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                  <option value="">Choose</option>
                  {locked.map((attempt) => (
                    <option key={attempt.playerId} value={attempt.playerId}>
                      {names(attempt.playerId)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Threshold
                <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" inputMode="decimal" value={threshold} onChange={(event) => setThreshold(event.target.value)} />
              </label>
            </>
          ) : null}
          <label className="block text-sm">
            Stake ({room.settings.potUnitLabel})
            <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" inputMode="decimal" value={stake} onChange={(event) => setStake(event.target.value)} />
          </label>
          {error ? <p className="text-gold" role="alert">{error}</p> : null}
          <button type="submit" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50" disabled={busy}>
            Propose bet
          </button>
        </form>
      ) : (
        <p>Lock in with Ready to bet before you propose.</p>
      )}
      {groups.map(([label, bets]) => (
        <div key={label}>
          <h3 className="font-semibold">{label}</h3>
          {bets.length === 0 ? <p className="text-sm text-cream/70">None</p> : null}
          <ul className="space-y-2">
            {bets.map((bet) => {
              const sentence = bet.betType === "score_threshold" && bet.thresholdQ !== null && bet.targetPlayerId
                ? `${names(bet.proposerPlayerId)} wins if ${names(bet.targetPlayerId)} ≥ ${formatScore(bet.thresholdQ)}; otherwise ${names(bet.counterpartyPlayerId)} wins`
                : `${names(bet.proposerPlayerId)} vs ${names(bet.counterpartyPlayerId)}: higher score wins`;
              const mine = bet.proposerPlayerId === room.viewerId;
              const counter = bet.counterpartyPlayerId === room.viewerId;
              return (
                <li key={bet.id} className="rounded-xl border border-cream/15 p-3 text-sm">
                  <p>{sentence}</p>
                  <p>Stake {formatMinor(bet.stakeAmountMinor, room.settings.unitScale, room.settings.potUnitLabel)} each side. {bet.status}</p>
                  {bet.status === "proposed" && counter ? (
                    <div className="mt-2 flex gap-2">
                      <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" disabled={busy} onClick={() => void onRespond(bet.id, "accept")}>Accept</button>
                      <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" disabled={busy} onClick={() => void onRespond(bet.id, "decline")}>Decline</button>
                    </div>
                  ) : null}
                  {bet.status === "proposed" && mine ? (
                    <button type="button" className="mt-2 min-h-11 rounded-full border border-cream/40 px-4" disabled={busy} onClick={() => void onRespond(bet.id, "cancel")}>Cancel bet</button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
