import {
  MAX_DRINK_WINDOW_SEC,
  MAX_STAKE_MINOR,
  MIN_DRINK_WINDOW_SEC,
  MIN_STAKE_MINOR,
  type CreateRoomBody,
  type ScoringVariant,
  type UnitScale,
} from "@split-the-g/shared";
import { readMinor } from "../lib/amounts";

export type RoundOptions = {
  amount: string;
  variant: ScoringVariant;
  seconds: string;
  reveal: boolean;
};

type Settings = Pick<CreateRoomBody, "defaultAnteMinor" | "drinkWindowSec" | "scoringVariant" | "simultaneousReveal">;

export function readRoundOptions(options: RoundOptions, scale: UnitScale, sideBets: boolean): Settings | { error: string } {
  const amount = sideBets ? 0 : readMinor(options.amount, scale);
  if (amount === null || (!sideBets && (amount < MIN_STAKE_MINOR || amount > MAX_STAKE_MINOR))) {
    return { error: scale === 100 ? "Enter an amount from 0.01 to 10,000." : "Enter a whole amount from 1 to 1,000,000." };
  }
  const seconds = Number(options.seconds);
  if (!Number.isInteger(seconds) || seconds < MIN_DRINK_WINDOW_SEC || seconds > MAX_DRINK_WINDOW_SEC) {
    return { error: "Enter a whole number of seconds from 60 to 600." };
  }
  return {
    defaultAnteMinor: amount,
    drinkWindowSec: seconds,
    scoringVariant: options.variant,
    simultaneousReveal: options.reveal,
  };
}

type Props = {
  value: RoundOptions;
  onChange: (options: RoundOptions) => void;
  unit: string;
  sideBets: boolean;
};

export function RoundFields({ value, onChange, unit, sideBets }: Props) {
  return (
    <>
      {!sideBets ? (
        <label>
          Amount ({unit || "unit"})
          <input inputMode="decimal" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })} />
        </label>
      ) : (
        <p className="muted">No common ante. Players choose their own stakes.</p>
      )}
      <label>
        Target
        <select value={value.variant} onChange={(e) => onChange({ ...value, variant: e.target.value as ScoringVariant })}>
          <option value="g_crossbar">Through the G</option>
          <option value="bottom_of_harp">Bottom of the harp</option>
          <option value="top_of_guinness">Top of GUINNESS</option>
        </select>
      </label>
      <label>
        Drink window (seconds)
        <input inputMode="numeric" value={value.seconds} onChange={(e) => onChange({ ...value, seconds: e.target.value })} />
      </label>
      <label className="switch">
        Reveal scores together
        <input type="checkbox" checked={value.reveal} onChange={(e) => onChange({ ...value, reveal: e.target.checked })} />
      </label>
    </>
  );
}
