import { useState } from "react";
import type { RoomPublic, WagerUnit } from "../../shared/types.ts";
import { PAYMENTS } from "../payments/cashuSeam.ts";

const PINTS = [1, 2, 5];
const SATS = [100, 500, 1000];

export default function WagerPanel({
  room,
  isHost,
  meId,
  onPropose,
  onAgree,
  onDecline,
  busy,
}: {
  room: RoomPublic;
  isHost: boolean;
  meId: string;
  onPropose: (amount: number, unit: WagerUnit) => void;
  onAgree: () => void;
  onDecline: () => void;
  busy: boolean;
}) {
  const [unit, setUnit] = useState<WagerUnit>(room.wagerUnit);
  const [amount, setAmount] = useState(String(room.wagerAmount ?? (unit === "pints" ? 1 : 100)));
  const me = room.players.find((p) => p.id === meId);
  const agreed = me?.wager === "agreed";
  const presets = unit === "pints" ? PINTS : SATS;

  const proposeForm =
    isHost && (room.status === "lobby" || room.status === "wager") ? (
      <div className="card stack">
        <div>
          <p className="eyebrow">Mock wager</p>
          <h2>{room.status === "wager" ? "Revise the pot" : "Propose a pot"}</h2>
        </div>
        <p className="muted">{PAYMENTS.blurb}</p>
        <div className="seg">
          <button type="button" className={unit === "pints" ? "on" : ""} onClick={() => setUnit("pints")}>
            Pints
          </button>
          <button
            type="button"
            className={unit === "mock-sats" ? "on" : ""}
            onClick={() => setUnit("mock-sats")}
          >
            Mock sats
          </button>
        </div>
        <div className="chips">
          {presets.map((n) => (
            <button
              key={n}
              type="button"
              className={amount === String(n) ? "on" : ""}
              onClick={() => setAmount(String(n))}
            >
              {n} {unit === "pints" ? (n === 1 ? "pint" : "pints") : "sats"}
            </button>
          ))}
        </div>
        <div>
          <label htmlFor="amt">Custom amount</label>
          <input
            id="amt"
            type="number"
            min={0.01}
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <button
          className="btn gold"
          disabled={busy || !Number(amount)}
          onClick={() => onPropose(Number(amount), unit)}
        >
          {room.status === "wager" ? "Revise & re-ask" : "Propose wager"}
        </button>
        {room.status === "wager" ? (
          <p className="muted">Revising clears everyone's agreement so they can lock the new figure.</p>
        ) : null}
      </div>
    ) : null;

  if (room.status === "lobby") return proposeForm;

  return (
    <>
      <div className="card stack">
        <p className="eyebrow">Lock it in</p>
        <h2>
          {room.wagerAmount}{" "}
          {room.wagerUnit === "pints"
            ? room.wagerAmount === 1
              ? "pint"
              : "pints"
            : "mock sats"}{" "}
          each
        </h2>
        <p className="muted">
          Pot would be{" "}
          <strong>
            {(room.wagerAmount ?? 0) * room.players.length} {room.wagerUnit}
          </strong>{" "}
          — still fake. Everyone has to agree before phones go up.
        </p>
        {agreed ? (
          <p className="muted">You're in. Waiting on the rest of the round.</p>
        ) : (
          <div className="row">
            <button className="btn gold" disabled={busy} onClick={onAgree}>
              Agree
            </button>
            {!isHost ? (
              <button className="btn danger" disabled={busy} onClick={onDecline}>
                Decline & leave
              </button>
            ) : null}
          </div>
        )}
      </div>
      {proposeForm}
    </>
  );
}
