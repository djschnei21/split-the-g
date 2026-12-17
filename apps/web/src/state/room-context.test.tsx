import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomSnapshot } from "@split-the-g/shared";
import type { ApiClient } from "../lib/api-client";
import type { SeatRecord } from "../lib/session-store";
import { RoomProvider, useRoom, type FrameKey } from "./room-context";

const seat: SeatRecord = {
  roomId: "room-1",
  code: "2345",
  playerId: "p1",
  token: "t".repeat(43),
  expiresAt: Date.now() + 60_000,
};

function snapshot(version: number, roundStatus: "DRINKING" | "REVIEW" | "SETTLED" | null, roomId = "room-1"): RoomSnapshot {
  return {
    id: roomId,
    code: "2345",
    version,
    serverNow: 1_000,
    expiresAt: Date.now() + 60_000,
    status: roundStatus === "SETTLED" ? "SETTLED" : roundStatus === "REVIEW" ? "REVIEW" : roundStatus === "DRINKING" ? "DRINKING" : "LOBBY",
    hostPlayerId: "p1",
    viewerId: "p1",
    settings: {
      potUnitType: "points",
      potUnitLabel: "pts",
      unitScale: 1,
      payoutMode: "winner_takes_pot",
      defaultAnteMinor: 5,
      scoringVariant: "g_crossbar",
      drinkWindowSec: 180,
      simultaneousReveal: true,
    },
    players: [],
    round: roundStatus
      ? {
          id: "round-1",
          roundNumber: 1,
          status: roundStatus,
          payoutMode: "winner_takes_pot",
          scoringVariant: "g_crossbar",
          anteAmountMinor: 5,
          drinkWindowSec: 180,
          simultaneousReveal: true,
          startedAt: 1,
          drinkingStartedAt: 1,
          drinkDeadlineAt: 2,
          reviewStartedAt: roundStatus === "REVIEW" ? 1 : null,
          settledAt: roundStatus === "SETTLED" ? 2 : null,
          potTotalMinor: 0,
          attempts: [],
          sideBets: [],
        }
      : null,
    balances: [],
    transfers: [],
    lastSettlement: null,
  };
}

function Probe() {
  const room = useRoom();
  const [label, setLabel] = useState("idle");
  const key: FrameKey = { roomId: "room-1", roundId: "round-1", viewerId: "p1", commandId: "c1" };
  return (
    <div>
      <p>{room.snapshot ? `${room.snapshot.version}:${room.frameAvailable ? "frame" : "empty"}:${room.revealRoundId ?? "none"}` : "loading"}</p>
      <p>{label}</p>
      <button
        type="button"
        onClick={() => {
          const canvas = document.createElement("canvas");
          canvas.width = 8;
          canvas.height = 8;
          room.holdFrame(canvas, key);
          setLabel(String(canvas.width));
        }}
      >
        Hold
      </button>
      <button
        type="button"
        onClick={() => {
          room.dropFrame();
          room.dropFrame();
          setLabel("dropped");
        }}
      >
        Drop
      </button>
      <button type="button" onClick={() => room.acceptSnapshot(snapshot(2, "REVIEW"))}>Review</button>
      <button type="button" onClick={() => room.acceptSnapshot(snapshot(1, "REVIEW"))}>Stale</button>
      <button type="button" onClick={() => room.acceptSnapshot(snapshot(3, "SETTLED"))}>Settle</button>
    </div>
  );
}

function renderRoom() {
  const stops: number[] = [];
  const client = {
    getRoom: vi.fn(async () => snapshot(1, "DRINKING")),
  } as unknown as ApiClient;
  render(
    <RoomProvider
      seat={seat}
      client={client}
      connect={() => ({
        resync() {},
        stop() {
          stops.push(1);
        },
      })}
      onSignedOut={() => undefined}
    >
      <Probe />
    </RoomProvider>,
  );
  return { stops, client };
}

afterEach(() => cleanup());

describe("room context", () => {
  it("purges twice, ignores a stale snapshot, reveals once, and drops the frame before settlement", async () => {
    renderRoom();
    expect(await screen.findByText("1:empty:none")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hold" }));
    expect(screen.getByText("1:frame:none")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText("2:frame:round-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(screen.getByText("2:frame:round-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stale" }));
    expect(screen.getByText("2:frame:round-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Settle" }));
    expect(screen.getByText("3:empty:round-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    expect(screen.getByText("dropped")).toBeTruthy();
  });

  it("tears the socket down safely under strict mode", () => {
    const stops: number[] = [];
    const { unmount } = render(
      <StrictMode>
        <RoomProvider
          seat={seat}
          client={{ getRoom: async () => snapshot(1, null) } as unknown as ApiClient}
          connect={() => ({ resync() {}, stop() { stops.push(1); } })}
          onSignedOut={() => undefined}
        >
          <p>room</p>
        </RoomProvider>
      </StrictMode>,
    );
    unmount();
    expect(stops.length).toBeGreaterThan(0);
  });

  it("drops the frame when the tab is hidden", async () => {
    renderRoom();
    await screen.findByText("1:empty:none");
    fireEvent.click(screen.getByRole("button", { name: "Hold" }));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.getByText("1:empty:none")).toBeTruthy();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });
});
