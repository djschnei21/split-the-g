import {
  glassPlacementSchema,
  roomPreviewSchema,
  roomSnapshotSchema,
  sideBetBodySchema,
  type CreateRoomBody,
  type RoomPreview,
  type RoomSnapshot,
} from "@split-the-g/shared";

export type GlassPlacement = { glassTop: number; glassBottom: number; suggestedY: number };

export type SideBetBody = ReturnType<typeof sideBetBodySchema.parse>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, retryable: boolean, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export type SnapOutcome =
  | { ok: true; room: RoomSnapshot; placement: GlassPlacement | null }
  | { ok: false; ambiguous: true }
  | { ok: false; ambiguous: false; error: ApiError };

export type ApiClientOptions = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const RETRY_DELAYS = [1000, 2000];

export function createApiClient(options: ApiClientOptions = {}) {
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function request(path: string, init: RequestInit): Promise<Response> {
    return doFetch(path, {
      ...init,
      cache: "no-store",
      redirect: "error",
    });
  }

  async function jsonCommand(path: string, token: string, key: string, body: unknown): Promise<RoomSnapshot> {
    const payload = JSON.stringify(body);
    let last: ApiError | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await request(path, {
          method: path.endsWith("/settings") ? "PATCH" : "POST",
          headers: jsonHeaders(token, key),
          body: payload,
        });
        return await readRoom(response);
      } catch (error) {
        if (isAbort(error)) throw error;
        last = error instanceof ApiError ? error : new ApiError(0, "NETWORK", true, "The network dropped.");
        const delay = RETRY_DELAYS[attempt];
        if (!last.retryable || delay === undefined || attempt === 2) break;
        await sleep(delay);
      }
    }
    throw last ?? new ApiError(0, "NETWORK", true, "The network dropped.");
  }

  async function snap(path: string, token: string, key: string, bytes: Uint8Array, signal?: AbortSignal): Promise<SnapOutcome> {
    try {
      let response: Response;
      try {
        response = await request(path, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "image/jpeg",
            "x-session-token": token,
            "idempotency-key": key,
          },
          body: bytes as unknown as BodyInit,
          signal,
        });
      } catch {
        return { ok: false, ambiguous: true };
      }
      try {
        const body = await readJson(response);
        if (!response.ok) throw errorFrom(response.status, body);
        const room = body && typeof body === "object" && "room" in body ? roomSnapshotSchema.safeParse(body.room) : null;
        if (!room?.success) throw new ApiError(response.status, "BAD_RESPONSE", false, "The room update was unreadable.");
        const raw = body && typeof body === "object" && "placement" in body ? body.placement : undefined;
        const placement = glassPlacementSchema.safeParse(raw);
        return { ok: true, room: room.data, placement: placement.success ? placement.data : null };
      } catch (error) {
        if (error instanceof ApiError) return { ok: false, ambiguous: false, error };
        return { ok: false, ambiguous: true };
      }
    } finally {
      bytes.fill(0);
    }
  }

  return {
    createRoom(body: CreateRoomBody, token: string, key: string) {
      return jsonCommand("/api/rooms", token, key, body);
    },
    async preview(code: string): Promise<RoomPreview> {
      const response = await request(`/api/rooms/${encodeURIComponent(code)}/preview`, { method: "GET" });
      const body = await readJson(response);
      if (!response.ok) throw errorFrom(response.status, body);
      const preview = roomPreviewSchema.safeParse(body);
      if (!preview.success) throw new ApiError(response.status, "BAD_RESPONSE", false, "The room preview was unreadable.");
      return preview.data;
    },
    join(code: string, body: { nickname: string; avatarEmoji?: string }, token: string, key: string) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/join`, token, key, body);
    },
    async getRoom(code: string, token: string): Promise<RoomSnapshot> {
      const response = await request(`/api/rooms/${encodeURIComponent(code)}`, {
        method: "GET",
        headers: { accept: "application/json", "x-session-token": token },
      });
      return readRoom(response);
    },
    patchSettings(code: string, token: string, key: string, body: Record<string, unknown>) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/settings`, token, key, body);
    },
    transferHost(code: string, token: string, key: string, body: { expectedVersion: number; newHostPlayerId: string }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/host-transfer`, token, key, body);
    },
    claimHost(code: string, token: string, key: string, body: { expectedVersion: number }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/claim-host`, token, key, body);
    },
    kick(code: string, playerId: string, token: string, key: string, body: { expectedVersion: number }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/players/${encodeURIComponent(playerId)}/kick`, token, key, body);
    },
    async leave(code: string, token: string, key: string, body: { expectedVersion: number }): Promise<void> {
      const payload = JSON.stringify(body);
      let last: ApiError | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const response = await request(`/api/rooms/${encodeURIComponent(code)}/leave`, {
            method: "POST",
            headers: jsonHeaders(token, key),
            body: payload,
          });
          const parsed = await readJson(response);
          if (response.status === 401) return;
          if (!response.ok) throw errorFrom(response.status, parsed);
          return;
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) return;
          last = error instanceof ApiError ? error : new ApiError(0, "NETWORK", true, "The network dropped.");
          const delay = RETRY_DELAYS[attempt];
          if (!last.retryable || delay === undefined || attempt === 2) break;
          await sleep(delay);
        }
      }
      throw last ?? new ApiError(0, "NETWORK", true, "The network dropped.");
    },
    startRound(code: string, token: string, key: string, body: { expectedVersion: number }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds`, token, key, body);
    },
    beforeSnap(code: string, roundId: string, token: string, key: string, bytes: Uint8Array, signal?: AbortSignal) {
      return snap(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/before-snap`, token, key, bytes, signal);
    },
    setTarget(code: string, roundId: string, token: string, key: string, glassT: number) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/target`, token, key, { glassT });
    },
    lockWager(code: string, roundId: string, token: string, key: string) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/lock-wager`, token, key, {});
    },
    proposeBet(code: string, roundId: string, token: string, key: string, body: SideBetBody) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/side-bets`, token, key, body);
    },
    respondBet(code: string, roundId: string, betId: string, token: string, key: string, action: "accept" | "decline" | "cancel") {
      return jsonCommand(
        `/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/side-bets/${encodeURIComponent(betId)}/respond`,
        token,
        key,
        { action },
      );
    },
    startDrink(code: string, roundId: string, token: string, key: string, body: { expectedVersion: number }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/start-drink`, token, key, body);
    },
    afterSnap(code: string, roundId: string, token: string, key: string, bytes: Uint8Array, signal?: AbortSignal) {
      return snap(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/after-snap`, token, key, bytes, signal);
    },
    nudge(code: string, roundId: string, attemptId: string, token: string, key: string, body: { proposalIndex: number; nudgedLineYNorm: number }) {
      return jsonCommand(
        `/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/attempts/${encodeURIComponent(attemptId)}/nudge`,
        token,
        key,
        body,
      );
    },
    voteNudge(
      code: string,
      roundId: string,
      attemptId: string,
      token: string,
      key: string,
      body: { proposalIndex: number; vote: "approve" | "reject" },
    ) {
      return jsonCommand(
        `/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/attempts/${encodeURIComponent(attemptId)}/nudge-vote`,
        token,
        key,
        body,
      );
    },
    settle(code: string, roundId: string, token: string, key: string, body: { expectedVersion: number }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/settle`, token, key, body);
    },
    cancelRound(code: string, roundId: string, token: string, key: string, body: { expectedVersion: number }) {
      return jsonCommand(`/api/rooms/${encodeURIComponent(code)}/rounds/${encodeURIComponent(roundId)}/cancel`, token, key, body);
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

function jsonHeaders(token: string, key: string): HeadersInit {
  return {
    accept: "application/json",
    "content-type": "application/json",
    "x-session-token": token,
    "idempotency-key": key,
  };
}

async function readRoom(response: Response): Promise<RoomSnapshot> {
  const body = await readJson(response);
  if (!response.ok) throw errorFrom(response.status, body);
  const room = body && typeof body === "object" && "room" in body ? roomSnapshotSchema.safeParse(body.room) : null;
  if (!room?.success) throw new ApiError(response.status, "BAD_RESPONSE", false, "The room update was unreadable.");
  return room.data;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorFrom(status: number, body: unknown): ApiError {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error: unknown }).error;
    if (error && typeof error === "object") {
      const record = error as Record<string, unknown>;
      if (typeof record.code === "string" && typeof record.message === "string" && typeof record.retryable === "boolean") {
        return new ApiError(status, record.code, record.retryable, record.message);
      }
    }
  }
  return new ApiError(status, "BAD_RESPONSE", status >= 500, "The server sent an unexpected response.");
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
