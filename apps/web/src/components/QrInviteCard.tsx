import { Copy, Maximize2, Minimize2, Share2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { inviteUrl } from "../lib/browser-env";

export function QrInviteCard({ code }: { code: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const url = inviteUrl(code);
  const [note, setNote] = useState<string | null>(null);
  const [large, setLarge] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    void QRCode.toCanvas(canvas, url, {
      margin: 4,
      width: 360,
      color: { dark: "#092820", light: "#FFFFFF" },
    }).catch(() => {
      if (!cancelled) setNote("The QR code didn't draw. Use the invite link.");
    });
    return () => {
      cancelled = true;
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNote("Invite link copied.");
    } catch {
      setNote("Select the invite link to copy it.");
    }
  }

  async function share() {
    if (!navigator.share) {
      setNote("Select the invite link to share it.");
      return;
    }
    try {
      await navigator.share({ title: "Split the G", text: `Join room ${code}`, url });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setNote("Select the invite link to share it.");
    }
  }

  return (
    <section className="ticket invite" aria-label="Invite">
      <div className={`row ${large ? "expanded" : ""}`}>
        <div>
          <p className="eyebrow">Room code</p>
          <p className="code" data-testid="room-code">
            {code}
          </p>
          <p className="invite-hint">Scan or enter this code</p>
        </div>
        <button
          type="button"
          className="qr"
          aria-expanded={large}
          aria-label={large ? "Shrink QR code" : "Enlarge QR code"}
          onClick={() => setLarge(!large)}
        >
          <canvas ref={canvasRef} aria-label={`QR code for room ${code}`} />
          {large ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="actions">
        <button type="button" className="btn" onClick={() => void copy()}>
          <Copy /> Copy invite
        </button>
        <button type="button" className="btn" onClick={() => void share()}>
          <Share2 /> Share invite
        </button>
      </div>
      {note ? <p role="status">{note}</p> : null}
      <p className="invite-url" data-testid="invite-url">
        {url}
      </p>
    </section>
  );
}
