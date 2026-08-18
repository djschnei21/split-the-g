import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { bindRoom, clearSession, client, joinUrl, loadSession } from "../api.ts";
import QrCard from "../components/QrCard.tsx";
import PlayerList from "../components/PlayerList.tsx";
import WagerPanel from "../components/WagerPanel.tsx";
import ScanPanel from "../components/ScanPanel.tsx";
import ResultsPanel from "../components/ResultsPanel.tsx";
import type { RoomPublic, WagerUnit } from "../../shared/types.ts";
import type { ScoreResult } from "../score/analyze.ts";

export default function Round() {
  const { code = "" } = useParams();
  const nav = useNavigate();
  const session = loadSession();
  const [room, setRoom] = useState<RoomPublic | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!session || session.code !== code.toUpperCase()) {
      nav(`/join/${code}`);
      return;
    }
    let stop = () => {};
    client
      .get(code)
      .then((r) => {
        setRoom(r);
        stop = bindRoom(code, session.token, setRoom);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Round not found.");
      });
    return () => stop();
  }, [code, nav, session?.token, session?.playerId, session?.code]);

  const shareUrl = joinUrl(code);
  const me = room?.players.find((p) => p.id === session?.playerId);
  const isHost = Boolean(me?.isHost);
  const submitted = me?.score != null;

  async function run(fn: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't take.");
    } finally {
      setBusy(false);
    }
  }

  if (!session || session.code !== code.toUpperCase()) {
    return null;
  }
  if (!room) {
    return (
      <div>
        <p className="eyebrow">Round {code.toUpperCase()}</p>
        <h1>{error || "Loading the round…"}</h1>
      </div>
    );
  }

  return (
    <div className="stack">
      <header>
        <p className="eyebrow">
          {room.status === "lobby"
            ? "Lobby"
            : room.status === "wager"
              ? "Wager"
              : room.status === "scan"
                ? "Scan"
                : "Results"}
        </p>
        <h1>{room.code}</h1>
      </header>

      {(room.status === "lobby" || room.status === "wager") && isHost ? (
        <QrCard url={shareUrl} code={room.code} />
      ) : null}

      {window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1" ? (
        <p className="muted">
          Localhost QR only works on this computer. For phones on 5G, use the hosted HTTPS
          site (see README) so the join link is a public origin.
        </p>
      ) : null}

      <PlayerList room={room} meId={session.playerId} />

      {room.status === "lobby" || room.status === "wager" ? (
        isHost || room.status === "wager" ? (
          <WagerPanel
            room={room}
            isHost={isHost}
            meId={session.playerId}
            busy={busy}
            onPropose={(amount, unit: WagerUnit) =>
              run(() => client.wager(room.code, session.token, amount, unit))
            }
            onAgree={() => run(() => client.agree(room.code, session.token))}
            onDecline={() =>
              run(async () => {
                await client.decline(room.code, session.token);
                clearSession();
                nav("/");
              })
            }
          />
        ) : (
          <p className="muted">Waiting for the host to propose a mock wager.</p>
        )
      ) : null}

      {room.status === "scan" && !submitted ? (
        <ScanPanel
          busy={busy}
          onSubmit={(result: ScoreResult) =>
            run(() =>
              client.score(room.code, session.token, result.score, {
                foamY: result.foamY,
                gY: result.gY,
                gSource: result.gSource,
                confidence: result.confidence,
                notes: result.notes,
              }),
            )
          }
        />
      ) : null}

      {room.status === "scan" && submitted ? (
        <div className="card">
          <h2>Your score: {me?.score}</h2>
          <p className="muted">Waiting for the rest of the round to scan.</p>
          {isHost ? (
            <button
              className="btn ghost"
              disabled={busy}
              onClick={() => run(() => client.callTime(room.code, session.token))}
            >
              Call time
            </button>
          ) : null}
        </div>
      ) : null}

      {room.status === "results" ? (
        <ResultsPanel
          room={room}
          meId={session.playerId}
          isHost={isHost}
          onAgain={() => run(() => client.again(room.code, session.token))}
        />
      ) : null}

      {error ? <p className="error">{error}</p> : null}

      {room.status === "lobby" || room.status === "wager" ? (
        <button
          className="btn ghost"
          onClick={() =>
            run(async () => {
              await client.leave(room.code, session.token);
              clearSession();
              nav("/");
            })
          }
        >
          Leave round
        </button>
      ) : null}
    </div>
  );
}
