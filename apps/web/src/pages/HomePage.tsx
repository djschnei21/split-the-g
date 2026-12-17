import { useRef, useState } from "react";
import { AVATAR_EMOJIS, DEFAULT_AVATAR, type AvatarEmoji, type PayoutMode, type PotUnitType, type ScoringVariant } from "@split-the-g/shared";
import { readCustomLabel, readMinor, readNickname, readRoomCode, scaleFor } from "../lib/amounts";
import { AvatarPicker } from "../components/AvatarPicker";
import { ApiError, createApiClient } from "../lib/api-client";
import { setAppBanner } from "../lib/banner";
import { inAppBrowserHint } from "../lib/browser-env";
import { messageFor } from "../lib/messages";
import { createGuestSecret, saveSeat } from "../lib/session-store";
import { describeStake, modeLabel, unitLabelFor, variantLabel } from "../lib/terms";
import { navigate } from "../router";

const api = createApiClient();

export function HomePage() {
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<AvatarEmoji>(DEFAULT_AVATAR);
  const [unitType, setUnitType] = useState<PotUnitType>("points");
  const [currency, setCurrency] = useState<"$" | "£" | "€">("$");
  const [customLabel, setCustomLabel] = useState("");
  const [mode, setMode] = useState<PayoutMode>("winner_takes_pot");
  const [variant, setVariant] = useState<ScoringVariant>("g_crossbar");
  const [amount, setAmount] = useState("5");
  const [seconds, setSeconds] = useState("180");
  const [reveal, setReveal] = useState(true);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const intent = useRef<{ token: string; key: string } | null>(null);
  const label = unitLabelFor(unitType, customLabel, currency);
  const minor = mode === "side_bets" ? 0 : readMinor(amount, scaleFor(unitType));
  const hint = inAppBrowserHint(navigator.userAgent);

  async function createRoom() {
    setError(null);
    const name = readNickname(nickname);
    if (!name) {
      setError("Enter a name of 1–20 characters.");
      return;
    }
    if (unitType === "custom" && !readCustomLabel(customLabel)) {
      setError("Custom units need 1–12 letters, digits, or spaces.");
      return;
    }
    if (minor === null || (mode !== "side_bets" && (minor < 1 || minor > 1_000_000))) {
      setError("Enter the common amount for this room.");
      return;
    }
    const windowSec = Number(seconds);
    if (!Number.isInteger(windowSec) || windowSec < 60 || windowSec > 600) {
      setError("The drink window is a whole number of seconds from 60 to 600.");
      return;
    }
    intent.current ??= { token: createGuestSecret(), key: crypto.randomUUID() };
    setBusy(true);
    try {
      const room = await api.createRoom(
        {
          hostNickname: name,
          avatarEmoji: avatar,
          potUnitType: unitType,
          potUnitLabel: label,
          defaultAnteMinor: minor,
          payoutMode: mode,
          scoringVariant: variant,
          drinkWindowSec: windowSec,
          simultaneousReveal: reveal,
        },
        intent.current.token,
        intent.current.key,
      );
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

  function goToCode() {
    const next = readRoomCode(code);
    if (!next) {
      setError("Room codes are 4 characters.");
      return;
    }
    navigate(`/join/${next}`);
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-3xl font-semibold">Split the G</h1>
        <p>One host, one night, one pot. Photos are checked in memory and then discarded.</p>
        {hint ? <p className="text-gold">{hint}</p> : null}
      </section>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void createRoom();
        }}
      >
        <h2 className="text-xl font-semibold">Create a room</h2>
        <label className="block text-sm">
          Nickname
          <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" value={nickname} onChange={(event) => setNickname(event.target.value)} autoComplete="nickname" />
        </label>
        <AvatarPicker value={avatar} onChange={setAvatar} />
        <label className="block text-sm">
          Pot unit
          <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={unitType} onChange={(event) => setUnitType(event.target.value as PotUnitType)}>
            <option value="points">Points</option>
            <option value="currency">Currency IOU</option>
            <option value="drinks">Drinks</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        {unitType === "currency" ? (
          <label className="block text-sm">
            Symbol
            <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={currency} onChange={(event) => setCurrency(event.target.value as "$" | "£" | "€")}>
              <option value="$">$</option>
              <option value="£">£</option>
              <option value="€">€</option>
            </select>
          </label>
        ) : null}
        {unitType === "custom" ? (
          <label className="block text-sm">
            Label
            <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" value={customLabel} onChange={(event) => setCustomLabel(event.target.value)} />
          </label>
        ) : null}
        <label className="block text-sm">
          Payout
          <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={mode} onChange={(event) => setMode(event.target.value as PayoutMode)}>
            <option value="winner_takes_pot">Winner takes the pot</option>
            <option value="loser_buys_round">Loser buys the round</option>
            <option value="side_bets">Side bets</option>
          </select>
        </label>
        <label className="block text-sm">
          Target
          <select className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-stout px-3" value={variant} onChange={(event) => setVariant(event.target.value as ScoringVariant)}>
            <option value="g_crossbar">Through the G</option>
            <option value="bottom_of_harp">Bottom of the harp</option>
            <option value="top_of_guinness">Top of GUINNESS</option>
          </select>
        </label>
        {mode === "side_bets" ? (
          <p>Common amount is 0. Players stake their own side bets.</p>
        ) : (
          <label className="block text-sm">
            Amount ({label || "unit"})
            <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
        )}
        <label className="block text-sm">
          Drink window (seconds)
          <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3" inputMode="numeric" value={seconds} onChange={(event) => setSeconds(event.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={reveal} onChange={(event) => setReveal(event.target.checked)} />
          Reveal scores together
        </label>
        <p className="text-sm">
          {modeLabel(mode)}. {variantLabel(variant)}. {minor === null ? "Amount isn't valid yet." : describeStake(unitType, label, minor, mode)} Drinks last {seconds || "…"} seconds.
        </p>
        {error ? <p className="text-gold" role="alert">{error}</p> : null}
        <button type="submit" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50" disabled={busy}>
          Create room
        </button>
      </form>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          goToCode();
        }}
      >
        <h2 className="text-xl font-semibold">Join with a code</h2>
        <label className="block text-sm">
          Room code
          <input className="mt-1 min-h-11 w-full rounded-xl border border-cream/30 bg-black/20 px-3 font-mono tracking-widest uppercase" value={code} onChange={(event) => setCode(event.target.value)} maxLength={8} />
        </label>
        <button type="submit" className="min-h-11 rounded-full border border-cream/40 px-4">
          Continue
        </button>
      </form>
      <p className="sr-only">{AVATAR_EMOJIS.join(" ")}</p>
    </div>
  );
}
