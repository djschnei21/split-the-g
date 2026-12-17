import { Camera, Flashlight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { containRect, type Box } from "../lib/nudge-geometry";
import { beginCamera, type CameraPhase, type CameraSession, type CaptureFrame } from "../lib/camera";
import { cameraEnvironmentIssue, inAppBrowserHint } from "../lib/browser-env";
import { classifyTilt, isUprightPortrait, requestOrientationPermission, startTiltWatch, type TiltView } from "../lib/orientation";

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
  const [error, setError] = useState<string | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [torchNote, setTorchNote] = useState<string | null>(null);
  const [tilt, setTilt] = useState<TiltView | null>(null);
  const [guide, setGuide] = useState<Box | null>(null);
  const browserHint = inAppBrowserHint(navigator.userAgent);

  useEffect(() => {
    return () => {
      sessionRef.current?.stop();
      tiltStop.current?.();
    };
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    const video = videoRef.current;
    if (!box || !video || phase?.phase !== "live" && phase?.phase !== "resume" && phase?.phase !== "stalled") return;
    const measure = () => {
      setGuide(containRect(box.clientWidth, box.clientHeight, video.videoWidth, video.videoHeight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [phase]);

  function open() {
    const video = videoRef.current;
    if (!video || busy) return;
    setError(null);
    sessionRef.current?.stop();
    sessionRef.current = beginCamera({
      video,
      secure: cameraEnvironmentIssue() === null,
      onPhase: setPhase,
    });
  }

  async function snap() {
    const session = sessionRef.current;
    if (!session || busy) return;
    try {
      const shot = await session.capture({ retain });
      await onShot(shot);
      setPhase({ phase: "closed" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't read photo. Please snap again.");
    }
  }

  function close() {
    sessionRef.current?.stop();
    sessionRef.current = null;
    tiltStop.current?.();
    setPhase({ phase: "closed" });
    setTilt(null);
  }

  function showLevel() {
    const decision = requestOrientationPermission({
      DeviceOrientationEvent: window.DeviceOrientationEvent as { requestPermission?: () => Promise<"granted" | "denied"> } | undefined,
    });
    void decision.then((result) => {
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

  const showVideo = phase?.phase === "live" || phase?.phase === "resume" || phase?.phase === "stalled";
  const torchAvailable = phase && "torchAvailable" in phase ? phase.torchAvailable : false;
  const level = tilt?.visible ? classifyTilt(tilt.beta, isUprightPortrait(window.innerWidth, window.innerHeight), true) : tilt;

  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="text-sm text-cream/80">
        The live camera is the only check. A saved photo can stay in your gallery, so that choice is not here. This snap is not stored.
      </p>
      {browserHint ? <p className="text-sm text-gold">{browserHint}</p> : null}
      {cameraEnvironmentIssue() ? <p className="text-sm text-gold">{cameraEnvironmentIssue()}</p> : null}
      <div ref={boxRef} className="relative overflow-hidden rounded-2xl bg-black" style={{ minHeight: showVideo ? "16rem" : undefined }}>
        <video
          ref={videoRef}
          className={`w-full bg-black object-contain ${showVideo ? "max-h-[70vh]" : "hidden"}`}
          playsInline
          muted
          autoPlay
        />
        {showVideo && guide && guide.width > 0 ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute border-2 border-gold/80"
            style={{ left: guide.left, top: guide.top, width: guide.width, height: guide.height }}
          >
            <div className="absolute inset-x-4 top-[42%] h-8 border-y border-cream/70" />
          </div>
        ) : null}
      </div>
      {showVideo ? (
        <p className="text-sm">Show the rim, the base, and the printed logo. Keep the phone level and the glass upright on the table.</p>
      ) : null}
      {level?.visible ? (
        <p className={level.level === "green" ? "text-sm text-cream" : "text-sm text-gold"}>
          {level.level === "green" ? "Level" : "Tilted. Hold phone level with the G on a flat table."}
        </p>
      ) : null}
      {phase?.phase === "opening" ? <p>Waiting for camera permission…</p> : null}
      {phase?.phase === "stalled" ? <p className="text-gold">{phase.message}</p> : null}
      {phase?.phase === "error" ? <p className="text-gold">{phase.message}</p> : null}
      {error ? <p className="text-gold" role="alert">{error}</p> : null}
      {torchNote ? <p className="text-sm">{torchNote}</p> : null}
      <div className="flex flex-wrap gap-2">
        {!showVideo && phase?.phase !== "opening" ? (
          <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-gold px-4 font-semibold text-stout" onClick={open} disabled={busy}>
            <Camera aria-hidden="true" size={18} />
            Open camera
          </button>
        ) : null}
        {phase?.phase === "opening" || showVideo ? (
          <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" onClick={close}>
            {phase?.phase === "opening" ? "Cancel" : "Close camera"}
          </button>
        ) : null}
        {phase?.phase === "resume" ? (
          <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" onClick={() => sessionRef.current?.resume()}>
            Tap to resume
          </button>
        ) : null}
        {phase?.phase === "live" || phase?.phase === "stalled" ? (
          <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" onClick={() => void snap()} disabled={busy}>
            Snap the pint
          </button>
        ) : null}
        {torchAvailable ? (
          <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-cream/40 px-4" aria-pressed={torchOn} onClick={() => void toggleTorch()}>
            <Flashlight aria-hidden="true" size={18} />
            Torch
          </button>
        ) : null}
        {showVideo ? (
          <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" onClick={showLevel}>
            Show level
          </button>
        ) : null}
      </div>
    </section>
  );
}
