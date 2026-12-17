import { useEffect, useRef, useState } from "react";
import { ArrowRight, Coins, RefreshCw, ShieldCheck, Target, Trophy, UsersRound } from "lucide-react";
import { AVATAR_EMOJIS, DEFAULT_AVATAR, type AvatarEmoji, type RoomPreview } from "@split-the-g/shared";
import { readNickname } from "../lib/amounts";
import { AvatarPicker } from "../components/AvatarPicker";
import { ApiError, createApiClient } from "../lib/api-client";
import { setAppBanner } from "../lib/banner";
import { inAppBrowserHint } from "../lib/browser-env";
import { messageFor } from "../lib/messages";
import { createGuestSecret, loadSeat, saveSeat } from "../lib/session-store";
import { modeLabel, variantLabel } from "../lib/terms";
import { navigate } from "../router";

const api = createApiClient();

export function JoinPage({ code }: { code: string }) {
  const [preview, setPreview] = useState<RoomPreview | null>(null);
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<AvatarEmoji>(DEFAULT_AVATAR);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const intent = useRef<{ token: string; key: string } | null>(null);
  const existing = loadSeat();
  const hint = inAppBrowserHint(navigator.userAgent);

  useEffect(() => {
    let cancelled = false;
    void api
      .preview(code)
      .then((next) => {
        if (cancelled) return;
        setPreview(next);
        // Vary the suggested avatar by seat without restricting anyone's choice.
        setAvatar(AVATAR_EMOJIS[next.playerCount % AVATAR_EMOJIS.length] ?? DEFAULT_AVATAR);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof ApiError ? messageFor(caught) : "That room isn't available.");
      });
    return () => {
      cancelled = true;
    };
  }, [code, retry]);

  async function join() {
    setError(null);
    const name = readNickname(nickname);
    if (!name) {
      setError("Enter a name of 1–20 characters.");
      return;
    }
    intent.current ??= { token: createGuestSecret(), key: crypto.randomUUID() };
    setBusy(true);
    try {
      const room = await api.join(code, { nickname: name, avatarEmoji: avatar }, intent.current.token, intent.current.key);
      const saved = saveSeat({
        roomId: room.id,
        code: room.code,
        playerId: room.viewerId,
        token: intent.current.token,
        expiresAt: room.expiresAt,
      });
      intent.current = null;
      setAppBanner(saved.persisted ? null : "A reload will lose your seat. Keep this tab open.");
      navigate(`/room/${room.code}`);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code !== "NETWORK") intent.current = null;
      setError(caught instanceof ApiError ? messageFor(caught) : "Something went wrong. Check the room and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="stack">
      <h1>Join room</h1>
      {hint ? <p className="notice">{hint}</p> : null}
      <div className="ticket stack">
        <div className="row">
          <div>
            <p className="eyebrow">Room code</p>
            <p className="code">{code}</p>
          </div>
          <img src="/pint.svg" width="115" height="92" alt="" />
        </div>
        {preview ? (
          <div className="ticket-info">
            <p>
              <UsersRound /> {preview.playerCount} seated ·{" "}
              {preview.status === "LOBBY"
                ? "In the lobby"
                : preview.status === "SETTLED"
                  ? "Between rounds"
                  : "Round in progress"}
            </p>
            <p>
              <Trophy /> {modeLabel(preview.payoutMode)}
            </p>
            <p>
              <Coins /> Wager unit: {preview.potUnitLabel}
            </p>
            <p>
              <Target /> {variantLabel(preview.scoringVariant)}
            </p>
          </div>
        ) : !error ? (
          <p role="status">Checking the room…</p>
        ) : null}
      </div>
      {preview && (preview.status === "DRINKING" || preview.status === "REVIEW") ? (
        <p className="notice">You'll watch this round and play the next one.</p>
      ) : null}
      {existing?.code === code ? (
        <button type="button" className="btn" onClick={() => navigate(`/room/${code}`)}>
          Return to your seat
        </button>
      ) : null}
      {preview ? (
        <form
          className="stack panel"
          onSubmit={(event) => {
            event.preventDefault();
            void join();
          }}
        >
          <label>
            Nickname
            <input
              autoComplete="nickname"
              placeholder="Your name at the table"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
            />
          </label>
          <AvatarPicker value={avatar} onChange={setAvatar} />
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Joining…" : "Join room"} <ArrowRight />
          </button>
        </form>
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError(null);
              setRetry((n) => n + 1);
            }}
          >
            <RefreshCw /> Check again
          </button>
        </>
      ) : null}
      <p className="privacy">
        <ShieldCheck size={17} /> Photos are never saved
      </p>
    </main>
  );
}
