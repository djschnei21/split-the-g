import { useEffect, useRef, useState } from "react";
import { DEFAULT_AVATAR, type AvatarEmoji, type RoomPreview } from "@split-the-g/shared";
import { readNickname } from "../lib/amounts";
import { AvatarPicker } from "../components/AvatarPicker";
import { ApiError, createApiClient } from "../lib/api-client";
import { setAppBanner } from "../lib/banner";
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
  const intent = useRef<{ token: string; key: string } | null>(null);
  const existing = loadSeat();

  useEffect(() => {
    let cancelled = false;
    void api.preview(code).then((next) => {
      if (!cancelled) setPreview(next);
    }).catch((caught: unknown) => {
      if (cancelled) return;
      setError(caught instanceof ApiError ? messageFor(caught) : "That room isn't available.");
    });
    return () => {
      cancelled = true;
    };
  }, [code]);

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
      if (!saved.persisted) setAppBanner("A reload will lose your seat. Keep this tab open.");
      navigate(`/room/${room.code}`);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code !== "NETWORK") intent.current = null;
      setError(caught instanceof ApiError ? messageFor(caught) : "Something went wrong. Check the room and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-semibold">Join room</h1>
      <p className="font-mono text-3xl tracking-[0.3em]">{code}</p>
      {preview ? (
        <p>
          {preview.playerCount} seated · {preview.potUnitLabel} · {modeLabel(preview.payoutMode)} · {variantLabel(preview.scoringVariant)} · {preview.status}
        </p>
      ) : (
        <p>Checking the room…</p>
      )}
      <p className="text-sm text-cream/80">If the round has already started, you'll watch until the next one.</p>
      {existing?.code === code ? (
        <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" onClick={() => navigate(`/room/${code}`)}>
          Return to your seat
        </button>
      ) : null}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void join();
        }}
      >
        <label className="block text-sm">
          Nickname
          <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" value={nickname} onChange={(event) => setNickname(event.target.value)} />
        </label>
        <AvatarPicker value={avatar} onChange={setAvatar} />
        {error ? <p className="text-gold" role="alert">{error}</p> : null}
        <button type="submit" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50" disabled={busy || !preview}>
          Join room
        </button>
      </form>
    </section>
  );
}
