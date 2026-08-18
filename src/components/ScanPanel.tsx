import { useEffect, useRef, useState } from "react";
import { scoreBlob, type ScoreResult } from "../score/analyze.ts";

export default function ScanPanel({
  onSubmit,
  busy,
}: {
  onSubmit: (result: ScoreResult) => void;
  busy: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [result, setResult] = useState<ScoreResult | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => stop();
  }, []);

  function stop() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLive(false);
  }

  async function startLive() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setLive(true);
    } catch {
      setError("Live camera blocked — use Photograph instead (works on HTTP and iPhone).");
    }
  }

  async function fromBlob(blob: Blob) {
    setError("");
    try {
      const scored = await scoreBlob(blob);
      setPreview(scored.previewUrl);
      setResult(scored.result);
      stop();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that photo.");
    }
  }

  async function captureLive() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) void fromBlob(blob);
    }, "image/jpeg", 0.9);
  }

  function onFile(file: File | undefined) {
    if (file) void fromBlob(file);
  }

  return (
    <div className="stack">
      <div>
        <p className="eyebrow">Scan</p>
        <h2>Photograph the pint</h2>
        <p className="lede">
          Line the gold G on the glass with the guide. We'll score the cream line against
          the harp G — not a random number.
        </p>
      </div>

      <div className="scan-stage">
        {preview ? (
          <img src={preview} alt="Scored glass" />
        ) : (
          <>
            <video ref={videoRef} playsInline muted autoPlay />
            <GuideSvg />
          </>
        )}
      </div>

      {result ? (
        <div className="score-hero">
          <strong>{result.score}</strong>
          <p className="muted">{result.notes[0]}</p>
        </div>
      ) : null}

      {error ? <p className="error">{error}</p> : null}

      <input
        ref={fileRef}
        className="hidden-file"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => onFile(e.target.files?.[0])}
      />

      {!result ? (
        <div className="stack">
          {live ? (
            <button className="btn gold" type="button" onClick={captureLive}>
              Snap
            </button>
          ) : (
            <button className="btn gold" type="button" onClick={startLive}>
              Live camera
            </button>
          )}
          <button className="btn ghost" type="button" onClick={() => fileRef.current?.click()}>
            Photograph / choose photo
          </button>
        </div>
      ) : (
        <div className="row">
          <button
            className="btn gold"
            disabled={busy}
            onClick={() => result && onSubmit(result)}
          >
            Use this score
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              setPreview(null);
              setResult(null);
            }}
          >
            Retake
          </button>
        </div>
      )}
    </div>
  );
}

function GuideSvg() {
  return (
    <svg className="overlay" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice">
      <rect x="85" y="40" width="130" height="310" rx="18" fill="none" stroke="#d4b06a" strokeWidth="3" />
      <path d="M95 70h110c2 28 0 48-12 62H107c-12-14-14-34-12-62z" fill="rgba(243,230,200,0.18)" />
      <text
        x="150"
        y="168"
        textAnchor="middle"
        fontFamily="Georgia, serif"
        fontSize="64"
        fill="#d4b06a"
        opacity="0.85"
      >
        G
      </text>
      <line x1="70" y1="148" x2="230" y2="148" stroke="#f3e6c8" strokeDasharray="6 6" />
    </svg>
  );
}
