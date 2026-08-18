import type { RoomPublic } from "../../shared/types.ts";
import { PAYMENTS } from "../payments/cashuSeam.ts";

export default function ResultsPanel({
  room,
  meId,
  isHost,
  onAgain,
}: {
  room: RoomPublic;
  meId: string;
  isHost: boolean;
  onAgain: () => void;
}) {
  const ranked = [...room.players].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const winners = room.pot?.winnerIds ?? [];
  const winnerNames = ranked
    .filter((p) => winners.includes(p.id))
    .map((p) => p.name)
    .join(" & ");

  return (
    <div className="stack">
      <div className={`card winner-card`}>
        <p className="eyebrow">{PAYMENTS.label}</p>
        <h2>{winnerNames || "No score"} takes the pot</h2>
        <p className="lede">
          {room.pot
            ? `${room.pot.total} ${room.pot.unit} “paid” · ${room.pot.txId}`
            : "No pot settled."}
        </p>
        <p className="muted">{room.pot?.note}</p>
        {room.calledEarly ? <p className="muted">Host called time before everyone scanned.</p> : null}
      </div>
      <div className="card">
        {ranked.map((p, i) => (
          <div className="player" key={p.id}>
            <span>
              {i + 1}. {p.name}
              {p.id === meId ? " (you)" : ""}
            </span>
            <span className="pill ok">{p.score ?? "—"}</span>
          </div>
        ))}
      </div>
      {isHost ? (
        <button className="btn gold" onClick={onAgain}>
          Another round
        </button>
      ) : (
        <p className="muted">Wait for the host if you fancy another split.</p>
      )}
    </div>
  );
}
