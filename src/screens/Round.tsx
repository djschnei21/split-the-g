import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { bindRoom, clearSession, client, loadSession } from "../api.ts";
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
  const [lan, setLan] = useState<string[]>([]);

  useEffect(() => {
    client.info().then((info) => setLan(info.lanOrigins)).catch(() => {});
  }, []);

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
        stop = bindRoom(code, session.playerId, setRoom);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Round not found.");
      });
    return () => stop();
  }, [code, nav, session?.playerId, session?.code]);

  const joinOrigin = useMemo(() => {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return lan[0] || window.location.origin;
    }
    return window.location.origin;
  }, [lan]);

  const joinUrl = `${joinOrigin}/join/${code.toUpperCase()}`;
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
        <QrCard url={joinUrl} code={room.code} />
      ) : null}

      {window.location.hostname === "localhost" && isHost ? (
        <p className="muted">
          You're on localhost. Open this app via a LAN address so the QR works on other
          phones: {lan.join(" · ") || "start the server with npm run dev"}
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
              run(() => client.wager(room.code, session.playerId, amount, unit))
            }
            onAgree={() => run(() => client.agree(room.code, session.playerId))}
            onDecline={() =>
              run(async () => {
                await client.decline(room.code, session.playerId);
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
              client.score(room.code, session.playerId, result.score, {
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
              onClick={() => run(() => client.callTime(room.code, session.playerId))}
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
          onAgain={() => run(() => client.again(room.code, session.playerId))}
        />
      ) : null}

      {error ? <p className="error">{error}</p> : null}

      {room.status === "lobby" || room.status === "wager" ? (
        <button
          className="btn ghost"
          onClick={() =>
            run(async () => {
              await client.leave(room.code, session.playerId);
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
