/**
 * Client-visible payment seam.
 * The live pot is always mocked in v1 (see server/pot.ts).
 * When Cashu lands, this module is the UI-side switch for wallet status copy.
 */
export const PAYMENTS = {
  kind: "mock" as const,
  label: "Mock pot",
  blurb: "No Cashu, Lightning, or real money in v1. Closest G still “wins” the round.",
};
