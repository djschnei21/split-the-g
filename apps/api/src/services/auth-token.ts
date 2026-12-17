import type Database from "better-sqlite3";
import { get } from "../db/client.js";
import { CommandError, hashToken } from "./commands.js";

export type RoomRow = {
  id: string;
  code: string;
  host_player_id: string | null;
  version: number;
  status: string;
  pot_unit_type: string;
  pot_unit_label: string;
  unit_scale: number;
  payout_mode: string;
  default_ante_minor: number;
  scoring_variant: string;
  drink_window_sec: number;
  simultaneous_reveal: number;
  current_round_id: string | null;
  created_at: number;
  expires_at: number;
};

export type PlayerRow = {
  id: string;
  room_id: string;
  nickname: string;
  avatar_emoji: string;
  nickname_key: string;
  session_token_hash: string;
  is_active: number;
  joined_at: number;
};

export function playerByHash(sqlite: Database.Database, tokenHash: string): PlayerRow | undefined {
  return get<PlayerRow>(
    sqlite,
    "SELECT * FROM players WHERE session_token_hash = ?",
    tokenHash,
  );
}

export function requireTokenHash(token: string): string {
  const hash = hashToken(token);
  if (!hash) throw new CommandError("INVALID_SESSION");
  return hash;
}

export function requireMember(
  sqlite: Database.Database,
  code: string,
  tokenHash: string,
  now: number,
): { room: RoomRow; player: PlayerRow } {
  const room = get<RoomRow>(sqlite, "SELECT * FROM rooms WHERE code = ?", code);
  if (!room) throw new CommandError("NOT_FOUND");
  if (now >= room.expires_at) throw new CommandError("ROOM_EXPIRED");
  const player = playerByHash(sqlite, tokenHash);
  if (!player || player.room_id !== room.id || player.is_active !== 1) {
    throw new CommandError("INVALID_SESSION");
  }
  return { room, player };
}
