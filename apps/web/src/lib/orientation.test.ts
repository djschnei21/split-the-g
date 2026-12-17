import { describe, expect, it } from "vitest";
import { classifyTilt, orientationMode, requestOrientationPermission } from "./orientation";

describe("tilt", () => {
  it("hides landscape, missing, and stale readings and colors the upright range", () => {
    expect(classifyTilt(90, false, true)).toEqual({ visible: false, reason: "landscape" });
    expect(classifyTilt(null, true, true)).toEqual({ visible: false, reason: "missing" });
    expect(classifyTilt(90, true, false)).toEqual({ visible: false, reason: "stale" });
    expect(classifyTilt(72, true, true)).toMatchObject({ visible: true, level: "green" });
    expect(classifyTilt(108, true, true)).toMatchObject({ visible: true, level: "green" });
    expect(classifyTilt(71.9, true, true)).toMatchObject({ visible: true, level: "amber" });
  });

  it("does not invent a permission prompt when the platform has none", async () => {
    expect(orientationMode({})).toBe("unsupported");
    await expect(requestOrientationPermission({})).resolves.toBe("unsupported");
    await expect(requestOrientationPermission({ DeviceOrientationEvent: {} })).resolves.toBe("granted");
  });
});
