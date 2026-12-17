import { describe, expect, it } from "vitest";
import {
  AVATAR_EMOJIS,
  ROOM_CODE_ALPHABET,
  ROOM_TTL_MS,
} from "../constants.js";
import {
  UnitError,
  assertCommonAmount,
  assertScale,
  canonicalUnit,
  formatMinor,
  formatScore,
  isRoomExpired,
  isValidRoomCode,
  normalizeRoomCode,
  parseAvatar,
  parseMinor,
  parseNickname,
  parseThresholdQ,
  roomExpiresAt,
} from "../units.js";

describe("room codes and expiry", () => {
  it("uses 30 distinct unambiguous symbols", () => {
    expect(ROOM_CODE_ALPHABET).toBe("ABCDEFGHJKMNPQRSTVWXYZ23456789");
    expect(new Set(ROOM_CODE_ALPHABET).size).toBe(30);
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[01OIUL]/);
  });

  it("trims and uppercases a four-symbol code", () => {
    expect(normalizeRoomCode(" ab23 ")).toBe("AB23");
    expect(isValidRoomCode("ab23")).toBe(true);
    expect(isValidRoomCode("IIII")).toBe(false);
    expect(isValidRoomCode("AB2")).toBe(false);
    expect(isValidRoomCode("AB230")).toBe(false);
  });

  it("expires exactly 18 hours after creation", () => {
    const createdAt = 1_000;
    const expiresAt = roomExpiresAt(createdAt);
    expect(expiresAt - createdAt).toBe(ROOM_TTL_MS);
    expect(isRoomExpired(expiresAt, expiresAt - 1)).toBe(false);
    expect(isRoomExpired(expiresAt, expiresAt)).toBe(true);
  });
});

describe("nicknames and avatars", () => {
  it("normalizes case and unicode", () => {
    expect(parseNickname("  ÁbC  ")).toEqual({ nickname: "ÁbC", nicknameKey: "ábc" });
    const composed = parseNickname("é");
    const decomposed = parseNickname("e\u0301");
    expect(decomposed.nickname).toBe(composed.nickname);
    expect(decomposed.nicknameKey).toBe(composed.nicknameKey);
  });

  it("rejects length, controls, and bidi overrides", () => {
    expect(parseNickname("a".repeat(20)).nickname).toHaveLength(20);
    expect(() => parseNickname("a".repeat(21))).toThrow(UnitError);
    expect(() => parseNickname("   ")).toThrow(UnitError);
    expect(() => parseNickname("a\nb")).toThrow(UnitError);
    expect(() => parseNickname("a\u202Eb")).toThrow(UnitError);
  });

  it("accepts the avatar allowlist and its variation-selector form", () => {
    expect(AVATAR_EMOJIS).toHaveLength(6);
    expect(parseAvatar("☘️")).toBe("☘️");
    expect(parseAvatar("☘")).toBe("☘️");
    expect(() => parseAvatar("🍕")).toThrow(UnitError);
  });
});

describe("minor units", () => {
  it("parses and formats currency and custom integers", () => {
    expect(parseMinor("0.01", 100)).toBe(1);
    expect(parseMinor("1.05", 100)).toBe(105);
    expect(parseMinor("1.5", 100)).toBe(150);
    expect(formatMinor(1, 100, "$")).toBe("$0.01");
    expect(formatMinor(105, 100, "$")).toBe("$1.05");
    expect(parseMinor("5", 1)).toBe(5);
    expect(formatMinor(5, 1, "rounds")).toBe("5 rounds");
    expect(formatScore(9745)).toBe("97.45");
    expect(formatScore(10000)).toBe("100.00");
  });

  it("rejects fractions, exponents, signs, and unsafe integers", () => {
    expect(() => parseMinor("1.005", 100)).toThrow(/excess precision/);
    expect(() => parseMinor("1e2", 100)).toThrow(UnitError);
    expect(() => parseMinor("-1", 1)).toThrow(UnitError);
    expect(() => parseMinor("1,000", 1)).toThrow(UnitError);
    expect(() => parseMinor("5.0", 1)).toThrow(/fraction/);
    expect(() => parseMinor("9007199254740993", 1)).toThrow(/unsafe integer/);
  });

  it("rejects unit and payout mismatches", () => {
    expect(canonicalUnit("currency", "£").unitScale).toBe(100);
    expect(canonicalUnit("custom", " rounds ").potUnitLabel).toBe("rounds");
    expect(() => canonicalUnit("points", "£")).toThrow(UnitError);
    expect(() => assertScale("currency", 1)).toThrow(/scale mismatch/);
    expect(() => assertScale("points", 100)).toThrow(/scale mismatch/);
    expect(() => assertCommonAmount("side_bets", 5)).toThrow(/zero common amount/);
    expect(() => assertCommonAmount("winner_takes_pot", 0)).toThrow(/out of range/);
    expect(() => assertCommonAmount("loser_buys_round", 1.5)).toThrow(UnitError);
  });

  it("parses threshold text as integer hundredths", () => {
    expect(parseThresholdQ("90")).toBe(9000);
    expect(parseThresholdQ("90.00")).toBe(9000);
    expect(parseThresholdQ("90.5")).toBe(9050);
    expect(parseThresholdQ("100")).toBe(10000);
    expect(parseThresholdQ("0")).toBe(0);
    expect(() => parseThresholdQ("100.01")).toThrow(UnitError);
    expect(() => parseThresholdQ("90.005")).toThrow(UnitError);
    expect(() => parseThresholdQ("1e2")).toThrow(UnitError);
    expect(() => parseThresholdQ("-1")).toThrow(UnitError);
  });
});
