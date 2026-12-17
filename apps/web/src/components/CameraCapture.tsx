import { MAX_IMAGE_BYTES } from "@split-the-g/shared";
import { Camera, Flashlight, ShieldCheck, Smartphone, X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { containRect, type Box } from "../lib/nudge-geometry";
import {
  beginCamera,
  CameraError,
  captureFrameFromBitmap,
  type CameraPhase,
  type CameraSession,
  type CaptureFrame,
} from "../lib/camera";
import { cameraEnvironmentIssue, inAppBrowserHint } from "../lib/browser-env";
import {
  classifyTilt,
  isUprightPortrait,
  requestOrientationPermission,
  startTiltWatch,
  type TiltView,
} from "../lib/orientation";

type Props = {
  title: string;
  after: boolean;
  retake?: boolean;
  busy: boolean;
  onShot: (shot: CaptureFrame) => Promise<void>;
};

/** A held shutter opens the tester file picker. A shorter press stays the live shutter. */
export const SHUTTER_HOLD_MS = 600;

/** A generic bowl, larger than the pint, the way a face outline is larger than a face. */
const BOWL =
  "M26 24C18 62 10 100 22 146C30 174 42 186 60 188C78 186 90 174 98 146C110 100 102 62 94 24C86 14 34 14 26 24Z";

export function CameraCapture({ title, after, retake, busy, onShot }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const maskId = `pint-cut-${useId().replace(/:/g, "")}`;
  const boxRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<CameraSession | null>(null);
  const tiltStop = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<CameraPhase | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [torchNote, setTorchNote] = useState<string | null>(null);
  const [tilt, setTilt] = useState<TiltView | null>(null);
  const [guide, setGuide] = useState<Box | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const holdStarted = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const browserHint = inAppBrowserHint(navigator.userAgent);
  const showVideo = phase?.phase === "live" || phase?.phase === "resume" || phase?.phase === "stalled";
  const showShutter = phase?.phase === "live" || phase?.phase === "stalled";

  useEffect(() => {
    return () => {
      sessionRef.current?.stop();
      sessionRef.current = null;
      tiltStop.current?.();
    };
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    const video = videoRef.current;
    if (!box || !video || !showVideo) return;
    const measure = () => {
      setGuide(containRect(box.clientWidth, box.clientHeight, video.videoWidth, video.videoHeight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    video.addEventListener("resize", measure);
    box.closest("section")?.scrollIntoView({ block: "start" });
    return () => {
      observer.disconnect();
      video.removeEventListener("resize", measure);
    };
  }, [showVideo]);

  function open() {
    const video = videoRef.current;
    if (!video || busy) return;
    setError(null);
    setTorchOn(false);
    setTorchNote(null);
    setTilt(null);
    sessionRef.current?.stop();
    sessionRef.current = beginCamera({
      video,
      secure: cameraEnvironmentIssue() === null,
      onPhase: setPhase,
    });
  }

  async function snap() {
    const session = sessionRef.current;
    if (!session || busy || checking) return;
    setChecking(true);
    try {
      const shot = await session.capture({ retain: true });
      close();
      window.scrollTo(0, 0);
      await onShot(shot);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't read photo. Please snap again.");
    } finally {
      setChecking(false);
    }
  }

  function armHold() {
    if (import.meta.env.PROD || busy || checking) return;
    holdStarted.current = performance.now();
  }

  function finishHold() {
    const started = holdStarted.current;
    holdStarted.current = null;
    if (import.meta.env.PROD || started === null || busy || checking) return;
    if (performance.now() - started < SHUTTER_HOLD_MS) return;
    suppressClick.current = true;
    fileRef.current?.click();
  }

  function onShutterPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    armHold();
  }

  function onShutterPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    finishHold();
  }

  function onShutterKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.repeat || (event.key !== " " && event.key !== "Enter")) return;
    armHold();
  }

  function onShutterKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== " " && event.key !== "Enter") return;
    finishHold();
  }

  function onShutterClick() {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    void snap();
  }

  async function onPickedFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = "";
    if (import.meta.env.PROD || !file || busy || checking) return;
    setChecking(true);
    setError(null);
    try {
      if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
        throw new CameraError("Couldn't read photo. Please snap again.");
      }
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        throw new CameraError("Couldn't read photo. Please snap again.");
      }
      try {
        const shot = await captureFrameFromBitmap(bitmap, { retain: true });
        close();
        window.scrollTo(0, 0);
        await onShot(shot);
      } finally {
        bitmap.close();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't read photo. Please snap again.");
    } finally {
      setChecking(false);
    }
  }

  function close() {
    sessionRef.current?.stop();
    sessionRef.current = null;
    tiltStop.current?.();
    setTorchNote(null);
    setError(null);
    setPhase({ phase: "closed" });
    setTilt(null);
  }

  function showLevel() {
    const session = sessionRef.current;
    const decision = requestOrientationPermission({
      DeviceOrientationEvent: window.DeviceOrientationEvent as
        { requestPermission?: () => Promise<"granted" | "denied"> } | undefined,
    });
    void decision.then((result) => {
      if (!session || session !== sessionRef.current) return;
      if (result !== "granted") {
        setTilt({ visible: false, reason: result === "denied" ? "denied" : "missing" });
        return;
      }
      tiltStop.current?.();
      tiltStop.current = startTiltWatch(setTilt);
    });
  }

  async function toggleTorch() {
    const ok = await sessionRef.current?.setTorch(!torchOn);
    if (!ok) {
      setTorchOn(false);
      setTorchNote("Torch isn't available on this camera.");
      return;
    }
    setTorchOn((value) => !value);
  }

  const torchAvailable = phase && "torchAvailable" in phase ? phase.torchAvailable : false;
  // Keep a tall pint-shaped guide inside the visible image, even on a wide camera feed.
  const guideWidth = guide ? Math.min(guide.width, guide.height * 0.7) : 0;
  const level = tilt?.visible
    ? classifyTilt(tilt.beta, isUprightPortrait(window.innerWidth, window.innerHeight), true)
    : tilt;

  return (
    <section className={`panel stack camera ${showVideo ? "live" : ""}`} aria-label={title}>
      <div className="row">
        <div>
          <p className="eyebrow">Photo {after ? "2" : "1"} of 2</p>
          <h2>{title}</h2>
        </div>
        {showVideo ? (
          <button type="button" className="icon-btn" onClick={close} aria-label="Close camera">
            <X />
          </button>
        ) : (
          <img src="/pint.svg" width="92" height="74" alt="" />
        )}
      </div>
      <p className="muted">
        {showVideo
          ? after
            ? "Fit the glass inside the outline again. A small shift or tilt is fine."
            : "Fit the whole glass inside the outline."
          : `${after ? "Set the glass down after your sip." : "Set a full, settled pint on a flat table."} Show the whole glass, with the G facing you if printed.`}
      </p>
      {browserHint ? <p className="notice">{browserHint}</p> : null}
      {cameraEnvironmentIssue() && !phase ? <p className="notice">{cameraEnvironmentIssue()}</p> : null}
      <div ref={boxRef} className="finder" hidden={!showVideo}>
        <video ref={videoRef} playsInline muted autoPlay />
        {showVideo && guide && guide.width > 0 ? (
          <div
            aria-hidden="true"
            className="guide"
            style={{ left: guide.left + (guide.width - guideWidth) / 2, top: guide.top, width: guideWidth, height: guide.height }}
          >
            <svg viewBox="0 0 120 200" preserveAspectRatio="xMidYMid meet">
              <defs>
                <mask id={maskId}>
                  <rect width="120" height="200" fill="white" />
                  <path d={BOWL} fill="black" />
                </mask>
              </defs>
              <rect width="120" height="200" fill="rgba(0,0,0,0.45)" mask={`url(#${maskId})`} />
              <path d={BOWL} fill="none" stroke="#ffc455" strokeWidth="3" />
            </svg>
          </div>
        ) : null}
      </div>
      {showVideo && level ? (
        <p className={level.visible && level.level === "green" ? "success" : "muted"} role="status">
          {!level.visible
            ? "Level unavailable. Hold your phone upright."
            : level.level === "green"
              ? "Level"
              : "Tilted. Hold phone level with the G on a flat table."}
        </p>
      ) : null}
      {phase?.phase === "opening" ? <p role="status">Waiting for camera permission…</p> : null}
      {phase?.phase === "stalled" || phase?.phase === "error" ? <p role="alert">{phase.message}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {torchNote ? (
        <p role="status" className="muted">
          {torchNote}
        </p>
      ) : null}
      {!showVideo && phase?.phase !== "opening" ? (
        <button type="button" className="btn primary" onClick={open} disabled={busy || checking}>
          <Camera /> {checking ? "Checking photo…" : phase?.phase === "error" ? "Retry camera" : retake ? "Retake photo" : "Open camera"}
        </button>
      ) : null}
      {phase?.phase === "opening" ? (
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
      ) : null}
      {phase?.phase === "resume" ? (
        <button type="button" className="btn primary" onClick={() => sessionRef.current?.resume()}>
          Tap to resume
        </button>
      ) : null}
      {showShutter ? (
        <>
          {import.meta.env.PROD ? null : (
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,.jpg,.jpeg"
              hidden
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void onPickedFile(event)}
            />
          )}
          <button
            type="button"
            className="btn primary"
            disabled={busy || checking}
            onPointerDown={onShutterPointerDown}
            onPointerUp={onShutterPointerUp}
            onPointerLeave={() => {
              holdStarted.current = null;
            }}
            onPointerCancel={() => {
              holdStarted.current = null;
            }}
            onKeyDown={onShutterKeyDown}
            onKeyUp={onShutterKeyUp}
            onContextMenu={(event) => event.preventDefault()}
            onClick={onShutterClick}
          >
            <Camera /> Snap the pint
          </button>
        </>
      ) : null}
      {showVideo ? (
        <div className="actions">
          {torchAvailable ? (
            <button type="button" className="btn" aria-pressed={torchOn} onClick={() => void toggleTorch()}>
              <Flashlight /> Torch
            </button>
          ) : null}
          <button type="button" className="btn" onClick={showLevel}>
            <Smartphone /> Check phone tilt
          </button>
        </div>
      ) : (
        <p className="privacy">
          <ShieldCheck size={17} /> Live camera only · Never saved
        </p>
      )}
    </section>
  );
}
