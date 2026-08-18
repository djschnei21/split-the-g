import { useEffect, useState } from "react";
import QRCode from "qrcode";

export default function QrCard({ url, code }: { url: string; code: string }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    QRCode.toDataURL(url, {
      width: 440,
      margin: 1,
      color: { dark: "#0c0a07", light: "#fff6e4" },
    }).then(setSrc);
  }, [url]);

  return (
    <div className="card">
      <p className="eyebrow">Room</p>
      <div className="code-xl">{code}</div>
      <div className="qr-wrap">{src ? <img alt="Join QR code" src={src} /> : null}</div>
      <p className="muted">
        Scan to open this hosted join link on another phone — 5G is fine, no shared
        Wi‑Fi.{" "}
        <span style={{ color: "var(--cream)" }}>{url}</span>
      </p>
    </div>
  );
}
