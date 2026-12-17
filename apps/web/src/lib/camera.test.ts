import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_BYTES } from "@split-the-g/shared";
import { beginCamera, captureFrameFromVideo, encodeJpeg, inspectJpeg, type CameraPhase } from "./camera";

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length + 4);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = (payload.length + 2) >> 8;
  out[3] = (payload.length + 2) & 255;
  out.set(payload, 4);
  return out;
}

function jpeg(width: number, height: number, extra: Uint8Array[] = []): Uint8Array {
  const payload = new Uint8Array(15);
  payload[0] = 8;
  payload[1] = height >> 8;
  payload[2] = height & 255;
  payload[3] = width >> 8;
  payload[4] = width & 255;
  payload[5] = 3;
  payload[6] = 1;
  payload[7] = 0x11;
  payload[9] = 2;
  payload[10] = 0x11;
  payload[12] = 3;
  payload[13] = 0x11;
  return concat([new Uint8Array([0xff, 0xd8]), ...extra, segment(0xc0, payload), new Uint8Array([0xff, 0xd9])]);
}

function asDataUrl(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

function track(extra: Record<string, unknown> = {}) {
  return {
    kind: "video",
    readyState: "live",
    muted: false,
    stop: vi.fn(),
    getCapabilities: () => ({}),
    applyConstraints: vi.fn(async () => undefined),
    ...extra,
  };
}

function streamOf(videoTrack: ReturnType<typeof track>): MediaStream {
  return { getTracks: () => [videoTrack], getVideoTracks: () => [videoTrack] } as unknown as MediaStream;
}

function videoOf(width: number, height: number, play: () => Promise<void> = async () => undefined): HTMLVideoElement {
  const video = document.createElement("video");
  Object.defineProperties(video, {
    videoWidth: { configurable: true, get: () => width },
    videoHeight: { configurable: true, get: () => height },
    readyState: { configurable: true, get: () => 2 },
  });
  let time = 0;
  let source: unknown = null;
  Object.defineProperty(video, "currentTime", { configurable: true, get: () => time, set: (value: number) => { time = value; } });
  Object.defineProperty(video, "srcObject", { configurable: true, get: () => source, set: (value) => { source = value; } });
  Object.defineProperty(video, "play", { configurable: true, value: play });
  video.requestVideoFrameCallback = (callback) => {
    time = 0.2;
    callback(0, {} as VideoFrameCallbackMetadata);
    return 1;
  };
  return video;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("jpeg encoding", () => {
  it("rejects metadata and retries once when the first encode is oversized", () => {
    const clean = jpeg(32, 24);
    expect(inspectJpeg(clean)).toMatchObject({ ok: true, width: 32, height: 24 });
    const exif = jpeg(32, 24, [segment(0xe1, new TextEncoder().encode("Exif\0\0"))]);
    expect(inspectJpeg(exif)).toMatchObject({ ok: false, reason: "metadata" });
    const comment = jpeg(32, 24, [segment(0xfe, new TextEncoder().encode("nope"))]);
    expect(inspectJpeg(comment)).toMatchObject({ ok: false, reason: "comment" });
    const bare = jpeg(32, 24);
    const scan = concat([
      bare.subarray(0, bare.length - 2),
      segment(0xda, new Uint8Array([1, 1, 0, 0, 63, 0])),
      new Uint8Array([0x12, 0xff, 0x00, 0x34]),
      new Uint8Array([0xff, 0xd9]),
    ]);
    expect(inspectJpeg(scan)).toMatchObject({ ok: true, width: 32, height: 24 });

    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    huge[0] = 0xff;
    huge[1] = 0xd8;
    const qualities: number[] = [];
    const urls = [asDataUrl(huge), asDataUrl(clean)];
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation((_type?: string, quality?: unknown) => {
      qualities.push(Number(quality));
      return urls.shift() ?? "";
    });
    const bytes = encodeJpeg(document.createElement("canvas"));
    expect(qualities).toEqual([0.82, 0.7]);
    expect(bytes[0]).toBe(0xff);
  });

  it("does not keep a data url when the format is wrong", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,aaaa");
    expect(() => encodeJpeg(document.createElement("canvas"))).toThrow(/photo/i);
  });
});

describe("camera session", () => {
  it("does not offer a file picker in the capture module", () => {
    const source = readFileSync("src/lib/camera.ts", "utf8");
    expect(source).not.toMatch(/localStorage|indexedDB|toBlob|writeFile|showSaveFilePicker|type=.file/);
  });

  it("reports denial, a rejected play, a late stream after cancel, and a failed torch", async () => {
    const denied: CameraPhase[] = [];
    beginCamera({
      video: videoOf(640, 480),
      secure: true,
      media: { getUserMedia: async () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) },
      onPhase: (phase) => denied.push(phase),
      schedule: () => 1,
      clearSchedule: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(denied.at(-1)?.phase).toBe("error");
    expect(denied.at(-1)?.phase === "error" && denied.at(-1)).toMatchObject({ message: expect.stringMatching(/permission/i) });

    const resume: CameraPhase[] = [];
    const liveTrack = track();
    beginCamera({
      video: videoOf(0, 0, async () => Promise.reject(new Error("play"))),
      secure: true,
      media: { getUserMedia: async () => streamOf(liveTrack) },
      onPhase: (phase) => resume.push(phase),
      schedule: () => 1,
      clearSchedule: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(resume.map((phase) => phase.phase)).toContain("resume");

    let resolveStream: (stream: MediaStream) => void = () => undefined;
    const pending = new Promise<MediaStream>((resolve) => {
      resolveStream = resolve;
    });
    const late = track();
    const session = beginCamera({
      video: videoOf(640, 480),
      secure: true,
      media: { getUserMedia: () => pending },
      schedule: () => 1,
      clearSchedule: () => undefined,
    });
    session.cancel();
    resolveStream(streamOf(late));
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(late.stop).toHaveBeenCalled();

    const torch = track({
      getCapabilities: () => ({ torch: true }),
      applyConstraints: vi.fn(async () => Promise.reject(new Error("unsupported"))),
    });
    const phases: CameraPhase[] = [];
    const opened = beginCamera({
      video: videoOf(640, 480),
      secure: true,
      media: { getUserMedia: async () => streamOf(torch) },
      onPhase: (phase) => phases.push(phase),
      schedule: () => 1,
      clearSchedule: () => undefined,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(opened.setTorch(true)).resolves.toBe(false);
    expect(phases.at(-1)).toMatchObject({ torchAvailable: false });
  });

  it("encodes the current frame and can retain a private canvas", async () => {
    const clean = jpeg(8, 8);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({ drawImage() {} }) as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(asDataUrl(clean));
    const shot = await captureFrameFromVideo(videoOf(640, 480), { retain: true });
    expect(shot.width).toBe(640);
    expect(shot.canvas?.width).toBe(640);
    expect(shot.bytes[0]).toBe(0xff);
    await expect(captureFrameFromVideo(videoOf(0, 480), { retain: false })).rejects.toThrow(/frame/i);
  });
});
