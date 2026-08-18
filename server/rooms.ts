import { createPotProvider } from "./pot.ts";
import type {
  PlayerPublic,
  PotPublic,
  RoomPublic,
  RoundStatus,
  ScoreMeta,
  WagerUnit,
  WagerVote,
} from "../shared/types.ts";
import { ROOM_CODE_LENGTH } from "../shared/types.ts";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const pot = createPotProvider();

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Player = {
  id: string;
  /** Secret. Never copied into PlayerPublic / RoomPublic. */
  token: string;
  name: string;
  isHost: boolean;
  connected: boolean;
  wager: WagerVote;
  score: number | null;
  scoreMeta: ScoreMeta | null;
  submittedAt: number | null;
};

type Room = {
  code: string;
  createdAt: number;
  status: RoundStatus;
  wagerAmount: number | null;
  wagerUnit: WagerUnit;
  players: Map<string, Player>;
  calledEarly: boolean;
  pot: PotPublic | null;
};

function randomCode(len = ROOM_CODE_LENGTH) {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

function publicPlayer(p: Player): PlayerPublic {
  return {
    id: p.id,
    name: p.name,
    isHost: p.isHost,
    connected: p.connected,
    wager: p.wager,
    score: p.score,
    scoreMeta: p.scoreMeta,
    submittedAt: p.submittedAt,
  };
}

export function publicRoom(room: Room): RoomPublic {
  return {
    code: room.code,
    status: room.status,
    wagerAmount: room.wagerAmount,
    wagerUnit: room.wagerUnit,
    players: [...room.players.values()].map(publicPlayer),
    pot: room.pot,
    calledEarly: room.calledEarly,
  };
}

export class RoomStore {
  private rooms = new Map<string, Room>();
  onChange: ((room: RoomPublic) => void) | null = null;

  private emit(room: Room) {
    this.onChange?.(publicRoom(room));
  }

  private get(code: string): Room {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) throw new HttpError(404, "No round with that code.");
    return room;
  }

  private playerByToken(room: Room, token: string): Player {
    if (!token) throw new HttpError(403, "You are not in this round.");
    for (const player of room.players.values()) {
      if (player.token === token) return player;
    }
    throw new HttpError(403, "You are not in this round.");
  }

  prune() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (now - room.createdAt > ROOM_TTL_MS) this.rooms.delete(code);
    }
  }

  create(name: string) {
    const trimmed = sanitizeName(name);
    let code = randomCode();
    while (this.rooms.has(code)) code = randomCode();
    const player = newPlayer(trimmed, true);
    const room: Room = {
      code,
      createdAt: Date.now(),
      status: "lobby",
      wagerAmount: null,
      wagerUnit: "pints",
      players: new Map([[player.id, player]]),
      calledEarly: false,
      pot: null,
    };
    this.rooms.set(code, room);
    this.emit(room);
    return { playerId: player.id, token: player.token, room: publicRoom(room) };
  }

  join(code: string, name: string, token?: string) {
    const room = this.get(code);
    if (token) {
      const existing = [...room.players.values()].find((p) => p.token === token);
      if (existing) {
        existing.connected = true;
        if (name) existing.name = sanitizeName(name);
        this.emit(room);
        return { playerId: existing.id, token: existing.token, room: publicRoom(room) };
      }
    }
    if (room.status !== "lobby" && room.status !== "wager") {
      throw new HttpError(409, "That round already locked. Catch the next one.");
    }
    if (room.players.size >= 12) {
      throw new HttpError(409, "Round is full (12).");
    }
    const player = newPlayer(sanitizeName(name), false);
    room.players.set(player.id, player);
    this.emit(room);
    return { playerId: player.id, token: player.token, room: publicRoom(room) };
  }

  snapshot(code: string) {
    return publicRoom(this.get(code));
  }

  setConnected(code: string, token: string, connected: boolean) {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return;
    const player = [...room.players.values()].find((p) => p.token === token);
    if (!player) return;
    player.connected = connected;
    this.emit(room);
  }

  proposeWager(code: string, token: string, amount: number, unit: WagerUnit) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (!player.isHost) throw new HttpError(403, "Only the host can propose a wager.");
    if (room.status !== "lobby" && room.status !== "wager") {
      throw new HttpError(409, "Wager is already locked.");
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
      throw new HttpError(400, "Pick a mock stake between 0 and 1,000,000.");
    }
    if (unit !== "pints" && unit !== "mock-sats") {
      throw new HttpError(400, "Unit must be pints or mock-sats.");
    }
    room.wagerAmount = Math.round(amount * 100) / 100;
    room.wagerUnit = unit;
    room.status = "wager";
    room.pot = null;
    for (const p of room.players.values()) p.wager = "pending";
    this.emit(room);
    return publicRoom(room);
  }

  agree(code: string, token: string) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (room.status !== "wager" || room.wagerAmount == null) {
      throw new HttpError(409, "No wager to agree to yet.");
    }
    player.wager = "agreed";
    const allIn = [...room.players.values()].every((p) => p.wager === "agreed");
    if (allIn) {
      this.lockAndScan(room);
    } else {
      this.emit(room);
    }
    return publicRoom(room);
  }

  private lockAndScan(room: Room) {
    const playerIds = [...room.players.keys()];
    const stake = room.wagerAmount ?? 0;
    void pot.lockStake({
      roundId: room.code,
      playerIds,
      stake,
      unit: room.wagerUnit,
    });
    room.status = "scan";
    room.calledEarly = false;
    for (const p of room.players.values()) {
      p.score = null;
      p.scoreMeta = null;
      p.submittedAt = null;
    }
    this.emit(room);
  }

  decline(code: string, token: string) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (player.isHost) {
      throw new HttpError(400, "Host should revise the wager rather than leave it.");
    }
    room.players.delete(player.id);
    if (room.players.size === 0) {
      this.rooms.delete(room.code);
      return { left: true, room: null as RoomPublic | null };
    }
    if (
      room.status === "wager" &&
      room.wagerAmount != null &&
      [...room.players.values()].every((p) => p.wager === "agreed") &&
      room.players.size > 0
    ) {
      this.lockAndScan(room);
    } else {
      this.emit(room);
    }
    return { left: true, room: publicRoom(room) };
  }

  leave(code: string, token: string) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (player.isHost && room.players.size > 1) {
      const next = [...room.players.values()].find((p) => p.id !== player.id);
      if (next) next.isHost = true;
    }
    room.players.delete(player.id);
    if (room.players.size === 0) {
      this.rooms.delete(room.code);
      return { left: true, room: null as RoomPublic | null };
    }
    this.emit(room);
    return { left: true, room: publicRoom(room) };
  }

  async submitScore(code: string, token: string, score: number, meta: ScoreMeta) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (room.status !== "scan") {
      throw new HttpError(409, "This round is not scanning yet.");
    }
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      throw new HttpError(400, "Score must be 0–100.");
    }
    player.score = Math.round(score * 10) / 10;
    player.scoreMeta = meta;
    player.submittedAt = Date.now();
    const allIn = [...room.players.values()].every((p) => p.score != null);
    if (allIn) {
      await this.finish(room);
    } else {
      this.emit(room);
    }
    return publicRoom(room);
  }

  async callTime(code: string, token: string) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (!player.isHost) throw new HttpError(403, "Only the host can call time.");
    if (room.status !== "scan") throw new HttpError(409, "Nothing to call yet.");
    const any = [...room.players.values()].some((p) => p.score != null);
    if (!any) throw new HttpError(409, "Need at least one scan before calling time.");
    room.calledEarly = true;
    await this.finish(room);
    return publicRoom(room);
  }

  private async finish(room: Room) {
    if (room.status === "results") return;
    room.status = "results";
    const scored = [...room.players.values()].filter((p) => p.score != null);
    const best = Math.max(...scored.map((p) => p.score as number));
    const winnerIds = scored.filter((p) => p.score === best).map((p) => p.id);
    const stake = room.wagerAmount ?? 0;
    const total = stake * room.players.size;
    const receipt = await pot.settle({
      roundId: room.code,
      winnerIds,
      total,
      unit: room.wagerUnit,
    });
    room.pot = {
      kind: "mock",
      unit: room.wagerUnit,
      stake,
      total,
      settled: true,
      winnerIds,
      txId: receipt.txId,
      note: receipt.note,
    };
    this.emit(room);
  }

  again(code: string, token: string) {
    const room = this.get(code);
    const player = this.playerByToken(room, token);
    if (!player.isHost) throw new HttpError(403, "Only the host can start another round.");
    room.status = "lobby";
    room.wagerAmount = null;
    room.calledEarly = false;
    room.pot = null;
    for (const p of room.players.values()) {
      p.wager = "pending";
      p.score = null;
      p.scoreMeta = null;
      p.submittedAt = null;
    }
    this.emit(room);
    return publicRoom(room);
  }
}

function newPlayer(name: string, isHost: boolean): Player {
  return {
    id: crypto.randomUUID(),
    token: crypto.randomUUID(),
    name,
    isHost,
    connected: true,
    wager: "pending",
    score: null,
    scoreMeta: null,
    submittedAt: null,
  };
}

export function sanitizeName(name: string) {
  const trimmed = name.trim().replace(/\s+/g, " ").slice(0, 20);
  if (trimmed.length < 1) throw new HttpError(400, "Enter a display name.");
  return trimmed;
}

export const rooms = new RoomStore();
