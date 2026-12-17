import { guestSessionSchema } from "@split-the-g/shared";

const STORAGE_KEY = "stg.seat";

export type SeatRecord = {
  roomId: string;
  code: string;
  playerId: string;
  token: string;
  expiresAt: number;
};

let memory: SeatRecord | null = null;

export function createGuestSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function loadSeat(now = Date.now()): SeatRecord | null {
  const seat = memory ?? readStored();
  if (!seat) return null;
  if (!isSeat(seat) || seat.expiresAt <= now) {
    clearSeat();
    return null;
  }
  return seat;
}

export function saveSeat(seat: SeatRecord): { persisted: boolean } {
  if (!isSeat(seat)) throw new Error("refusing to store an invalid seat");
  memory = seat;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(seat));
    return { persisted: true };
  } catch {
    // A failed write can leave the previous room's seat readable on reload.
    removeStored();
    return { persisted: false };
  }
}

export function clearSeat(): void {
  memory = null;
  removeStored();
}

function removeStored(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage already unavailable */
  }
}

function readStored(): SeatRecord | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isSeat(parsed)) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isSeat(value: unknown): value is SeatRecord {
  return guestSessionSchema.safeParse(value).success;
}
