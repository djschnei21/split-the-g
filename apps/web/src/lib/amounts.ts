import {
  CURRENCY_SCALE,
  INTEGER_SCALE,
  UnitError,
  canonicalUnit,
  isValidRoomCode,
  normalizeRoomCode,
  parseMinor,
  parseNickname,
  parseThresholdQ,
  type PotUnitType,
  type UnitScale,
} from "@split-the-g/shared";

export function scaleFor(type: PotUnitType): UnitScale {
  return type === "currency" ? CURRENCY_SCALE : INTEGER_SCALE;
}

export function readMinor(text: string, scale: UnitScale): number | null {
  try {
    return parseMinor(text, scale);
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}

export function readThreshold(text: string): number | null {
  try {
    return parseThresholdQ(text);
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}

export function readNickname(input: string): string | null {
  try {
    return parseNickname(input).nickname;
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}

export function readRoomCode(input: string): string | null {
  const code = normalizeRoomCode(input);
  return isValidRoomCode(code) ? code : null;
}

export function readCustomLabel(label: string): string | null {
  try {
    return canonicalUnit("custom", label).potUnitLabel;
  } catch (error) {
    if (error instanceof UnitError) return null;
    throw error;
  }
}
