import { useEffect, useState } from "react";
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
    const onPop = () => setRoute(matchPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return (
    <div className="mx-auto min-h-full max-w-md px-4 py-4">
      <header className="mb-4 flex items-baseline justify-between gap-3">
        <p className="text-lg font-semibold">Split the G</p>
        {route.name !== "home" ? (
          <button type="button" className="min-h-11 text-sm text-gold" onClick={() => navigate("/")}>
            Home
          </button>
        ) : null}
      </header>
      {banner ? (
        <p className="mb-4 rounded-xl border border-gold/50 px-3 py-2 text-sm" role="status">
          {banner}
        </p>
      ) : null}
      {route.name === "home" ? <HomePage /> : null}
      {route.name === "join" ? <JoinPage code={route.code} /> : null}
      {route.name === "room" ? <RoomGate code={route.code} /> : null}
      {route.name === "unknown" ? (
        <section className="space-y-3">
          <h1 className="text-2xl font-semibold">That page isn't a room</h1>
          <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" onClick={() => navigate("/")}>
            Back home
          </button>
        </section>
      ) : null}
    </div>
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
