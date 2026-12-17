import { Copy, Share2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { inviteUrl } from "../lib/browser-env";

export function QrInviteCard({ code }: { code: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const url = inviteUrl(code);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    void QRCode.toCanvas(canvas, url, {
      margin: 1,
      width: 240,
      color: { dark: "#120E0A", light: "#F5EEDB" },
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
    <section className="space-y-3 rounded-2xl border border-cream/20 bg-black/20 p-4" aria-label="Invite">
      <p className="text-sm text-cream/80">Room code</p>
      <p className="font-mono text-4xl tracking-[0.3em]" data-testid="room-code">
        {code}
      </p>
      <canvas ref={canvasRef} className="h-60 w-60 bg-cream" aria-label={`QR code for room ${code}`} />
      <p className="text-sm break-all select-all" data-testid="invite-url">
        {url}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-gold px-4 font-semibold text-stout" onClick={() => void copy()}>
          <Copy aria-hidden="true" size={18} />
          Copy invite
        </button>
        <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-cream/40 px-4" onClick={() => void share()}>
          <Share2 aria-hidden="true" size={18} />
          Share invite
        </button>
      </div>
      {note ? <p className="text-sm text-gold">{note}</p> : null}
      <p className="text-sm text-cream/70">The invite is only the room link. Scores and photos stay here.</p>
    </section>
  );
}
