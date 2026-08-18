import { FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { client, saveSession } from "../api.ts";
import { PAYMENTS } from "../payments/cashuSeam.ts";
import { ROOM_CODE_LENGTH } from "../../shared/types.ts";

const NAME_KEY = "split-the-g:name";

export default function Home() {
  const nav = useNavigate();
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [install, setInstall] = useState("");

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      const ev = e as BeforeInstallPromptEvent;
      setInstall("tap");
      (window as unknown as { deferredInstall?: BeforeInstallPromptEvent }).deferredInstall =
        ev;
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  async function host(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      localStorage.setItem(NAME_KEY, name.trim());
      const { playerId, token, room } = await client.create(name);
      saveSession({ playerId, token, code: room.code, name: name.trim() });
      nav(`/room/${room.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start a round.");
    } finally {
      setBusy(false);
    }
  }

  async function installApp() {
    const ev = (window as unknown as { deferredInstall?: BeforeInstallPromptEvent })
      .deferredInstall;
    if (!ev) return;
    await ev.prompt();
  }

  return (
    <div>
      <header className="brand">
        <div className="brand-mark">G</div>
        <div>
          <p className="eyebrow">Pub round</p>
          <h1>Split the G</h1>
        </div>
      </header>
      <p className="lede">
        Start a round on this site from any phone with internet (5G is fine — no pub
        Wi‑Fi required). Friends join with the room code. Closest cream line to the harp G
        takes the mock pot.
      </p>
      <span className="mock-banner">{PAYMENTS.label} · {PAYMENTS.blurb}</span>

      <form className="stack" onSubmit={host}>
        <div>
          <label htmlFor="name">Display name</label>
          <input
            id="name"
            autoComplete="nickname"
            placeholder="Aoife"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={20}
          />
        </div>
        <button className="btn gold" disabled={busy || !name.trim()}>
          {busy ? "Pouring…" : "Start a round"}
        </button>
      </form>

      <div className="card" style={{ marginTop: "1.25rem" }}>
        <h2>Join friends</h2>
        <p className="muted">Got a 6-character room code? Type it, or scan their QR.</p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) {
              setError("Enter a display name first.");
              return;
            }
            localStorage.setItem(NAME_KEY, name.trim());
            nav(`/join/${code.trim().toUpperCase()}`, { state: { name: name.trim() } });
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="7K2P3M"
            maxLength={ROOM_CODE_LENGTH}
            autoCapitalize="characters"
            aria-label="Room code"
          />
          <button className="btn ghost" disabled={code.trim().length < ROOM_CODE_LENGTH}>
            Join round
          </button>
        </form>
      </div>

      {error ? <p className="error">{error}</p> : null}

      <p className="install">
        Installable PWA — on iPhone use Share → Add to Home Screen.{" "}
        {install ? (
          <button className="btn ghost" type="button" onClick={installApp}>
            Install app
          </button>
        ) : null}
      </p>
    </div>
  );
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}
