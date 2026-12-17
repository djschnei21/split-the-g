import { Camera, Flashlight, ShieldCheck, Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { containRect, type Box } from "../lib/nudge-geometry";
import { beginCamera, type CameraPhase, type CameraSession, type CaptureFrame } from "../lib/camera";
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
  retain: boolean;
  busy: boolean;
  onShot: (shot: CaptureFrame) => Promise<void>;
};

export function CameraCapture({ title, retain, busy, onShot }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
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
  const browserHint = inAppBrowserHint(navigator.userAgent);
  const showVideo = phase?.phase === "live" || phase?.phase === "resume" || phase?.phase === "stalled";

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
      const shot = await session.capture({ retain });
      close();
      window.scrollTo(0, 0);
      await onShot(shot);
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
          <p className="eyebrow">Photo {retain ? "2" : "1"} of 2</p>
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
          ? "Keep the phone level. Fit the rim, logo and base in the frame."
          : `${retain ? "Take your sip, then set the glass down." : "Set a full, settled pint on a flat table."} Face the logo toward you and show the whole glass.`}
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
            <div className="guide-frame" />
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
          <Camera /> {checking ? "Checking photo…" : phase?.phase === "error" ? "Retry camera" : "Open camera"}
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
      {phase?.phase === "live" || phase?.phase === "stalled" ? (
        <button type="button" className="btn primary" onClick={() => void snap()} disabled={busy || checking}>
          <Camera /> Snap the pint
        </button>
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
