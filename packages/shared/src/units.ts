import {
  CURRENCY_LABELS,
  CURRENCY_SCALE,
  CUSTOM_LABEL_MAX,
  DRINKS_LABEL,
  INTEGER_SCALE,
  MAX_STAKE_MINOR,
  MIN_STAKE_MINOR,
  NICKNAME_MAX_CODE_POINTS,
  NICKNAME_MIN_CODE_POINTS,
  POINTS_LABEL,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_TTL_MS,
  SCORE_Q_MAX,
  type AvatarEmoji,
  type CurrencyLabel,
  type PayoutMode,
  type PotUnitType,
  type UnitScale,
  AVATAR_EMOJIS,
} from "./constants.js";

export class UnitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnitError";
  }
}

const BIDI_CODE_POINTS = new Set([
  0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);

const MAX_SAFE_INTEGER_DIGITS = "9007199254740991";

export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase();
}

export function isValidRoomCode(input: string): boolean {
  const code = normalizeRoomCode(input);
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const symbol of code) {
    if (!ROOM_CODE_ALPHABET.includes(symbol)) return false;
  }
  return true;
}

export function roomExpiresAt(createdAtMs: number): number {
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) {
    throw new UnitError("invalid createdAt");
  }
  const expiresAt = createdAtMs + ROOM_TTL_MS;
  if (!Number.isSafeInteger(expiresAt)) throw new UnitError("invalid expiry");
  return expiresAt;
}

export function isRoomExpired(expiresAtMs: number, nowMs: number): boolean {
  if (!Number.isSafeInteger(expiresAtMs) || !Number.isSafeInteger(nowMs)) {
    throw new UnitError("invalid time");
  }
  return nowMs >= expiresAtMs;
}

function isControlOrBidi(codePoint: number): boolean {
  return (
    codePoint <= 0x1f ||
    codePoint === 0x7f ||
    (codePoint >= 0x80 && codePoint <= 0x9f) ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
    codePoint === 0x2028 ||
    codePoint === 0x2029 ||
    BIDI_CODE_POINTS.has(codePoint)
  );
}

export function parseNickname(input: string): { nickname: string; nicknameKey: string } {
  if (typeof input !== "string") throw new UnitError("invalid nickname");
  const nickname = input.trim().normalize("NFC");
  const codePoints = [...nickname];
  if (codePoints.length < NICKNAME_MIN_CODE_POINTS || codePoints.length > NICKNAME_MAX_CODE_POINTS) {
    throw new UnitError("invalid nickname");
  }
  for (const symbol of codePoints) {
    const codePoint = symbol.codePointAt(0);
    if (codePoint === undefined || isControlOrBidi(codePoint)) {
      throw new UnitError("invalid nickname");
    }
  }
  return { nickname, nicknameKey: nickname.toLowerCase().normalize("NFC") };
}

function withoutVariationSelector(value: string): string {
  return value.normalize("NFC").replaceAll("\uFE0F", "");
}

export function parseAvatar(input: string): AvatarEmoji {
  const key = withoutVariationSelector(input.trim());
  const match = AVATAR_EMOJIS.find((emoji) => withoutVariationSelector(emoji) === key);
  if (!match) throw new UnitError("invalid avatar");
  return match;
}

export function canonicalUnit(type: PotUnitType, label: string): { potUnitLabel: string; unitScale: UnitScale } {
  if (typeof label !== "string") throw new UnitError("invalid pot unit");
  const potUnitLabel = label.trim();
  if (type === "points") {
    if (potUnitLabel !== POINTS_LABEL) throw new UnitError("invalid pot unit");
    return { potUnitLabel, unitScale: INTEGER_SCALE };
  }
  if (type === "drinks") {
    if (potUnitLabel !== DRINKS_LABEL) throw new UnitError("invalid pot unit");
    return { potUnitLabel, unitScale: INTEGER_SCALE };
  }
  if (type === "currency") {
    if (!CURRENCY_LABELS.includes(potUnitLabel as CurrencyLabel)) throw new UnitError("invalid pot unit");
    return { potUnitLabel, unitScale: CURRENCY_SCALE };
  }
  if (!/^[A-Za-z0-9 ]{1,12}$/.test(potUnitLabel) || potUnitLabel.length > CUSTOM_LABEL_MAX) {
    throw new UnitError("invalid pot unit");
  }
  return { potUnitLabel, unitScale: INTEGER_SCALE };
}

export function assertScale(type: PotUnitType, scale: number): asserts scale is UnitScale {
  const expected = type === "currency" ? CURRENCY_SCALE : INTEGER_SCALE;
  if (scale !== expected) throw new UnitError("scale mismatch");
}

export function assertCommonAmount(mode: PayoutMode, amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor)) throw new UnitError("unsafe integer");
  if (mode === "side_bets") {
    if (amountMinor !== 0) throw new UnitError("side bets require zero common amount");
    return;
  }
  if (amountMinor < MIN_STAKE_MINOR || amountMinor > MAX_STAKE_MINOR) {
    throw new UnitError("amount out of range");
  }
}

function parseUnsignedDigits(digits: string): number {
  const normalized = digits.replace(/^0+/, "") || "0";
  if (normalized.length > MAX_SAFE_INTEGER_DIGITS.length) throw new UnitError("unsafe integer");
  if (normalized.length === MAX_SAFE_INTEGER_DIGITS.length && normalized > MAX_SAFE_INTEGER_DIGITS) {
    throw new UnitError("unsafe integer");
  }
  return Number(normalized);
}

export function parseMinor(text: string, scale: UnitScale): number {
  if (typeof text !== "string" || (scale !== INTEGER_SCALE && scale !== CURRENCY_SCALE)) {
    throw new UnitError("invalid amount");
  }
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new UnitError("invalid amount");
  const pieces = trimmed.split(".");
  const whole = pieces[0] ?? "0";
  const fraction = pieces[1] ?? "";
  if (whole.length > 1 && whole.startsWith("0")) throw new UnitError("invalid amount");
  const decimals = scale === CURRENCY_SCALE ? 2 : 0;
  if (scale === INTEGER_SCALE && trimmed.includes(".")) throw new UnitError("fraction at scale 1");
  if (fraction.length > decimals) throw new UnitError("excess precision");
  const padded = fraction.padEnd(decimals, "0");
  return parseUnsignedDigits(`${whole}${padded}`);
}

export function formatMinor(minor: number, scale: UnitScale, label: string): string {
  if (!Number.isSafeInteger(minor) || (scale !== INTEGER_SCALE && scale !== CURRENCY_SCALE)) {
    throw new UnitError("invalid amount");
  }
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  if (scale === CURRENCY_SCALE) {
    const whole = Math.floor(absolute / CURRENCY_SCALE);
    const cents = absolute % CURRENCY_SCALE;
    const centsText = cents < 10 ? `0${cents}` : String(cents);
    return `${sign}${label}${whole}.${centsText}`;
  }
  return `${sign}${absolute} ${label}`;
}

export function parseThresholdQ(text: string): number {
  const hundredths = parseMinor(text, CURRENCY_SCALE);
  if (hundredths > SCORE_Q_MAX) throw new UnitError("threshold out of range");
  return hundredths;
}

export function formatScore(scoreQ: number): string {
  if (!Number.isSafeInteger(scoreQ) || scoreQ < 0 || scoreQ > SCORE_Q_MAX) {
    throw new UnitError("invalid score");
  }
  const whole = Math.floor(scoreQ / 100);
  const hundredths = scoreQ % 100;
  const fraction = hundredths < 10 ? `0${hundredths}` : String(hundredths);
  return `${whole}.${fraction}`;
}
