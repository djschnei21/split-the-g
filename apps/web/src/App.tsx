import { ArrowLeft, Beer, Camera, CircleHelp, Trophy, UsersRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_ACTIVE_PLAYERS } from "@split-the-g/shared";
import { subscribeBanner, setAppBanner } from "./lib/banner";
import { clearSeat, loadSeat } from "./lib/session-store";
import { matchPath, navigate, type Route } from "./router";
import { HomePage } from "./pages/HomePage";
import { JoinPage } from "./pages/JoinPage";
import { RoomPage } from "./pages/RoomPage";
import { RoomProvider } from "./state/room-context";

export function App() {
  const [route, setRoute] = useState<Route>(() => matchPath(window.location.pathname));
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => subscribeBanner(setBanner), []);
  useEffect(() => {
    const onPop = () => {
      setRoute(matchPath(window.location.pathname));
      window.scrollTo(0, 0);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return (
    <div className={`shell ${route.name === "home" ? "home" : ""}`}>
      <header className="bar">
        {route.name === "home" ? (
          <span>
            <UsersRound size={18} /> 2–{MAX_ACTIVE_PLAYERS} players
          </span>
        ) : (
          <button type="button" onClick={() => navigate("/")}>
            <ArrowLeft size={18} /> Home
          </button>
        )}
        {route.name === "room" ? <strong className="bar-code">{route.code}</strong> : null}
        <HowToPlay />
      </header>
      {banner ? (
        <div className="notice row" role="status">
          <span>{banner}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setAppBanner(null)}>
            <X />
          </button>
        </div>
      ) : null}
      {route.name === "home" ? <HomePage /> : null}
      {route.name === "join" ? <JoinPage key={route.code} code={route.code} /> : null}
      {route.name === "room" ? <RoomGate key={route.code} code={route.code} /> : null}
      {route.name === "unknown" ? (
        <main className="panel stack">
          <h1>That page isn't a room</h1>
          <p>Check the four-character code or ask the host for a fresh link.</p>
          <button type="button" className="btn primary" onClick={() => navigate("/")}>
            Back home
          </button>
        </main>
      ) : null}
    </div>
  );
}

function HowToPlay() {
  const sheet = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => sheet.current?.showModal()}>
        <CircleHelp size={18} /> How to play
      </button>
      <dialog ref={sheet} className="sheet" aria-labelledby="rules-title">
        <div className="row">
          <h2 id="rules-title">How to play</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => sheet.current?.close()}>
            <X />
          </button>
        </div>
        <ol className="rules">
          <li>
            <UsersRound />
            <div>
              <h3>Get the table together</h3>Host a room or join with a code. Check the target and the stakes before you
              play.
            </div>
          </li>
          <li>
            <Camera />
            <div>
              <h3>Snap a full pint</h3>Face the logo toward the camera. Once the photo checks out, lock in your wager.
            </div>
          </li>
          <li>
            <Beer />
            <div>
              <h3>Wait for Sláinte</h3>When the host starts the timer, take a sip. Aim to land the foam line on the target,
              then snap the pint again.
            </div>
          </li>
          <li>
            <Trophy />
            <div>
              <h3>Compare your splits</h3>The closer to the line, the higher the score. Review adjustments together, then
              settle up in person.
            </div>
          </li>
        </ol>
        <button className="btn primary" type="button" onClick={() => sheet.current?.close()}>
          Got it
        </button>
      </dialog>
    </>
  );
}

function RoomGate({ code }: { code: string }) {
  const [seat] = useState(() => loadSeat());
  const allowed = seat?.code === code;
  useEffect(() => {
    if (!allowed) navigate(`/join/${code}`, true);
  }, [allowed, code]);
  if (!seat || !allowed) return <p>Sending you to join…</p>;
  return (
    <RoomProvider
      seat={seat}
      onSignedOut={(message) => {
        clearSeat();
        setAppBanner(message);
        navigate("/", true);
      }}
    >
      <RoomPage />
    </RoomProvider>
  );
}
