import { useEffect, useRef, useState, type PointerEvent } from "react";
import { canvasBackingSize, clampLine, containRect, pointerToLineY } from "../lib/nudge-geometry";

type Props = {
  source: HTMLCanvasElement;
  imageWidth: number;
  imageHeight: number;
  glassTop: number;
  glassBottom: number;
  y: number;
  busy: boolean;
  onY: (y: number) => void;
  onConfirm: () => void;
};

/** The line is a fraction of this glass, not a row of the photo. */
export function TargetBar({ source, imageWidth, imageHeight, glassTop, glassBottom, y, busy, onY, onConfirm }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 320, height: 420 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = canvas?.parentElement;
    if (!canvas || !parent) return;
    const measure = () => {
      const rect = parent.getBoundingClientRect();
      setSize({ width: Math.max(1, rect.width), height: Math.max(280, Math.min(rect.width * 1.25, 520)) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || source.width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const backing = canvasBackingSize(size.width, size.height, dpr);
    canvas.width = backing.width;
    canvas.height = backing.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    const box = containRect(size.width, size.height, imageWidth, imageHeight);
    ctx.drawImage(source, box.left, box.top, box.width, box.height);
    const lineY = box.top + clampLine(y, glassTop, glassBottom) * box.height;
    ctx.strokeStyle = "#ffc455";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(box.left, lineY);
    ctx.lineTo(box.left + box.width, lineY);
    ctx.stroke();
  }, [source, imageWidth, imageHeight, glassTop, glassBottom, y, size]);

  function yFromEvent(event: PointerEvent<HTMLCanvasElement>): number {
    const rect = event.currentTarget.getBoundingClientRect();
    const raw = pointerToLineY(event.clientY, rect.top, rect.width, rect.height, imageWidth, imageHeight);
    return clampLine(raw, glassTop, glassBottom);
  }

  return (
    <section className="panel stack" aria-label="Place the G">
      <h2>Put the line on the G</h2>
      <p className="muted">
        Drag it onto the letter. We remember how far down the glass it sits, so the next photo can shift or tilt a little.
      </p>
      <div className="finder">
        <canvas
          ref={canvasRef}
          className="target-line"
          aria-label="Full pint with the target line"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            onY(yFromEvent(event));
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            onY(yFromEvent(event));
          }}
        />
      </div>
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => onY(clampLine(y - 0.01, glassTop, glassBottom))}>
          Line up
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => onY(clampLine(y + 0.01, glassTop, glassBottom))}>
          Line down
        </button>
      </div>
      <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>
        Use this line
      </button>
    </section>
  );
}
