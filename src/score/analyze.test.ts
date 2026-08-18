import { describe, expect, it } from "vitest";
import { scoreRaster, type Raster } from "./analyze.ts";

function paintPint(opts: {
  width?: number;
  height?: number;
  foamAt: number;
  goldAt?: number;
  gold?: boolean;
}): Raster {
  const width = opts.width ?? 120;
  const height = opts.height ?? 200;
  const data = new Uint8ClampedArray(width * height * 4);
  const foamRow = Math.round(opts.foamAt * height);
  const goldRow = Math.round((opts.goldAt ?? opts.foamAt) * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inGlass = x > width * 0.2 && x < width * 0.8;
      if (!inGlass) {
        data[i] = 40;
        data[i + 1] = 42;
        data[i + 2] = 48;
        data[i + 3] = 255;
        continue;
      }
      if (y < foamRow) {
        data[i] = 243;
        data[i + 1] = 230;
        data[i + 2] = 200;
      } else {
        data[i] = 18;
        data[i + 1] = 12;
        data[i + 2] = 8;
      }
      data[i + 3] = 255;
    }
  }

  if (opts.gold !== false) {
    const gy0 = Math.max(0, goldRow - 8);
    const gy1 = Math.min(height, goldRow + 8);
    const gx0 = Math.floor(width * 0.32);
    const gx1 = Math.floor(width * 0.48);
    for (let y = gy0; y < gy1; y++) {
      for (let x = gx0; x < gx1; x++) {
        const i = (y * width + x) * 4;
        data[i] = 210;
        data[i + 1] = 168;
        data[i + 2] = 70;
        data[i + 3] = 255;
      }
    }
  }

  return { data, width, height };
}

describe("scoreRaster", () => {
  it("scores a perfect cream-through-G split near 100", () => {
    const result = scoreRaster(paintPint({ foamAt: 0.4, goldAt: 0.4 }));
    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(result.gSource).toBe("gold-logo");
  });

  it("scores a missed split much lower, deterministically", () => {
    const close = scoreRaster(paintPint({ foamAt: 0.4, goldAt: 0.4 }));
    const miss = scoreRaster(paintPint({ foamAt: 0.22, goldAt: 0.55 }));
    expect(miss.score).toBeLessThan(close.score - 20);
    expect(scoreRaster(paintPint({ foamAt: 0.22, goldAt: 0.55 })).score).toBe(
      miss.score,
    );
  });

  it("still returns a real score when no gold logo is found", () => {
    const result = scoreRaster(paintPint({ foamAt: 0.4, gold: false }));
    expect(result.gSource).toBe("glass-estimate");
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });
});
