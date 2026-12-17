import type Database from "better-sqlite3";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "@split-the-g/shared";
import { ROOM_CODE_ATTEMPTS } from "../limits.js";
import { get } from "../db/client.js";
import { CommandError } from "./commands.js";

export function allocateCode(sqlite: Database.Database, randomInt: (maxExclusive: number) => number): string {
  for (let attempt = 0; attempt < ROOM_CODE_ATTEMPTS; attempt += 1) {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      const index = randomInt(ROOM_CODE_ALPHABET.length);
      const symbol = ROOM_CODE_ALPHABET[index];
      if (symbol === undefined) throw new CommandError("UNAVAILABLE");
      code += symbol;
    }
    const existing = get(sqlite, "SELECT 1 AS hit FROM rooms WHERE code = ?", code);
    if (!existing) return code;
  }
  throw new CommandError("UNAVAILABLE");
}
