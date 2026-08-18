import { FormEvent, useMemo, useState } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { client, loadSession, saveSession } from "../api.ts";

export default function Join() {
  const { code: codeParam } = useParams();
  const nav = useNavigate();
  const location = useLocation();
  const existing = loadSession();
  const presetName =
    (location.state as { name?: string } | null)?.name ||
    localStorage.getItem("split-the-g:name") ||
    existing?.name ||
    "";

  const [name, setName] = useState(presetName);
  const [code, setCode] = useState((codeParam ?? "").toUpperCase());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const sameRoom = useMemo(
    () => existing && existing.code === code && existing.playerId,
    [existing, code],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (sameRoom && existing) {
        nav(`/room/${existing.code}`);
        return;
      }
      const { playerId, room } = await client.join(code, name, existing?.playerId);
      saveSession({ playerId, code: room.code, name: name.trim() });
      localStorage.setItem("split-the-g:name", name.trim());
      nav(`/room/${room.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="eyebrow">Join round</p>
      <h1>Pull up a stool</h1>
      <p className="lede">Same room code as your host. No account — just a name.</p>
      <form className="stack" onSubmit={submit}>
        <div>
          <label htmlFor="code">Room code</label>
          <input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={4}
            required
            autoCapitalize="characters"
          />
        </div>
        <div>
          <label htmlFor="name">Display name</label>
          <input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={20}
          />
        </div>
        <button className="btn gold" disabled={busy}>
          {busy ? "Joining…" : "Join"}
        </button>
        {error ? <p className="error">{error}</p> : null}
      </form>
    </div>
  );
}
