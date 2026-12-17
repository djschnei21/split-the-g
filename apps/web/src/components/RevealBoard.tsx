import { compareScoreboard, formatMissCallout, formatScore, type RoomSnapshot } from "@split-the-g/shared";
import { seatById } from "../lib/room-view";

export function RevealBoard({ room }: { room: RoomSnapshot }) {
  const round = room.round;
  if (!round) return null;
  const showScores = round.status === "REVIEW" || round.status === "SETTLED" || (round.status === "DRINKING" && !round.simultaneousReveal);
  const ordered = [...round.attempts].sort((a, b) =>
    compareScoreboard(
      { playerId: a.playerId, joinedAt: seatById(room, a.playerId)?.joinedAt ?? 0, scoreQ: a.scoreQ },
      { playerId: b.playerId, joinedAt: seatById(room, b.playerId)?.joinedAt ?? 0, scoreQ: b.scoreQ },
    ),
  );
  return (
    <section className="space-y-3" aria-label="Scores">
      <h2 className="text-xl font-semibold">{round.status === "SETTLED" ? "Final scores" : showScores ? "Scores" : "Waiting on photos"}</h2>
      {round.status === "REVIEW" ? <p className="text-sm text-gold">Scores are in. Provisional lines can still be challenged.</p> : null}
      <ol className="space-y-2">
        {ordered.map((attempt) => {
          const seat = seatById(room, attempt.playerId);
          const callout = showScores && attempt.signedDelta !== null ? formatMissCallout(attempt.signedDelta) : null;
          return (
            <li key={attempt.id} className="rounded-xl border border-cream/15 px-3 py-2">
              <p className="font-semibold">
                {seat?.avatarEmoji} {seat?.nickname ?? "Player"}
                {attempt.playerId === room.viewerId ? " (you)" : ""}
                {attempt.isGuinness00 ? " · Guinness 0.0" : ""}
              </p>
              <p>
                {showScores ? (attempt.scoreQ === null ? "No score" : formatScore(attempt.scoreQ)) : attempt.afterSubmitted ? "Photo sent" : "Waiting"}
                {showScores && attempt.scoreQ !== null && round.status !== "SETTLED" ? " · Accepted" : ""}
                {round.status === "SETTLED" && attempt.scoreQ !== null ? " · Final" : ""}
              </p>
              {callout ? <p className="text-sm">{callout}</p> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
