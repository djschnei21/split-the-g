import { compareScoreboard, formatMissCallout, formatScore, type RoomSnapshot } from "@split-the-g/shared";
import { CheckCircle2, Clock3, Trophy } from "lucide-react";
import { seatById } from "../lib/room-view";

export function RevealBoard({ room }: { room: RoomSnapshot }) {
  const round = room.round;
  if (!round) return null;
  const showScores =
    round.status === "REVIEW" || round.status === "SETTLED" || (round.status === "DRINKING" && !round.simultaneousReveal);
  const ordered = [...round.attempts].sort((a, b) =>
    compareScoreboard(
      { playerId: a.playerId, joinedAt: seatById(room, a.playerId)?.joinedAt ?? 0, scoreQ: showScores ? a.scoreQ : null },
      { playerId: b.playerId, joinedAt: seatById(room, b.playerId)?.joinedAt ?? 0, scoreQ: showScores ? b.scoreQ : null },
    ),
  );
  const final = round.status === "SETTLED";
  const topScore = showScores ? ordered[0]?.scoreQ : null;
  return (
    <section className="panel stack board" aria-label="Scores">
      <div className="row">
        <h2>{final ? "Final scores" : showScores ? "Scores" : "Waiting on photos"}</h2>
        {showScores ? <span className="eyebrow">Out of 100</span> : null}
      </div>
      {round.status === "REVIEW" ? <p className="muted">Check the lines together. Scores can still change.</p> : null}
      {!ordered.length ? <p className="empty">No photos to show yet.</p> : null}
      <ol className="stack">
        {ordered.map((attempt) => {
          const seat = seatById(room, attempt.playerId);
          const callout = showScores && attempt.signedDelta !== null ? formatMissCallout(attempt.signedDelta) : null;
          const scored = showScores && attempt.scoreQ !== null;
          const best = scored && attempt.scoreQ === topScore;
          const waiting = round.status === "DRINKING" && !attempt.afterSubmitted && attempt.wagerLocked;
          return (
            <li key={attempt.id} className={best ? "ticket best" : "inset"}>
              {best ? (
                <p className="eyebrow flex items-center gap-2">
                  <Trophy size={16} /> Closest split{!final ? " so far" : ""}
                </p>
              ) : null}
              <div className="row">
                <span className="avatar">{seat?.avatarEmoji}</span>
                <div className="grow">
                  <strong>{seat?.nickname ?? "Player"}</strong>
                  {attempt.playerId === room.viewerId ? <span className="you">You</span> : null}
                  {attempt.isGuinness00 ? <p className="muted">Guinness 0.0</p> : null}
                </div>
                {scored && attempt.scoreQ !== null ? (
                  <div className="text-right">
                    <strong className="score">{formatScore(attempt.scoreQ)}</strong>
                    <p className="muted">{final ? "Final" : "Accepted"}</p>
                  </div>
                ) : (
                  <p className={attempt.afterSubmitted ? "success" : "muted flex gap-2"}>
                    {attempt.afterSubmitted ? <CheckCircle2 size={18} /> : waiting ? <Clock3 size={18} /> : null}
                    {!attempt.wagerLocked ? "Watching" : waiting ? "Waiting" : !showScores ? "Photo sent" : "No score"}
                  </p>
                )}
              </div>
              {callout ? <p className="miss">{callout}</p> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
