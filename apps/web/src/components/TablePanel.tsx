import { ChevronDown, Crown, SlidersHorizontal, UserRoundMinus, UsersRound } from "lucide-react";
import { useState } from "react";
import { formatMinor, MAX_ACTIVE_PLAYERS, type Attempt, type RoomSnapshot } from "@split-the-g/shared";
import { useRoom } from "../state/room-context";
import { isHost } from "../lib/room-view";
import { readRoundOptions, RoundFields, type RoundOptions } from "./RoundFields";

type Props = {
  room: RoomSnapshot;
  busy: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
};

export function TablePanel({ room, busy, run }: Props) {
  const { api, seat, presence, acceptSnapshot, signOut } = useRoom();
  const [removing, setRemoving] = useState<string | null>(null);
  const host = isHost(room);
  const active = room.players.filter((player) => player.isActive);
  const others = active.filter((player) => player.id !== room.viewerId);
  const between = room.status === "LOBBY" || room.status === "SETTLED";
  const expectedVersion = room.version;

  return (
    <>
      <section className="panel players" aria-label="Players">
        <div className="row">
          <h2>Players</h2>
          <span className="muted flex items-center gap-2">
            <UsersRound size={17} /> {active.length} / {MAX_ACTIVE_PLAYERS}
          </span>
        </div>
        <ul>
          {room.players.map((player) => {
            const attempt = room.round?.attempts.find((item) => item.playerId === player.id);
            const online = presence?.onlinePlayerIds.includes(player.id);
            const status = !player.isActive ? "Left" : attemptLabel(room.status, attempt);
            return (
              <li key={player.id}>
                <div className="row">
                  <span className="avatar" data-online={player.isActive && presence ? online : undefined}>
                    {player.avatarEmoji}
                  </span>
                  <div className="grow">
                    <strong>{player.nickname}</strong>
                    {player.id === room.viewerId ? <span className="you">You</span> : null}
                    <p className="muted">
                      {player.id === room.hostPlayerId ? (
                        <span className="host">
                          <Crown size={14} /> Host{" "}
                        </span>
                      ) : null}
                      {status}
                      {presence && player.isActive ? (
                        <span className={online && (status || player.id === room.hostPlayerId) ? "sr-only" : ""}>
                          {status || player.id === room.hostPlayerId ? " · " : ""}
                          {online ? "Online" : "Offline"}
                        </span>
                      ) : null}
                    </p>
                  </div>
                  {host && player.id !== room.viewerId && player.isActive && between ? (
                    <button
                      className="icon-btn"
                      type="button"
                      disabled={busy}
                      aria-expanded={removing === player.id}
                      aria-label={`Remove ${player.nickname}`}
                      onClick={() => setRemoving(removing === player.id ? null : player.id)}
                    >
                      <UserRoundMinus />
                    </button>
                  ) : null}
                </div>
                {host && removing === player.id && player.isActive && between ? (
                  <div className="actions mt-2">
                    <button type="button" className="btn" disabled={busy} onClick={() => setRemoving(null)}>
                      Keep
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          acceptSnapshot(
                            await api.kick(seat.code, player.id, seat.token, crypto.randomUUID(), { expectedVersion }),
                          );
                          setRemoving(null);
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {between && active.length < 2 ? <p className="empty">Waiting for another player to join.</p> : null}
      </section>
      {host && between ? <Settings key={JSON.stringify(room.settings)} room={room} busy={busy} run={run} /> : null}
      {host && others.length > 0 ? (
        <details className="fold">
          <summary>
            <Crown /> Transfer host <ChevronDown />
          </summary>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const newHostPlayerId = String(new FormData(e.currentTarget).get("host") ?? "");
              if (!newHostPlayerId) return;
              void run(async () =>
                acceptSnapshot(
                  await api.transferHost(seat.code, seat.token, crypto.randomUUID(), { expectedVersion, newHostPlayerId }),
                ),
              );
            }}
          >
            <label>
              Hand over host
              <select name="host">
                {others.map((player) => (
                  <option key={player.id} value={player.id}>
                    {player.nickname}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn" disabled={busy}>
              Transfer host
            </button>
          </form>
        </details>
      ) : null}
      {!host && between ? (
        <button
          type="button"
          className="btn quiet"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api.leave(seat.code, seat.token, crypto.randomUUID(), { expectedVersion });
              signOut("You left the room.");
            })
          }
        >
          Leave room
        </button>
      ) : null}
      {!host && !between ? <p className="muted text-center">You can leave between rounds.</p> : null}
    </>
  );
}

function Settings({ room, busy, run }: Props) {
  const { api, seat, acceptSnapshot } = useRoom();
  const { settings } = room;
  const sideBets = settings.payoutMode === "side_bets";
  const [options, setOptions] = useState<RoundOptions>(() => ({
    amount: settings.unitScale === 100 ? formatMinor(settings.defaultAnteMinor, 100, "") : String(settings.defaultAnteMinor),
    variant: settings.scoringVariant,
    seconds: String(settings.drinkWindowSec),
    reveal: settings.simultaneousReveal,
  }));
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="fold">
      <summary>
        <SlidersHorizontal /> Room settings <ChevronDown />
      </summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const next = readRoundOptions(options, settings.unitScale, sideBets);
          if ("error" in next) return setError(next.error);
          const fold = e.currentTarget.closest("details");
          setError(null);
          void run(async () => {
            acceptSnapshot(
              await api.patchSettings(seat.code, seat.token, crypto.randomUUID(), {
                expectedVersion: room.version,
                ...next,
              }),
            );
            if (fold) fold.open = false;
          });
        }}
      >
        <RoundFields value={options} onChange={setOptions} unit={settings.potUnitLabel} sideBets={sideBets} />
        {error ? <p role="alert">{error}</p> : null}
        <button type="submit" className="btn" disabled={busy}>
          Save settings
        </button>
      </form>
    </details>
  );
}

function attemptLabel(status: RoomSnapshot["status"], attempt?: Attempt) {
  if (status === "LOBBY") return "";
  if (status === "BEFORE_SNAP") return !attempt ? "Needs a photo" : attempt.wagerLocked ? "Ready" : "Photo checked";
  if (!attempt?.wagerLocked) return "Watching";
  if (status === "DRINKING") return attempt.afterSubmitted ? "Photo sent" : "Drinking";
  if (!attempt.afterSubmitted) return "No score";
  return attempt.scoreQ === null ? "Photo sent" : "Scored";
}
