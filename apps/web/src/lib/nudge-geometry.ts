export type Box = { left: number; top: number; width: number; height: number };

export function containRect(viewW: number, viewH: number, mediaW: number, mediaH: number): Box {
  if (viewW <= 0 || viewH <= 0 || mediaW <= 0 || mediaH <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  const scale = Math.min(viewW / mediaW, viewH / mediaH);
  const width = mediaW * scale;
  const height = mediaH * scale;
  return {
    left: (viewW - width) / 2,
    top: (viewH - height) / 2,
    width,
    height,
  };
}

/** CSS pixels only. Device pixel ratio scales the backing store, not this mapping. */
export function pointerToLineY(clientY: number, rectTop: number, viewW: number, viewH: number, imageW: number, imageH: number): number {
  const box = containRect(viewW, viewH, imageW, imageH);
  if (box.height === 0) return 0;
  return (clientY - rectTop - box.top) / box.height;
}

export function canvasBackingSize(cssWidth: number, cssHeight: number, dpr: number): { width: number; height: number } {
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return {
    width: Math.max(1, Math.round(cssWidth * scale)),
    height: Math.max(1, Math.round(cssHeight * scale)),
  };
}

export function clampLine(y: number, minY: number, maxY: number): number {
  if (!Number.isFinite(y)) return minY;
  return Math.min(maxY, Math.max(minY, y));
}

export function stepLineY(y: number, direction: -1 | 1, gHeight: number, minY: number, maxY: number): number {
  return clampLine(y + direction * 0.01 * gHeight, minY, maxY);
}

export type DragState = { kind: "idle" } | { kind: "dragging"; pointerId: number; y: number };

export function reduceDrag(
  state: DragState,
  event: { type: "down" | "move" | "up" | "cancel"; pointerId: number; y: number },
): { state: DragState; commit: number | null } {
  if (event.type === "down") return { state: { kind: "dragging", pointerId: event.pointerId, y: event.y }, commit: null };
  if (state.kind !== "dragging" || state.pointerId !== event.pointerId) return { state, commit: null };
  if (event.type === "move") return { state: { kind: "dragging", pointerId: event.pointerId, y: event.y }, commit: null };
  if (event.type === "cancel") return { state: { kind: "idle" }, commit: null };
  return { state: { kind: "idle" }, commit: event.y };
}

export function nudgeCommand(proposalIndex: number, nudgedLineYNorm: number): { proposalIndex: number; nudgedLineYNorm: number } {
  return { proposalIndex, nudgedLineYNorm };
}
