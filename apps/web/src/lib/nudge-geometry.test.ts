import { describe, expect, it } from "vitest";
import { canvasBackingSize, pointerToLineY, reduceDrag, stepLineY } from "./nudge-geometry";

describe("nudge mapping", () => {
  it("inverts letterboxed pointer position and ignores device pixel ratio", () => {
    const y = pointerToLineY(150, 0, 200, 400, 100, 100);
    expect(y).toBeCloseTo(0.25);
    for (const dpr of [1, 2, 3]) {
      expect(pointerToLineY(150, 0, 200, 400, 100, 100)).toBeCloseTo(y);
      expect(canvasBackingSize(200, 400, dpr)).toEqual({ width: 200 * dpr, height: 400 * dpr });
    }
  });

  it("steps by 0.01 G and cancels a drag without committing", () => {
    expect(stepLineY(0.5, -1, 0.1, 0.4, 0.6)).toBeCloseTo(0.499);
    expect(stepLineY(0.4, -1, 0.1, 0.4, 0.6)).toBe(0.4);
    const dragging = reduceDrag({ kind: "idle" }, { type: "down", pointerId: 4, y: 0.5 });
    const cancelled = reduceDrag(dragging.state, { type: "cancel", pointerId: 4, y: 0.7 });
    expect(cancelled.commit).toBeNull();
    expect(cancelled.state.kind).toBe("idle");
    const committed = reduceDrag(dragging.state, { type: "up", pointerId: 4, y: 0.62 });
    expect(committed.commit).toBeCloseTo(0.62);
  });
});
