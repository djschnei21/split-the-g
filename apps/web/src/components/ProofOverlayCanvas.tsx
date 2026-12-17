import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { ScoreInputs } from "@split-the-g/shared";
import {
  canvasBackingSize,
  clampLine,
  containRect,
  pointerToLineY,
  reduceDrag,
  stepLineY,
  type DragState,
} from "../lib/nudge-geometry";

type Props = {
  source: HTMLCanvasElement;
  imageWidth: number;
  imageHeight: number;
  inputs: ScoreInputs;
  proposedY: number;
  onProposedY: (y: number) => void;
};

export function ProofOverlayCanvas({ source, imageWidth, imageHeight, inputs, proposedY, onProposedY }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<DragState>({ kind: "idle" });
  const [size, setSize] = useState({ width: 320, height: 420 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const measure = () => {
      const rect = parent.getBoundingClientRect();
      setSize({ width: Math.max(1, rect.width), height: Math.max(280, Math.min(rect.width * 1.3, 520)) });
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
    const accepted = inputs.approvedY ?? inputs.detectedY;
    drawLine(ctx, box, inputs.targetY, "#ffc455");
    drawLine(ctx, box, inputs.detectedY, "#5ec8ff");
    if (accepted !== inputs.detectedY) {
      ctx.setLineDash([18, 6]);
      drawLine(ctx, box, accepted, "#fff3d8");
    }
    if (proposedY !== accepted) {
      ctx.setLineDash([9, 15]);
      drawLine(ctx, box, proposedY, "#ff7a59");
    }
  }, [source, imageWidth, imageHeight, inputs, proposedY, size]);

  function yFromEvent(event: PointerEvent<HTMLCanvasElement>): number {
    const rect = event.currentTarget.getBoundingClientRect();
    const raw = pointerToLineY(event.clientY, rect.top, rect.width, rect.height, imageWidth, imageHeight);
    return clampLine(raw, inputs.nudgeMinY, inputs.nudgeMaxY);
  }

  function onPointer(event: PointerEvent<HTMLCanvasElement>, type: "down" | "move" | "up" | "cancel") {
    const y = yFromEvent(event);
    const next = reduceDrag(drag.current, { type, pointerId: event.pointerId, y });
    drag.current = next.state;
    if (type === "down") event.currentTarget.setPointerCapture(event.pointerId);
    if (next.state.kind === "dragging") onProposedY(next.state.y);
    if (next.commit !== null) onProposedY(next.commit);
  }

  const current = inputs.approvedY ?? inputs.detectedY;
  return (
    <div className="space-y-3">
      <div className="relative w-full bg-black rounded-2xl overflow-hidden" style={{ height: size.height }}>
        <canvas
          ref={canvasRef}
          className="h-full w-full touch-none"
          onPointerDown={(event) => onPointer(event, "down")}
          onPointerMove={(event) => onPointer(event, "move")}
          onPointerUp={(event) => onPointer(event, "up")}
          onPointerCancel={(event) => onPointer(event, "cancel")}
          aria-label="Your pint with the measured line"
        />
      </div>
      <ul className="line-key grid grid-cols-2 gap-2">
        <li className="target">Target</li>
        <li className="measured">Measured</li>
        {current !== inputs.detectedY && <li className="accepted">Accepted</li>}
        {proposedY !== current && <li className="proposed">Proposed</li>}
      </ul>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => onProposedY(stepLineY(proposedY, -1, inputs.gHeight, inputs.nudgeMinY, inputs.nudgeMaxY))}
        >
          Move line up
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => onProposedY(stepLineY(proposedY, 1, inputs.gHeight, inputs.nudgeMinY, inputs.nudgeMaxY))}
        >
          Move line down
        </button>
      </div>
      <p className="muted">
        Accepted line {current.toFixed(3)}. Proposed line {proposedY.toFixed(3)}.
      </p>
    </div>
  );
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  box: { left: number; top: number; width: number; height: number },
  y: number,
  color: string,
) {
  const py = box.top + y * box.height;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(box.left, py);
  ctx.lineTo(box.left + box.width, py);
  ctx.stroke();
}
