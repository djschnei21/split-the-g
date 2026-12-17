import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RoomSnapshot } from "@split-the-g/shared";
import { FRAME_MAX_AGE_MS, LOST_FRAME_PURGE_MS } from "../lib/timings";
import type { PresenceMessage } from "../lib/ws-client";
import { createApiClient, type ApiClient } from "../lib/api-client";
import { releaseCanvas } from "../lib/camera";
import type { SeatRecord } from "../lib/session-store";
import { roomReadFailure, socketUrl, startRoomSocket, type ConnectionState, type RoomSocket } from "../lib/ws-client";

export type FrameKey = { roomId: string; roundId: string; viewerId: string; commandId: string };

type HeldFrame = {
  key: FrameKey;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  capturedAt: number;
};

type Clock = { serverNow: number; localNow: number };

type RoomContextValue = {
  seat: SeatRecord;
  api: ApiClient;
  snapshot: RoomSnapshot | null;
  connection: ConnectionState;
  presence: PresenceMessage | null;
  clock: Clock | null;
  frameAvailable: boolean;
  frameToken: number;
  revealRoundId: string | null;
  acceptSnapshot: (snapshot: RoomSnapshot) => void;
  holdFrame: (canvas: HTMLCanvasElement, key: FrameKey) => void;
  dropFrame: () => void;
  peekFrame: () => HeldFrame | null;
  resync: () => void;
  signOut: (message: string) => void;
};

const RoomContext = createContext<RoomContextValue | null>(null);

type Schedule = (fn: () => void, ms: number) => number;

type RoomProviderProps = {
  seat: SeatRecord;
  onSignedOut: (message: string) => void;
  children: ReactNode;
  client?: ApiClient;
  connect?: typeof startRoomSocket;
  now?: () => number;
  schedule?: Schedule;
  cancelSchedule?: (id: number) => void;
};

export function RoomProvider({
  seat,
  onSignedOut,
  children,
  client: clientProp,
  connect = startRoomSocket,
  now = () => Date.now(),
  schedule = (fn, ms) => window.setTimeout(fn, ms),
  cancelSchedule = (id) => window.clearTimeout(id),
}: RoomProviderProps) {
  const api = useMemo(() => clientProp ?? createApiClient(), [clientProp]);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [presence, setPresence] = useState<PresenceMessage | null>(null);
  const [clock, setClock] = useState<Clock | null>(null);
  const [frameAvailable, setFrameAvailable] = useState(false);
  const [frameToken, setFrameToken] = useState(0);
  const [revealRoundId, setRevealRoundId] = useState<string | null>(null);
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const frameRef = useRef<HeldFrame | null>(null);
  const frameTimer = useRef<number | null>(null);
  const offlineTimer = useRef<number | null>(null);
  const revealRef = useRef<string | null>(null);
  const socketRef = useRef<RoomSocket | null>(null);
  const signedOut = useRef(false);

  const clearOfflineTimer = () => {
    if (offlineTimer.current !== null) cancelSchedule(offlineTimer.current);
    offlineTimer.current = null;
  };

  const dropFrame = () => {
    const held = frameRef.current;
    if (!held) return;
    frameRef.current = null;
    clearOfflineTimer();
    if (frameTimer.current !== null) cancelSchedule(frameTimer.current);
    frameTimer.current = null;
    releaseCanvas(held.canvas);
    setFrameAvailable(false);
    setFrameToken((value) => value + 1);
  };

  const armOffline = () => {
    if (!frameRef.current || offlineTimer.current !== null) return;
    offlineTimer.current = schedule(dropFrame, LOST_FRAME_PURGE_MS);
  };

  const acceptSnapshot = (next: RoomSnapshot) => {
    if (signedOut.current) return;
    if (next.id !== seat.roomId || next.viewerId !== seat.playerId) return;
    const prev = snapshotRef.current;
    if (prev && next.version < prev.version) return;
    if (prev && next.version === prev.version && next.serverNow < prev.serverNow) return;
    const keep = Boolean(
      prev &&
        prev.id === next.id &&
        prev.viewerId === next.viewerId &&
        prev.round?.id &&
        prev.round.id === next.round?.id &&
        next.round?.status !== "SETTLED" &&
        next.round?.status !== "CANCELED" &&
        next.status !== "LOBBY",
    );
    if (!keep) dropFrame();
    snapshotRef.current = next;
    setSnapshot(next);
    setClock({ serverNow: next.serverNow, localNow: now() });
    if (next.round?.status === "REVIEW" && revealRef.current !== next.round.id) {
      revealRef.current = next.round.id;
      setRevealRoundId(next.round.id);
    }
  };

  const connectionRef = useRef<ConnectionState>("connecting");
  const acceptRef = useRef(acceptSnapshot);
  const dropRef = useRef(dropFrame);
  acceptRef.current = acceptSnapshot;
  dropRef.current = dropFrame;

  const signOut = (message: string) => {
    if (signedOut.current) return;
    signedOut.current = true;
    dropFrame();
    socketRef.current?.stop();
    onSignedOut(message);
  };

  useEffect(() => {
    let active = true;
    signedOut.current = false;
    const onConnection = (state: ConnectionState) => {
      if (!active || signedOut.current) return;
      connectionRef.current = state;
      setConnection(state);
      if (state === "unauthorized") {
        signOut("Your seat is no longer valid.");
        return;
      }
      if (state === "expired") {
        signOut("This room has expired.");
        return;
      }
      if (state === "offline") {
        setPresence(null);
        armOffline();
      }
      if (state === "online") clearOfflineTimer();
    };
    const socket = connect({
      url: socketUrl(),
      code: seat.code,
      token: seat.token,
      roomId: seat.roomId,
      viewerId: seat.playerId,
      fetchRoom: () => api.getRoom(seat.code, seat.token),
      onSnapshot: (next) => acceptRef.current(next),
      onPresence: setPresence,
      onConnection,
    });
    socketRef.current = socket;
    const onPageHide = () => dropRef.current();
    const onPageShow = (event: PageTransitionEvent) => {
      const held = frameRef.current;
      if (event.persisted || (held && now() - held.capturedAt >= FRAME_MAX_AGE_MS)) dropRef.current();
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") dropRef.current();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVis);
    void api.getRoom(seat.code, seat.token)
      .then((next) => {
        if (active) acceptRef.current(next);
      })
      .catch((error: unknown) => {
        const failure = roomReadFailure(error);
        if (failure) onConnection(failure);
      });
    return () => {
      active = false;
      signedOut.current = true;
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVis);
      socket.stop();
      dropRef.current();
    };
    // The seat identity is the connection key. Callbacks are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, connect, seat.code, seat.playerId, seat.roomId, seat.token]);

  const value: RoomContextValue = {
    seat,
    api,
    snapshot,
    connection,
    presence,
    clock,
    frameAvailable,
    frameToken,
    revealRoundId,
    acceptSnapshot,
    holdFrame(canvas, key) {
      const round = snapshotRef.current?.round;
      if (
        signedOut.current ||
        document.visibilityState === "hidden" ||
        key.roomId !== seat.roomId ||
        key.viewerId !== seat.playerId ||
        key.roundId !== round?.id ||
        round.status !== "DRINKING"
      ) {
        releaseCanvas(canvas);
        return;
      }
      dropFrame();
      frameRef.current = { key, canvas, width: canvas.width, height: canvas.height, capturedAt: now() };
      setFrameAvailable(true);
      setFrameToken((token) => token + 1);
      frameTimer.current = schedule(() => dropFrame(), FRAME_MAX_AGE_MS);
      if (connectionRef.current === "offline") armOffline();
    },
    dropFrame,
    peekFrame: () => frameRef.current,
    resync: () => socketRef.current?.resync(),
    signOut,
  };

  return <RoomContext.Provider value={value}>{children}</RoomContext.Provider>;
}

export function useRoom(): RoomContextValue {
  const value = useContext(RoomContext);
  if (!value) throw new Error("useRoom requires a room");
  return value;
}
