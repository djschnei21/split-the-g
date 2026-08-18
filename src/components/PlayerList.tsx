import type { PlayerPublic, RoomPublic } from "../../shared/types.ts";

function statusFor(room: RoomPublic, player: PlayerPublic) {
  if (room.status === "wager") {
    return player.wager === "agreed"
      ? { text: "in", cls: "ok" }
      : { text: "thinking", cls: "wait" };
  }
  if (room.status === "scan") {
    return player.score != null
      ? { text: "scanned", cls: "ok" }
      : { text: "pouring", cls: "wait" };
  }
  if (room.status === "results" && room.pot?.winnerIds.includes(player.id)) {
    return { text: "winner", cls: "ok" };
  }
  return player.connected
    ? { text: player.isHost ? "host" : "here", cls: "ok" }
    : { text: "away", cls: "wait" };
}

export default function PlayerList({
  room,
  meId,
}: {
  room: RoomPublic;
  meId: string;
}) {
  return (
    <div className="card">
      {room.players.map((p) => {
        const s = statusFor(room, p);
        return (
          <div className="player" key={p.id}>
            <span>
              {p.name}
              {p.id === meId ? " (you)" : ""}
              {p.isHost ? " · host" : ""}
            </span>
            <span className={`pill ${s.cls}`}>
              {room.status === "results" && p.score != null ? `${p.score}` : s.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}
