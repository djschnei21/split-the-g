import type { ScoreMeta } from "../../shared/types.ts";

export type Raster = {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
};

export type ScoreResult = ScoreMeta & {
  score: number;
  goldBox: { x: number; y: number; w: number; h: number } | null;
};

const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

function luma(r: number, g: number, b: number) {
  return LUMA_R * r + LUMA_G * g + LUMA_B * b;
}

function hueDeg(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 1) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h;
}

function isGold(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 95) return false;
  const s = max === 0 ? 0 : (max - min) / max;
  const v = max / 255;
  const h = hueDeg(r, g, b);
  return h >= 18 && h <= 62 && s >= 0.22 && v >= 0.38 && r > b + 15 && g > b;
}

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function smooth(values: Float64Array, radius: number) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let n = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= values.length) continue;
      sum += values[j];
      n++;
    }
    out[i] = sum / n;
  }
  return out;
}

function columnWindow(width: number) {
  const x0 = Math.floor(width * 0.22);
  const x1 = Math.ceil(width * 0.78);
  return { x0, x1 };
}

function rowLuma(raster: Raster, x0: number, x1: number) {
  const { data, width, height } = raster;
  const rows = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    let n = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      sum += luma(data[i], data[i + 1], data[i + 2]);
      n++;
    }
    rows[y] = n ? sum / n : 0;
  }
  return smooth(rows, Math.max(1, Math.round(height * 0.008)));
}

/**
 * Cream-to-stout boundary: strongest downward luminance drop.
 * Median across a few vertical strips so a tilted pint still scores.
 */
function findFoamY(raster: Raster, x0: number, x1: number) {
  const strips = 5;
  const ys: number[] = [];
  const drops: number[] = [];
  const width = x1 - x0;
  for (let s = 0; s < strips; s++) {
    const a = x0 + Math.floor((width * s) / strips);
    const b = x0 + Math.floor((width * (s + 1)) / strips);
    const rows = rowLuma(raster, a, Math.max(a + 1, b));
    const { y, drop } = strongestDrop(rows);
    ys.push(y);
    drops.push(drop);
  }
  ys.sort((p, q) => p - q);
  const foamY = ys[Math.floor(ys.length / 2)];
  const drop = drops.reduce((p, q) => p + q, 0) / drops.length;
  return { foamY, drop };
}

function strongestDrop(rows: Float64Array) {
  const h = rows.length;
  const y0 = Math.floor(h * 0.06);
  const y1 = Math.floor(h * 0.94);
  const span = Math.max(3, Math.floor(h * 0.035));
  let bestY = Math.floor(h * 0.38);
  let bestDrop = -Infinity;
  for (let y = y0; y < y1; y++) {
    let above = 0;
    let below = 0;
    let na = 0;
    let nb = 0;
    for (let k = 1; k <= span; k++) {
      if (y - k >= 0) {
        above += rows[y - k];
        na++;
      }
      if (y + k < h) {
        below += rows[y + k];
        nb++;
      }
    }
    const drop = above / na - below / nb;
    if (drop > bestDrop) {
      bestDrop = drop;
      bestY = y;
    }
  }
  return { y: bestY, drop: bestDrop };
}

function findGoldBox(raster: Raster, foamY: number) {
  const { data, width, height } = raster;
  const yStart = clamp(Math.floor(foamY - height * 0.28), 0, height - 1);
  const yEnd = clamp(Math.floor(foamY + height * 0.28), 1, height);
  const x0 = Math.floor(width * 0.12);
  const x1 = Math.ceil(width * 0.88);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let sumX = 0;
  let sumY = 0;
  let n = 0;
  for (let y = yStart; y < yEnd; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (!isGold(data[i], data[i + 1], data[i + 2])) continue;
      n++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const area = (x1 - x0) * (yEnd - yStart);
  if (n < Math.max(40, area * 0.004) || maxX <= minX) return null;
  // The G sits on the left of the GUINNESS wordmark; if the cluster is wide,
  // bias toward the left third. Otherwise use the centroid (harp badge).
  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const cx = boxW > height * 0.18 ? minX + boxW * 0.18 : sumX / n;
  const cy = sumY / n;
  return {
    x: minX,
    y: minY,
    w: boxW,
    h: boxH,
    cx,
    cy,
    count: n,
  };
}

function flavor(score: number, notes: string[]) {
  if (score >= 96) notes.unshift("Split the G.");
  else if (score >= 88) notes.unshift("A proper tilt at it.");
  else if (score >= 70) notes.unshift("Close — another sip wouldn't hurt.");
  else if (score >= 40) notes.unshift("That's a meal more than a split.");
  else notes.unshift("The G remains unsplit.");
}

/**
 * Score how close the cream/stout line is to the harp G.
 * Pure image heuristics (no network, no model): luminance drop for the
 * foam line, gold pixels for the branded G/harp. Deterministic for a given raster.
 */
export function scoreRaster(raster: Raster): ScoreResult {
  const { width, height } = raster;
  const notes: string[] = [];
  const { x0, x1 } = columnWindow(width);
  const { foamY, drop } = findFoamY(raster, x0, x1);
  const gold = findGoldBox(raster, foamY);

  let gY: number;
  let gSource: ScoreResult["gSource"];
  if (gold) {
    gY = gold.cy;
    gSource = "gold-logo";
    notes.push("Found a gold harp / wordmark.");
  } else {
    // On a typical branded pint filling the frame, the G sits ~40% down the glass body.
    gY = height * 0.4;
    gSource = "glass-estimate";
    notes.push("No gold logo found — scored against a typical G height.");
  }

  const offset = Math.abs(foamY - gY) / height;
  // ~0px offset → 100; ~10% of frame → 0. Pub photos are rarely pixel-perfect.
  const raw = 100 * (1 - offset / 0.1);
  const dropBoost = clamp((drop - 12) / 80, 0, 1);
  const confidence = clamp(
    0.35 + dropBoost * 0.4 + (gold ? 0.25 : 0),
    0.2,
    0.98,
  );
  if (drop < 18) notes.push("Cream line is faint — lighting may be working against you.");
  const score = Math.round(clamp(raw, 0, 100) * 10) / 10;
  flavor(score, notes);

  return {
    score,
    foamY: foamY / height,
    gY: gY / height,
    gSource,
    confidence: Math.round(confidence * 100) / 100,
    notes,
    goldBox: gold
      ? {
          x: gold.x / width,
          y: gold.y / height,
          w: gold.w / width,
          h: gold.h / height,
        }
      : null,
  };
}

export function drawScoreOverlay(
  ctx: CanvasRenderingContext2D,
  result: ScoreResult,
  w: number,
  h: number,
) {
  ctx.save();
  ctx.lineWidth = Math.max(2, Math.round(h / 180));
  if (result.goldBox) {
    ctx.strokeStyle = "rgba(212,176,106,0.85)";
    ctx.strokeRect(
      result.goldBox.x * w,
      result.goldBox.y * h,
      result.goldBox.w * w,
      result.goldBox.h * h,
    );
  }
  const gY = result.gY * h;
  ctx.strokeStyle = "#d4b06a";
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(0, gY);
  ctx.lineTo(w, gY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#f3e6c8";
  ctx.beginPath();
  ctx.moveTo(0, result.foamY * h);
  ctx.lineTo(w, result.foamY * h);
  ctx.stroke();
  ctx.fillStyle = "#f3e6c8";
  ctx.font = `${Math.max(12, Math.round(h / 28))}px Georgia, serif`;
  ctx.fillText("cream", 8, result.foamY * h - 8);
  ctx.fillStyle = "#d4b06a";
  ctx.fillText("G", 8, gY - 8);
  ctx.restore();
}

export async function rasterFromBlob(blob: Blob, maxWidth = 480): Promise<Raster> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxWidth / bitmap.width);
  const width = Math.max(32, Math.round(bitmap.width * scale));
  const height = Math.max(32, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No canvas context");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const image = ctx.getImageData(0, 0, width, height);
  return { data: image.data, width, height };
}

export async function scoreBlob(blob: Blob): Promise<{
  result: ScoreResult;
  previewUrl: string;
}> {
  const raster = await rasterFromBlob(blob);
  const result = scoreRaster(raster);
  const canvas = document.createElement("canvas");
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas context");
  const img = ctx.createImageData(raster.width, raster.height);
  img.data.set(raster.data);
  ctx.putImageData(img, 0, 0);
  drawScoreOverlay(ctx, result, raster.width, raster.height);
  const previewUrl = canvas.toDataURL("image/jpeg", 0.72);
  return { result, previewUrl };
}
