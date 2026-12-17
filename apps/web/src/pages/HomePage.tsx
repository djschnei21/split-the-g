import { useRef, useState } from "react";
import { ArrowRight, ChevronDown, DoorOpen, Plus, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { DEFAULT_AVATAR, type AvatarEmoji, type PayoutMode, type PotUnitType } from "@split-the-g/shared";
import { readCustomLabel, readNickname, readRoomCode, scaleFor } from "../lib/amounts";
import { AvatarPicker } from "../components/AvatarPicker";
import { readRoundOptions, RoundFields, type RoundOptions } from "../components/RoundFields";
import { ApiError, createApiClient } from "../lib/api-client";
import { setAppBanner } from "../lib/banner";
import { inAppBrowserHint } from "../lib/browser-env";
import { messageFor } from "../lib/messages";
import { createGuestSecret, loadSeat, saveSeat } from "../lib/session-store";
import { describeStake, unitLabelFor, variantLabel } from "../lib/terms";
import { navigate } from "../router";

const api = createApiClient();

export function HomePage() {
  const createSheet = useRef<HTMLDialogElement>(null);
  const joinSheet = useRef<HTMLDialogElement>(null);
  const [savedSeat] = useState(() => loadSeat());
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<AvatarEmoji>(DEFAULT_AVATAR);
  const [unitType, setUnitType] = useState<PotUnitType>("points");
  const [currency, setCurrency] = useState<"$" | "£" | "€">("$");
  const [customLabel, setCustomLabel] = useState("");
  const [mode, setMode] = useState<PayoutMode>("winner_takes_pot");
  const [options, setOptions] = useState<RoundOptions>({ amount: "5", variant: "g_crossbar", seconds: "180", reveal: true });
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const intent = useRef<{ token: string; key: string } | null>(null);
  const label = unitLabelFor(unitType, customLabel, currency);
  const settings = readRoundOptions(options, scaleFor(unitType), mode === "side_bets");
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
    if ("error" in settings) {
      setError(settings.error);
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
          payoutMode: mode,
          ...settings,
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
      setAppBanner(saved.persisted ? null : "A reload will lose your seat. Keep this tab open.");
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
      setError("Check the four characters on the host’s screen.");
      return;
    }
    setAppBanner(null);
    navigate(`/join/${next}`);
  }

  return (
    <main className="landing">
      <img className="hero-pint" src="/pint.svg" alt="" width="356" height="286" />
      <div className="welcome">
        <h1>
          Split the <span>G</span>
        </h1>
        <p>
          Land the foam line through the G.
          <br />
          Closest split wins.
        </p>
      </div>
      <div className="home-actions">
        {hint ? <p className="notice">{hint}</p> : null}
        {savedSeat ? (
          <button type="button" className="btn" onClick={() => navigate(`/room/${savedSeat.code}`)}>
            Return to room {savedSeat.code}
          </button>
        ) : null}
        <button type="button" className="btn primary" onClick={() => createSheet.current?.showModal()}>
          <Plus /> Create a room <ArrowRight />
        </button>
        <button type="button" className="btn" onClick={() => joinSheet.current?.showModal()}>
          <DoorOpen /> Join a room <ArrowRight />
        </button>
      </div>
      <p className="privacy">
        <ShieldCheck size={17} /> Photos are never saved
      </p>

      <dialog
        ref={createSheet}
        className="sheet"
        aria-labelledby="create-title"
        onClose={() => setError(null)}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void createRoom();
          }}
        >
          <div className="row">
            <h2 id="create-title">Create a room</h2>
            <button
              className="icon-btn"
              type="button"
              aria-label="Close"
              disabled={busy}
              onClick={() => createSheet.current?.close()}
            >
              <X />
            </button>
          </div>
          <label>
            Nickname
            <input
              placeholder="Your name at the table"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              autoComplete="nickname"
            />
          </label>
          <AvatarPicker value={avatar} onChange={setAvatar} />
          <details className="fold">
            <summary>
              <SlidersHorizontal /> Room settings <ChevronDown />
            </summary>
            <div className="stack">
              <label>
                Payout
                <select value={mode} onChange={(e) => setMode(e.target.value as PayoutMode)}>
                  <option value="winner_takes_pot">Winner takes the pot</option>
                  <option value="loser_buys_round">Loser buys the round</option>
                  <option value="side_bets">Side bets</option>
                </select>
              </label>
              <label>
                Pot unit
                <select value={unitType} onChange={(e) => setUnitType(e.target.value as PotUnitType)}>
                  <option value="points">Points</option>
                  <option value="currency">Currency IOU</option>
                  <option value="drinks">Drinks</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              {unitType === "currency" ? (
                <label>
                  Symbol
                  <select value={currency} onChange={(e) => setCurrency(e.target.value as "$" | "£" | "€")}>
                    <option value="$">$</option>
                    <option value="£">£</option>
                    <option value="€">€</option>
                  </select>
                </label>
              ) : null}
              {unitType === "custom" ? (
                <label>
                  Label
                  <input value={customLabel} placeholder="e.g. crisps" onChange={(e) => setCustomLabel(e.target.value)} />
                </label>
              ) : null}
              <RoundFields value={options} onChange={setOptions} unit={label} sideBets={mode === "side_bets"} />
            </div>
          </details>
          <p className="muted">
            {"error" in settings
              ? settings.error
              : describeStake(unitType, label || "units", settings.defaultAnteMinor, mode)}{" "}
            {variantLabel(options.variant)}. {options.seconds || "…"} seconds.
          </p>
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Creating room…" : "Create room"} <ArrowRight />
          </button>
        </form>
      </dialog>
      <dialog ref={joinSheet} className="sheet" aria-labelledby="code-title" onClose={() => setError(null)}>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            goToCode();
          }}
        >
          <div className="row">
            <h2 id="code-title">Join with a code</h2>
            <button className="icon-btn" type="button" aria-label="Close" onClick={() => joinSheet.current?.close()}>
              <X />
            </button>
          </div>
          <label>
            Room code
            <input
              className="code"
              placeholder="ABCD"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={8}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <p className="muted">Enter the four characters on the host’s screen.</p>
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" className="btn primary">
            Continue <ArrowRight />
          </button>
        </form>
      </dialog>
    </main>
  );
}
