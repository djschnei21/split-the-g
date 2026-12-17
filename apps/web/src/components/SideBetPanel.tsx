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
    [
      "Closed",
      round.sideBets.filter(
        (bet) =>
          bet.status === "declined" || bet.status === "canceled" || bet.status === "voided" || bet.status === "settled",
      ),
    ],
  ] as const;

  return (
    <section className="panel stack bets" aria-label="Side bets">
      <h2>Side bets</h2>
      {mineLocked && others.length > 0 ? (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void propose();
          }}
        >
          <label>
            Opponent
            <select value={counterpartyId} onChange={(event) => setCounterpartyId(event.target.value)}>
              <option value="">Choose a player</option>
              {others.map((attempt) => (
                <option key={attempt.playerId} value={attempt.playerId}>
                  {names(attempt.playerId)}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="space-y-2">
            <legend>Bet</legend>
            <label className="check">
              <input
                type="radio"
                name="bet-type"
                checked={betType === "head_to_head"}
                onChange={() => setBetType("head_to_head")}
              />
              Higher score wins
            </label>
            <label className="check">
              <input
                type="radio"
                name="bet-type"
                checked={betType === "score_threshold"}
                onChange={() => setBetType("score_threshold")}
              />
              Score threshold
            </label>
          </fieldset>
          {betType === "score_threshold" ? (
            <>
              <label>
                Player
                <select value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                  <option value="">Choose</option>
                  {locked.map((attempt) => (
                    <option key={attempt.playerId} value={attempt.playerId}>
                      {names(attempt.playerId)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Threshold
                <input inputMode="decimal" value={threshold} onChange={(event) => setThreshold(event.target.value)} />
              </label>
              <p className="muted">You win if this player meets or beats the threshold. Otherwise your opponent wins.</p>
            </>
          ) : null}
          <label>
            Stake ({room.settings.potUnitLabel})
            <input
              placeholder="Amount per player"
              inputMode="decimal"
              value={stake}
              onChange={(event) => setStake(event.target.value)}
            />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" className="btn primary" disabled={busy}>
            Propose bet
          </button>
        </form>
      ) : (
        <p className="muted">
          {mineLocked
            ? "Waiting for another player to lock in."
            : "Tap Ready to bet after your photo check to propose a bet."}
        </p>
      )}
      {groups.map(
        ([label, bets]) =>
          bets.length > 0 && (
            <div key={label} className="space-y-2">
              <h3 className="eyebrow">
                {label} · {bets.length}
              </h3>
              <ul className="space-y-2">
                {bets.map((bet) => {
                  const sentence =
                    bet.betType === "score_threshold" && bet.thresholdQ !== null && bet.targetPlayerId
                      ? `${names(bet.proposerPlayerId)} wins if ${names(bet.targetPlayerId)} ≥ ${formatScore(bet.thresholdQ)}; otherwise ${names(bet.counterpartyPlayerId)} wins`
                      : `${names(bet.proposerPlayerId)} vs ${names(bet.counterpartyPlayerId)}: higher score wins`;
                  const mine = bet.proposerPlayerId === room.viewerId;
                  const counter = bet.counterpartyPlayerId === room.viewerId;
                  return (
                    <li key={bet.id} className="inset">
                      <strong>{sentence}</strong>
                      <p className="muted">
                        Stake {formatMinor(bet.stakeAmountMinor, room.settings.unitScale, room.settings.potUnitLabel)} each
                        side · {bet.status}
                      </p>
                      {bet.status === "proposed" && counter ? (
                        <div className="actions mt-2">
                          <button
                            type="button"
                            className="btn primary"
                            disabled={busy}
                            onClick={() => void onRespond(bet.id, "accept")}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() => void onRespond(bet.id, "decline")}
                          >
                            Decline
                          </button>
                        </div>
                      ) : null}
                      {bet.status === "proposed" && mine ? (
                        <button
                          type="button"
                          className="btn mt-2"
                          disabled={busy}
                          onClick={() => void onRespond(bet.id, "cancel")}
                        >
                          Cancel bet
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ),
      )}
    </section>
  );
}
