import { JPEG_MEDIA_TYPE, MAX_IMAGE_BYTES, MAX_IMAGE_EDGE_PX } from "@split-the-g/shared";
import { MAX_IMAGE_PIXELS } from "./timings";

const JPEG_PREFIX = `data:${JPEG_MEDIA_TYPE};base64,`;

export class CameraError extends Error {
  readonly code = "CAMERA_UNAVAILABLE";

  constructor(message: string) {
    super(message);
    this.name = "CameraError";
  }
}

export type CameraPhase =
  | { phase: "opening" }
  | { phase: "live"; torchAvailable: boolean }
  | { phase: "resume"; torchAvailable: boolean }
  | { phase: "stalled"; message: string; torchAvailable: boolean }
  | { phase: "error"; message: string }
  | { phase: "closed" };

export type CaptureFrame = {
  bytes: Uint8Array;
  width: number;
  height: number;
  canvas: HTMLCanvasElement | null;
};

type Media = { getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream> };

export type BeginCameraOptions = {
  video: HTMLVideoElement;
  media?: Media;
  secure?: boolean;
  onPhase?: (phase: CameraPhase) => void;
  schedule?: (fn: () => void, ms: number) => number;
  clearSchedule?: (id: number) => void;
};

const IDEAL: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: "environment" },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
};

export type CameraSession = {
  cancel: () => void;
  stop: () => void;
  resume: () => void;
  capture: (options: { retain: boolean }) => Promise<CaptureFrame>;
  setTorch: (on: boolean) => Promise<boolean>;
};

export function beginCamera(options: BeginCameraOptions): CameraSession {
  const media = options.media ?? navigator.mediaDevices;
  const schedule = options.schedule ?? ((fn, ms) => window.setTimeout(fn, ms));
  const clearSchedule = options.clearSchedule ?? ((id) => window.clearTimeout(id));
  const video = options.video;
  let alive = true;
  let stream: MediaStream | null = null;
  let torchAvailable = false;
  let torchDisabled = false;
  let frameCallbackId = 0;
  let pollId = 0;
  let hintId = 0;
  let sawFrame = false;
  let current: CameraPhase = { phase: "opening" };

  const emit = (phase: CameraPhase) => {
    current = phase;
    options.onPhase?.(phase);
  };

  const cleanupTimers = () => {
    if (pollId) clearSchedule(pollId);
    if (hintId) clearSchedule(hintId);
    pollId = 0;
    hintId = 0;
    if (frameCallbackId && typeof video.cancelVideoFrameCallback === "function") {
      video.cancelVideoFrameCallback(frameCallbackId);
    }
    frameCallbackId = 0;
  };

  const stopStream = () => {
    cleanupTimers();
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (video.srcObject) video.srcObject = null;
  };

  const invalidate = () => {
    if (!alive) return;
    alive = false;
    stopStream();
    emit({ phase: "closed" });
  };

  const liveTrack = (): MediaStreamTrack | null => {
    const tracks = stream?.getVideoTracks() ?? [];
    return tracks[0] ?? null;
  };

  const publishLive = (resumeNeeded: boolean) => {
    const track = liveTrack();
    torchAvailable = !torchDisabled && track !== null && readTorch(track);
    if (resumeNeeded) emit({ phase: "resume", torchAvailable });
    else emit({ phase: "live", torchAvailable });
  };

  const attach = async (opened: MediaStream) => {
    if (!alive) {
      opened.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = opened;
    video.srcObject = opened;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    sawFrame = false;
    let resumeNeeded = false;
    try {
      await video.play();
    } catch {
      resumeNeeded = true;
    }
    if (!alive) {
      stopStream();
      return;
    }
    watchFrames();
    hintId = schedule(() => {
      if (!alive) return;
      const track = liveTrack();
      const stalled = !sawFrame || track?.readyState === "ended" || track?.muted === true || looksBlack(video);
      if (!stalled) return;
      const message = looksBlack(video)
        ? "The picture looks black. Retry the camera, or move toward a light."
        : "The camera hasn't produced a frame. Retry, or close other camera apps.";
      emit({ phase: "stalled", message, torchAvailable });
    }, 2500);
    publishLive(resumeNeeded);
  };

  const watchFrames = () => {
    if (typeof video.requestVideoFrameCallback === "function") {
      frameCallbackId = video.requestVideoFrameCallback(() => {
        if (!alive) return;
        sawFrame = true;
      });
    }
    let lastTime = video.currentTime;
    const tick = () => {
      if (!alive) return;
      if (video.readyState >= 2 && video.currentTime > lastTime) {
        lastTime = video.currentTime;
        sawFrame = true;
      }
      const track = liveTrack();
      if (track && (track.readyState === "ended" || track.muted)) {
        emit({
          phase: "stalled",
          message: "The camera stopped. Retry, or close other camera apps.",
          torchAvailable,
        });
      }
      pollId = schedule(tick, 200);
    };
    pollId = schedule(tick, 200);
  };

  const open = async () => {
    if (options.secure === false) {
      emit({ phase: "error", message: "The camera needs a secure page. Open the invite with HTTPS." });
      return;
    }
    if (!media?.getUserMedia) {
      emit({
        phase: "error",
        message: "This browser has no live camera. Open the invite in Safari or Chrome, or watch this round.",
      });
      return;
    }
    emit({ phase: "opening" });
    try {
      const opened = await requestStream(media);
      await attach(opened);
    } catch (error) {
      if (!alive) return;
      stopStream();
      emit({ phase: "error", message: messageForMediaError(error) });
    }
  };

  void open();

  return {
    cancel: invalidate,
    stop: invalidate,
    resume() {
      void video.play().then(() => {
        if (!alive || !stream) return;
        publishLive(false);
      }).catch(() => {
        if (!alive) return;
        publishLive(true);
      });
    },
    async capture({ retain }) {
      const track = liveTrack();
      if (!stream || !track || track.readyState === "ended" || video.videoWidth === 0 || video.videoHeight === 0) {
        throw new CameraError("The camera isn't ready. Retry the live view, then snap again.");
      }
      try {
        return await captureFrameFromVideo(video, { retain });
      } finally {
        invalidate();
      }
    },
    async setTorch(on: boolean) {
      const track = liveTrack();
      if (!track || !torchAvailable) return false;
      try {
        await track.applyConstraints({
          advanced: [{ torch: on } as MediaTrackConstraintSet & { torch: boolean }],
        });
        return true;
      } catch {
        torchDisabled = true;
        torchAvailable = false;
        if (current.phase === "live" || current.phase === "resume" || current.phase === "stalled") {
          emit({ ...current, torchAvailable: false });
        }
        return false;
      }
    },
  };
}

async function requestStream(media: Media): Promise<MediaStream> {
  try {
    return await media.getUserMedia(IDEAL);
  } catch (error) {
    if (!isConstraintFailure(error)) throw error;
    return media.getUserMedia({ audio: false, video: true });
  }
}

function isConstraintFailure(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("name" in error)) return false;
  const name = String((error as { name: string }).name);
  return name === "OverconstrainedError" || name === "ConstraintError";
}

function messageForMediaError(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name: string }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera permission is blocked. Allow the camera for this site in the browser settings, then retry.";
  }
  if (name === "NotFoundError" || name === "NotReadableError" || name === "AbortError") {
    return "The camera is missing or busy. Close other camera apps, then retry or watch this round.";
  }
  return "The camera isn't available. Retry the live view, or watch this round.";
}

function readTorch(track: MediaStreamTrack): boolean {
  const caps = track.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
  return caps?.torch === true;
}

function looksBlack(video: HTMLVideoElement): boolean {
  if (video.videoWidth === 0 || video.videoHeight === 0) return false;
  const sample = document.createElement("canvas");
  sample.width = 8;
  sample.height = 8;
  try {
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, 8, 8);
    const data = ctx.getImageData(0, 0, 8, 8).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      sum += 0.299 * r + 0.587 * g + 0.114 * b;
    }
    return sum / (data.length / 4) < 8;
  } catch {
    return false;
  } finally {
    releaseCanvas(sample);
  }
}

export function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export async function captureFrameFromBitmap(source: ImageBitmap, options: { retain: boolean }): Promise<CaptureFrame> {
  return captureDrawnFrame(source.width, source.height, (context, width, height) => {
    context.drawImage(source, 0, 0, width, height);
  }, options);
}

export async function captureFrameFromVideo(video: HTMLVideoElement, options: { retain: boolean }): Promise<CaptureFrame> {
  return captureDrawnFrame(video.videoWidth, video.videoHeight, (context, width, height) => {
    context.drawImage(video, 0, 0, width, height);
  }, options);
}

async function captureDrawnFrame(
  sourceW: number,
  sourceH: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
  options: { retain: boolean },
): Promise<CaptureFrame> {
  if (sourceW <= 0 || sourceH <= 0) {
    throw new CameraError("The camera hasn't produced a frame yet.");
  }
  const scale = Math.min(1, MAX_IMAGE_EDGE_PX / Math.max(sourceW, sourceH));
  const width = Math.max(1, Math.round(sourceW * scale));
  const height = Math.max(1, Math.round(sourceH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    releaseCanvas(canvas);
    throw new CameraError("Couldn't read photo. Please snap again.");
  }
  draw(context, width, height);
  try {
    const bytes = encodeJpeg(canvas);
    let retained: HTMLCanvasElement | null = null;
    if (options.retain) {
      retained = document.createElement("canvas");
      retained.width = width;
      retained.height = height;
      const copy = retained.getContext("2d", { alpha: false });
      if (!copy) {
        releaseCanvas(retained);
        bytes.fill(0);
        throw new CameraError("Couldn't read photo. Please snap again.");
      }
      copy.drawImage(canvas, 0, 0);
    }
    return { bytes, width, height, canvas: retained };
  } finally {
    releaseCanvas(canvas);
  }
}

export function encodeJpeg(canvas: HTMLCanvasElement): Uint8Array {
  const first = readDataUrl(canvas, 0.82);
  if (first.byteLength > MAX_IMAGE_BYTES) {
    first.fill(0);
    const second = readDataUrl(canvas, 0.7);
    if (second.byteLength > MAX_IMAGE_BYTES) {
      second.fill(0);
      throw new CameraError("Couldn't read photo. Please snap again.");
    }
    assertJpeg(second);
    return second;
  }
  assertJpeg(first);
  return first;
}

function readDataUrl(canvas: HTMLCanvasElement, quality: number): Uint8Array {
  let url: string | null = canvas.toDataURL("image/jpeg", quality);
  try {
    if (!url.startsWith(JPEG_PREFIX)) throw new CameraError("Couldn't read photo. Please snap again.");
    const bytes = decodeBase64(url.slice(JPEG_PREFIX.length));
    if (bytes.byteLength === 0) throw new CameraError("Couldn't read photo. Please snap again.");
    return bytes;
  } finally {
    url = null;
  }
}

function assertJpeg(bytes: Uint8Array): void {
  const info = inspectJpeg(bytes);
  if (!info.ok) {
    bytes.fill(0);
    throw new CameraError("Couldn't read photo. Please snap again.");
  }
}

export function inspectJpeg(bytes: Uint8Array): { ok: true; width: number; height: number } | { ok: false; reason: string } {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { ok: false, reason: "format" };
  let index = 2;
  let frames = 0;
  let width = 0;
  let height = 0;
  let eoi = false;
  while (index < bytes.length - 1) {
    if (bytes[index] !== 0xff) return { ok: false, reason: "format" };
    while (index < bytes.length && bytes[index] === 0xff) index += 1;
    const marker = bytes[index];
    index += 1;
    if (marker === undefined) return { ok: false, reason: "format" };
    if (marker === 0xd9) {
      eoi = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (index + 1 >= bytes.length) return { ok: false, reason: "format" };
    const length = ((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0);
    if (length < 2 || index + length > bytes.length) return { ok: false, reason: "format" };
    const payload = bytes.subarray(index + 2, index + length);
    if (marker === 0xfe) return { ok: false, reason: "comment" };
    if (marker === 0xe1 && (startsWithAscii(payload, "Exif\0\0") || startsWithAscii(payload, "http://ns.adobe.com/xap/1.0/"))) {
      return { ok: false, reason: "metadata" };
    }
    if (isSof(marker)) {
      if (marker !== 0xc0 && marker !== 0xc2) return { ok: false, reason: "format" };
      if (payload.length < 5) return { ok: false, reason: "format" };
      height = ((payload[1] ?? 0) << 8) | (payload[2] ?? 0);
      width = ((payload[3] ?? 0) << 8) | (payload[4] ?? 0);
      frames += 1;
    }
    index += length;
    if (marker === 0xda) {
      const end = scanForEoi(bytes, index);
      if (end < 0) return { ok: false, reason: "format" };
      eoi = true;
      break;
    }
  }
  if (!eoi || frames !== 1) return { ok: false, reason: "format" };
  if (width < 1 || height < 1 || width > MAX_IMAGE_EDGE_PX || height > MAX_IMAGE_EDGE_PX) return { ok: false, reason: "dimensions" };
  if (width * height > MAX_IMAGE_PIXELS) return { ok: false, reason: "dimensions" };
  return { ok: true, width, height };
}

function scanForEoi(bytes: Uint8Array, start: number): number {
  let index = start;
  while (index < bytes.length - 1) {
    if (bytes[index] !== 0xff) {
      index += 1;
      continue;
    }
    while (index < bytes.length && bytes[index] === 0xff) index += 1;
    const marker = bytes[index];
    if (marker === 0x00) {
      index += 1;
      continue;
    }
    if (marker === 0xd9) return index + 1;
    if (marker !== undefined && marker >= 0xd0 && marker <= 0xd7) {
      index += 1;
      continue;
    }
    return -1;
  }
  return -1;
}

function isSof(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
