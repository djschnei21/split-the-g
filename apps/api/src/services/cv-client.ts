import {
  afterResponseSchema,
  beforeResponseSchema,
  cvHealthSchema,
  JPEG_MEDIA_TYPE,
  RETAKE_CODES,
  SCORING_VARIANT_HEADER,
  type AfterOk,
  type ApiErrorCode,
  type CvBackend,
  type GlassReference,
  type ScoringVariant,
} from "@split-the-g/shared";
import { CV_TIMEOUT_MS, MAX_CV_RESPONSE_BYTES } from "../limits.js";

export type GlassPlacement = { glassTop: number; glassBottom: number; suggestedY: number; snapped: boolean };

export type CvOutcome =
  | { ok: true; kind: "before"; isGuinness00: boolean; placement: GlassPlacement | null; reference: GlassReference }
  | { ok: true; kind: "after"; geometry: AfterOk["geometry"] }
  | { ok: false; code: ApiErrorCode };

function placementOf(value: {
  glassTop?: number;
  glassBottom?: number;
  suggestedY?: number;
  snapped?: boolean;
}): GlassPlacement | null {
  const { glassTop, glassBottom, suggestedY } = value;
  if (glassTop === undefined || glassBottom === undefined || suggestedY === undefined) return null;
  if (!(glassBottom > glassTop)) return null;
  const fraction = (suggestedY - glassTop) / (glassBottom - glassTop);
  if (!(fraction >= 0 && fraction <= 1)) return null;
  return { glassTop, glassBottom, suggestedY, snapped: value.snapped === true };
}

const RETAKES = new Set<string>(RETAKE_CODES);

function failureCode(status: number, json: unknown): ApiErrorCode {
  const parsed = beforeResponseSchema.safeParse(json);
  if (!parsed.success || parsed.data.ok) return "CV_UNAVAILABLE";
  const reason = parsed.data.reasonCode;
  if (reason === "INVALID_VARIANT") return "CV_UNAVAILABLE";
  if (reason === "INVALID_IMAGE") return "INVALID_IMAGE";
  if (status === 422 && RETAKES.has(reason)) return reason;
  return "CV_UNAVAILABLE";
}

export async function postCv(opts: {
  fetchImpl: typeof fetch;
  baseUrl: string;
  path: "/v1/verify-before" | "/v1/score-after";
  variant: ScoringVariant;
  body: Uint8Array;
}): Promise<CvOutcome> {
  const copy = Buffer.from(opts.body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CV_TIMEOUT_MS);
  let responseBytes: Buffer | undefined;
  try {
    const response = await opts.fetchImpl(`${opts.baseUrl}${opts.path}`, {
      method: "POST",
      headers: {
        "content-type": JPEG_MEDIA_TYPE,
        [SCORING_VARIANT_HEADER]: opts.variant,
      },
      body: copy,
      signal: controller.signal,
      redirect: "error",
    });
    responseBytes = Buffer.from(await response.arrayBuffer());
    if (responseBytes.length > MAX_CV_RESPONSE_BYTES) return { ok: false, code: "CV_UNAVAILABLE" };
    let json: unknown;
    try {
      json = JSON.parse(responseBytes.toString("utf8")) as unknown;
    } catch {
      return { ok: false, code: "CV_UNAVAILABLE" };
    }
    if (!response.ok) return { ok: false, code: failureCode(response.status, json) };
    if (opts.path === "/v1/verify-before") {
      const parsed = beforeResponseSchema.safeParse(json);
      if (!parsed.success || !parsed.data.ok || !("verified" in parsed.data)) {
        return { ok: false, code: "CV_UNAVAILABLE" };
      }
      const placement = placementOf(parsed.data);
      if (parsed.data.glassTop !== undefined && (!placement || parsed.data.seamT === undefined)) {
        return { ok: false, code: "CV_UNAVAILABLE" };
      }
      const targetT = placement
        ? (placement.suggestedY - placement.glassTop) / (placement.glassBottom - placement.glassTop)
        : null;
      return {
        ok: true,
        kind: "before",
        isGuinness00: parsed.data.isGuinness00,
        placement,
        reference: {
          targetT,
          barT: placement?.snapped ? targetT : null,
          seamT: parsed.data.seamT ?? null,
          letterT: parsed.data.letterT ?? null,
        },
      };
    }
    const parsed = afterResponseSchema.safeParse(json);
    if (!parsed.success || !parsed.data.ok || !("geometry" in parsed.data)) {
      return { ok: false, code: "CV_UNAVAILABLE" };
    }
    return { ok: true, kind: "after", geometry: parsed.data.geometry };
  } catch {
    return { ok: false, code: "CV_UNAVAILABLE" };
  } finally {
    clearTimeout(timer);
    copy.fill(0);
    responseBytes?.fill(0);
  }
}

export async function checkCv(
  fetchImpl: typeof fetch,
  baseUrl: string,
  expected: CvBackend,
): Promise<CvBackend | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_000);
  let responseBytes: Buffer | undefined;
  try {
    const response = await fetchImpl(`${baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
      redirect: "error",
    });
    responseBytes = Buffer.from(await response.arrayBuffer());
    if (!response.ok || responseBytes.length > MAX_CV_RESPONSE_BYTES) return undefined;
    const parsed = cvHealthSchema.safeParse(JSON.parse(responseBytes.toString("utf8")));
    if (!parsed.success || !parsed.data.ok) return undefined;
    if (expected === "onnx" && parsed.data.backend !== "onnx") return undefined;
    return parsed.data.backend;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    responseBytes?.fill(0);
  }
}
