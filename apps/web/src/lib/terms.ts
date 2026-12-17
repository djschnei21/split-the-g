import {
  CURRENCY_SCALE,
  DRINKS_LABEL,
  INTEGER_SCALE,
  POINTS_LABEL,
  formatMinor,
  type PayoutMode,
  type PotUnitType,
  type ScoringVariant,
  type UnitScale,
} from "@split-the-g/shared";

const VARIANT_LABEL: Record<ScoringVariant, string> = {
  g_crossbar: "Through the G",
  bottom_of_harp: "Bottom of the harp",
  top_of_guinness: "Top of GUINNESS",
};

const MODE_LABEL: Record<PayoutMode, string> = {
  winner_takes_pot: "Winner takes the pot",
  loser_buys_round: "Loser buys the round",
  side_bets: "Side bets",
};

export function variantLabel(variant: ScoringVariant): string {
  return VARIANT_LABEL[variant] ?? variant;
}

export function modeLabel(mode: PayoutMode): string {
  return MODE_LABEL[mode] ?? mode;
}

export function unitLabelFor(type: PotUnitType, custom: string, currency: "$" | "£" | "€"): string {
  if (type === "points") return POINTS_LABEL;
  if (type === "drinks") return DRINKS_LABEL;
  if (type === "currency") return currency;
  return custom.trim();
}

export function unitScaleFor(type: PotUnitType): UnitScale {
  return type === "currency" ? CURRENCY_SCALE : INTEGER_SCALE;
}

export function describeStake(type: PotUnitType, label: string, minor: number, mode: PayoutMode): string {
  if (mode === "side_bets") return "Side bets only, with no common ante.";
  const amount = formatMinor(minor, unitScaleFor(type), label);
  if (mode === "loser_buys_round") return `Loser buys the round at ${amount} a person.`;
  return `Winner takes the pot. Common ante ${amount}.`;
}
