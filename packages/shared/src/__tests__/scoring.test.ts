import { describe, expect, it } from "vitest";
import { ScoringError, computeSplitScore, formatMissCallout, getTargetLineYNorm, nudgeLimits, rawScoreForDistance, scoreInputsFromGeometry, scoreInputsFromGlassTarget, scoreInputsFromPair, scoreQFromDistance } from "../scoring.js";
import type { CvGeometry, ScoreInputs } from "../schemas.js";

const TABLE: ReadonlyArray<readonly [number, number]> = [
  [0, 10000],
  [0.04, 9803],
  [0.05, 9745],
  [0.15, 9097],
  [0.25, 8375],
  [0.5, 6395],
  [1, 4093],
  [1.75, 1599],
  [3, 0],
];

function inputsForLine(yLine: number, targetY = 0, gHeight = 1): ScoreInputs {
  return {
    targetY,
    gHeight,
    detectedY: yLine,
    nudgeMinY: yLine,
    nudgeMaxY: yLine,
    approvedY: null,
    proposedY: null,
  };
}

describe("split score", () => {
  it("matches the distance table on both sides of the target", () => {
    for (const [distance, scoreQ] of TABLE) {
      expect(scoreQFromDistance(distance)).toBe(scoreQ);
      const below = computeSplitScore(inputsForLine(distance));
      const above = computeSplitScore(inputsForLine(-distance));
      expect(below.scoreQ).toBe(scoreQ);
      expect(above.scoreQ).toBe(scoreQ);
      expect(below.signedDelta).toBeCloseTo(distance, 10);
      expect(above.signedDelta).toBeCloseTo(-distance, 10);
    }
  });

  it("is monotonic, continuous around half a G, and flat at zero", () => {
    let previous = scoreQFromDistance(0);
    for (let step = 1; step <= 350; step += 1) {
      const next = scoreQFromDistance(step / 100);
      expect(next).toBeLessThanOrEqual(previous);
      previous = next;
    }
    const atHalf = rawScoreForDistance(0.5);
    const justAbove = rawScoreForDistance(0.5 + 1e-8);
    expect(scoreQFromDistance(0.5)).toBe(6395);
    expect(justAbove).toBeLessThanOrEqual(atHalf);
    expect(atHalf - justAbove).toBeLessThan(1e-4);
    expect(scoreQFromDistance(3)).toBe(0);
    expect(scoreQFromDistance(3.5)).toBe(0);
    expect(scoreQFromDistance(10)).toBe(0);
    expect(scoreQFromDistance(2.9)).toBeGreaterThan(0);
  });

  it("uses the top edge of the printed stroke, not its center or the G midpoint", () => {
    const geometry: CvGeometry = {
      glassBox: { x1: 0.2, y1: 0.1, x2: 0.8, y2: 0.9, confidence: 0.9 },
      gBox: { x1: 0.4, y1: 0.42, x2: 0.6, y2: 0.52, confidence: 0.9 },
      barBox: { x1: 0.42, y1: 0.475, x2: 0.58, y2: 0.485, confidence: 0.9 },
      harpBox: null,
      wordmarkBox: null,
      detectedY: 0.485,
    };
    const targetY = getTargetLineYNorm(geometry, "g_crossbar");
    expect(targetY).toBeCloseTo(0.475, 10);
    expect(targetY).not.toBeCloseTo(0.47, 3);
    const inputs = scoreInputsFromGeometry(geometry, "g_crossbar");
    expect(inputs.approvedY).toBeNull();
    expect(inputs.proposedY).toBeNull();
    expect(inputs.nudgeMinY).toBeCloseTo(0.46, 10);
    expect(inputs.nudgeMaxY).toBeCloseTo(0.51, 10);
    expect(computeSplitScore(inputs)).toMatchObject({ scoreQ: scoreQFromDistance(0.1) });
    expect(computeSplitScore(inputs, inputs.nudgeMinY).scoreQ).toBeGreaterThan(0);
    expect(computeSplitScore(inputs, inputs.nudgeMaxY).scoreQ).toBeGreaterThan(0);
    expect(() => computeSplitScore(inputs, inputs.nudgeMinY - 0.01)).toThrow(ScoringError);
    expect(() => computeSplitScore(inputs, inputs.nudgeMaxY + 0.01)).toThrow(ScoringError);
  });

  it("keeps a saved mark on the glass when the next photo shifts", () => {
    const settled = scoreInputsFromGlassTarget(0.2, 0.8, 0.5, 0.5);
    const moved = scoreInputsFromGlassTarget(0.3, 0.9, 0.6, 0.5);
    expect(computeSplitScore(settled).signedDelta).toBeCloseTo(0, 8);
    expect(computeSplitScore(moved).signedDelta).toBeCloseTo(0, 8);
    expect(moved.targetY).not.toBeCloseTo(settled.targetY, 2);
    const lower = scoreInputsFromGlassTarget(0.3, 0.9, 0.75, 0.5);
    expect(computeSplitScore(lower).signedDelta).toBeCloseTo(3, 8);
    expect(computeSplitScore(lower).scoreQ).toBe(0);
  });

  it("preserves fine adjustments across glass sizes, print movement and hidden print", () => {
    const before = { targetT: 0.48, barT: 0.46, seamT: 0.25, letterT: 0.07 };
    for (const y1 of [0.02, 0.1, 0.18]) {
      for (const span of [0.45, 0.63, 0.79]) {
        const glassBox = { x1: 0.2, x2: 0.8, y1, y2: y1 + span, confidence: 0.9 };
        for (const shift of [null, -0.01, 0, 0.015]) {
          const y = (t: number) => y1 + (t + (shift ?? 0)) * span;
          const read = (detectedY: number) => scoreInputsFromPair(before, {
            glassBox, detectedY, barY: shift === null ? null : y(before.barT),
          }, "g_crossbar");
          for (const t of [0.249, 0.25, 0.252]) {
            expect(() => read(y(t))).toThrow(expect.objectContaining({ reasonCode: "LINE_UNCHANGED" }));
          }
          expect(read(y(0.255)).detectedY).toBeCloseTo(y(0.255), 10);
          for (let i = -30; i <= 30; i++) {
            const exact = read(y(before.targetT + before.letterT * i / 10));
            expect(computeSplitScore(exact).scoreQ).toBe(scoreQFromDistance(Math.abs(i) / 10));
          }
        }
      }
    }
  });

  it("clamps nudge limits to the glass and ignores a pending proposal", () => {
    expect(nudgeLimits(0.2, 0.9, 0.22, 0.2)).toEqual({ nudgeMinY: 0.2, nudgeMaxY: 0.27 });
    const inputs: ScoreInputs = {
      targetY: 0.5,
      gHeight: 0.1,
      detectedY: 0.5,
      nudgeMinY: 0.3,
      nudgeMaxY: 0.7,
      approvedY: 0.52,
      proposedY: 0.4,
    };
    expect(computeSplitScore(inputs).signedDelta).toBeCloseTo(0.2, 10);
    expect(computeSplitScore({ ...inputs, approvedY: null }).signedDelta).toBeCloseTo(0, 10);
    expect(computeSplitScore(inputs, 0.55).signedDelta).toBeCloseTo(0.5, 10);
  });

  it("rejects absent landmarks and impossible height", () => {
    const base: CvGeometry = {
      glassBox: { x1: 0.2, y1: 0.1, x2: 0.8, y2: 0.9, confidence: 0.9 },
      gBox: { x1: 0.4, y1: 0.42, x2: 0.6, y2: 0.52, confidence: 0.9 },
      barBox: null,
      harpBox: { x1: 0.45, y1: 0.2, x2: 0.55, y2: 0.4, confidence: 0.8 },
      wordmarkBox: { x1: 0.36, y1: 0.4, x2: 0.66, y2: 0.56, confidence: 0.8 },
      detectedY: 0.5,
    };
    expect(() => getTargetLineYNorm(base, "g_crossbar")).toThrow(expect.objectContaining({ reasonCode: "LINE_UNCERTAIN" }));
    expect(() => getTargetLineYNorm({ ...base, harpBox: null }, "bottom_of_harp")).toThrow(
      expect.objectContaining({ reasonCode: "HARP_NOT_FOUND" }),
    );
    expect(() => getTargetLineYNorm({ ...base, wordmarkBox: null }, "top_of_guinness")).toThrow(
      expect.objectContaining({ reasonCode: "LOGO_NOT_FOUND" }),
    );
    expect(getTargetLineYNorm(base, "bottom_of_harp")).toBe(0.4);
    expect(getTargetLineYNorm(base, "top_of_guinness")).toBe(0.4);
    expect(() => getTargetLineYNorm({ ...base, gBox: { ...base.gBox, y2: base.gBox.y1 } }, "g_crossbar")).toThrow(
      expect.objectContaining({ reasonCode: "LOW_CONFIDENCE" }),
    );
  });
});

describe("callouts", () => {
  it("uses six-decimal boundaries and a direction from the signed delta", () => {
    expect(formatMissCallout(0)).toBe("Dead-on split!");
    expect(formatMissCallout(-0.04)).toBe("Dead-on split!");
    expect(formatMissCallout(0.0400004)).toBe("Dead-on split!");
    expect(formatMissCallout(0.0400005)).toBe("A hair low — 0.04 G below");
    expect(formatMissCallout(-0.15)).toBe("A hair high — 0.15 G above");
    expect(formatMissCallout(0.5)).toBe("Just below — 0.50 G below");
    expect(formatMissCallout(-1)).toBe("Missed high — 1.00 G above");
    expect(() => formatMissCallout(Number.NaN)).toThrow(ScoringError);
  });
});
