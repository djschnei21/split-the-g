"""Read the stout boundary independently of the optional print on the glass."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.errors import CvError


@dataclass(frozen=True)
class Print:
    top: int
    height: int
    bar: int
    x: int


@dataclass(frozen=True)
class ContrastPint:
    x1: int
    x2: int
    rim: int
    seam: int
    beer_bottom: int
    mark: Print | None


def _luma(rgb: np.ndarray) -> np.ndarray:
    plane = rgb.astype(np.float32)
    return 0.299 * plane[:, :, 0] + 0.587 * plane[:, :, 1] + 0.114 * plane[:, :, 2]


def _label(mask: np.ndarray, *, diagonal: int = 0) -> tuple[np.ndarray, int]:
    height, width = mask.shape
    labels = np.zeros((height, width), np.int32)
    parent = [0]

    def find(node: int) -> int:
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    # Union whole scanline runs rather than iterating over every pixel of the stout.
    yy, xx = np.nonzero(np.diff(mask, axis=1, prepend=False, append=False))
    for i in range(0, len(xx), 2):
        y, start, end = yy[i], xx[i], xx[i + 1]
        node = len(parent)
        parent.append(node)
        for up in set(labels[y - 1, max(0, start - diagonal) : end + diagonal].tolist()):
            if up:
                parent[find(up)] = node
        labels[y, start:end] = node
    roots = np.array([find(i) for i in range(len(parent))], dtype=np.int32)
    return roots[labels], len(parent) - 1


def _dilate(mask: np.ndarray) -> np.ndarray:
    grown = mask.copy()
    grown[1:] |= mask[:-1]
    grown[:-1] |= mask[1:]
    grown[:, 1:] |= mask[:, :-1]
    grown[:, :-1] |= mask[:, 1:]
    return grown


def _head(rgb: np.ndarray, luma: np.ndarray) -> tuple[int, int, int, int] | None:
    step = 3
    small = rgb[::step, ::step]
    plane = luma[::step, ::step]
    red = small[:, :, 0].astype(np.int16)
    blue = small[:, :, 2].astype(np.int16)
    sat = np.maximum(np.maximum(red, small[:, :, 1].astype(np.int16)), blue) - np.minimum(
        np.minimum(red, small[:, :, 1].astype(np.int16)), blue
    )
    cream = (plane > 150) & (plane < 245) & (sat < 100) & (red + 12 >= blue)
    labels, count = _label(_dilate(cream))
    height, width = plane.shape
    dark = plane < 32
    best: tuple[float, int, int, int, int] | None = None
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    for class_id in np.flatnonzero(sizes[1:] >= 40) + 1:
        ys, xs = np.nonzero(labels == class_id)
        x1, x2 = int(xs.min()), int(xs.max())
        y1, y2 = int(ys.min()), int(ys.max())
        span_w, span_h = x2 - x1 + 1, y2 - y1 + 1
        if span_w < width * 0.12 or span_w > width * 0.7 or span_h > span_w * 2.8:
            continue
        if y1 < height * 0.04:
            continue
        far_y1 = min(height - 1, y2 + max(4, int(height * 0.1)))
        far_y2 = min(height, far_y1 + max(8, int(height * 0.28)))
        below = dark[far_y1:far_y2, x1 : x2 + 1]
        if below.size == 0 or float(below.mean()) < 0.2:
            continue
        score = float(xs.size) * float(below.mean())
        if best is None or score > best[0]:
            best = (score, x1, y1, x2, y2)
    if best is None:
        return None
    _, x1, y1, x2, y2 = best
    return (
        x1 * step,
        y1 * step,
        min(rgb.shape[1], (x2 + 1) * step),
        min(rgb.shape[0], (y2 + 1) * step),
    )


def _bar_edge(glyph: np.ndarray) -> int | None:
    """The open right side of a G closes with a short inward horizontal stroke."""
    h, w = glyph.shape
    if not 0.45 < w / h < 1.15 or not 0.12 < glyph.mean() < 0.65:
        return None
    if glyph[h // 4 : 3 * h // 4, : w // 3].any(axis=1).mean() < 0.8:
        return None
    right = glyph[:, w // 2 :]
    if not right[: h // 4].any() or not right[3 * h // 4 :].any():
        return None
    # Require an actual opening above the bar, not a continuous O or a reflection.
    for y in range(int(h * 0.38), int(h * 0.68)):
        if right[y - max(2, h // 12) : y].any():
            continue
        stroke = right[y : y + max(3, h // 8)].any(axis=0)
        if right[y].any() and stroke.mean() >= 0.52 and stroke[: len(stroke) // 2].any():
            return y
    return None


def _print(luma: np.ndarray, left: int, right: int, rim: int, bottom: int) -> Print | None:
    """Look for a leading G followed by a row of letters, in either polarity."""
    span = bottom - rim
    top = rim + span // 6
    crop = luma[top : bottom - span // 5, left:right]
    for ink in (crop > 64, crop < 76, crop > 50, crop < 96, crop > 150, crop > 160):
        labels, count = _label(ink, diagonal=1)
        sizes = np.bincount(labels.ravel(), minlength=count + 1)
        candidates: list[Print] = []
        for label in np.flatnonzero((sizes > (span * 0.009) ** 2) & (sizes < (span * 0.12) ** 2)):
            if label == 0:
                continue
            ys, xs = np.nonzero(labels == label)
            x, y = int(xs.min()), int(ys.min())
            w, h = int(xs.max()) + 1 - x, int(ys.max()) + 1 - y
            if not 0.04 * span < h < 0.14 * span or not 0 < x < crop.shape[1] * 0.42:
                continue
            edge = _bar_edge(labels[y : y + h, x : x + w] == label)
            if edge is None:
                continue
            # Count separated vertical strokes in the rest of the word.
            row = crop[y + h // 4 : y + h, x + w :]
            # Foil on foam has less contrast than the leading letter on stout.
            # A local background estimate keeps those strokes visible.
            baseline = np.median(row, axis=1, keepdims=True)
            strokes = (np.abs(row - baseline) > 30).mean(axis=0) > 0.3
            if np.count_nonzero(strokes[1:] & ~strokes[:-1]) >= 5:
                candidates.append(Print(top + y, h, top + y + edge, left + x + 3 * w // 4))
        if len(candidates) == 1:
            return candidates[0]
    return None


def _seam(bowl: np.ndarray, rough: int, x: int) -> int:
    """Measure at the G, not the bottom of the ellipse in a slightly elevated shot."""
    width = bowl.shape[1]
    start, end = max(0, rough - width // 3), min(len(bowl), rough + width // 3)
    # Look for the strongest sustained drop to black, not bright droplets or lettering.
    band = bowl[start:end]
    drop = band[:-4] + band[1:-3] - band[3:-1] - band[4:]
    # A dark glyph on foam returns to cream just below the edge. Ignore that drop.
    drop = drop[:-8]
    drop[(band[4:-8] > 50) | (band[12:] > 50)] = 0
    # Prefer the edge supported by the whole bowl over isolated, brighter lettering.
    distance = np.abs(np.arange(len(drop)) + start + 2 - rough) / width
    drop *= np.maximum(0, 1 - 3 * distance[:, None])
    rows = drop.argmax(axis=0) + 2
    columns = np.arange(width)
    valid = (rows > 3) & (rows < len(band) - 5)
    rows = np.clip(rows, 3, len(band) - 6)
    # Choose the first dark row on a tied two-pixel step.
    midpoint = (band[rows - 3, columns] + band[rows + 4, columns]) / 2
    rows += band[rows, columns] > midpoint
    valid &= band[rows - 3, columns] - band[rows + 4, columns] > 45
    valid &= band[rows + 5, columns] < 48
    valid &= np.abs(rows + start - rough) < width * 0.26
    valid &= (columns > width * 0.09) & (columns < width * 0.91)
    if valid.mean() < 0.23:
        raise CvError(422, "LINE_UNCERTAIN")
    lhs = rows[valid & (columns < width * 0.35)]
    rhs = rows[valid & (columns > width * 0.65)]
    if min(len(lhs), len(rhs)) > width * 0.06:
        if abs(np.median(lhs) - np.median(rhs)) > width * 0.18:
            raise CvError(422, "BAD_ANGLE")
    # Fit the shallow arc of the surface, rejecting outliers from lacing and print.
    x_norm = (columns - x) / width
    for _ in range(2):
        if valid.mean() < 0.2 or np.ptp(columns[valid]) < width * 0.45:
            raise CvError(422, "LINE_UNCERTAIN")
        curve = np.polyfit(x_norm[valid], rows[valid], 2)
        valid &= np.abs(rows - np.polyval(curve, x_norm)) <= max(3, width * 0.04)
    local = valid & (np.abs(x_norm) <= 0.08)
    if valid.mean() < 0.2 or not np.any(local):
        raise CvError(422, "LINE_UNCERTAIN")
    # The central fit smooths lacing, but foreshortening near the side is not
    # perfectly parabolic. Center the fitted arc on the visible edge near the G.
    residual = np.median(rows[local] - np.polyval(curve, x_norm[local]))
    return start + int(round(float(curve[-1] + residual)))


def read_contrast_pint(rgb: np.ndarray) -> ContrastPint:
    luma = _luma(rgb)
    head = _head(rgb, luma)
    if head is None:
        raise CvError(422, "LOW_CONFIDENCE")
    left, top, right, end = head
    width = right - left
    if width < 40 or left < 2 or right > luma.shape[1] - 2:
        raise CvError(422, "LOW_CONFIDENCE")
    bowl = luma[:, left:right]
    center = np.median(bowl[:, width // 4 : 3 * width // 4], axis=1)
    # A visible empty rim can sit well above the foam after a sip.
    start = max(1, top - width)
    steps = center[start : top + 8] - center[start - 1 : top + 7]
    edges = np.flatnonzero((steps > 35) & (center[start : top + 8] > 130))
    rim = start + int(edges[-1]) if edges.size else top
    origin = (top + end) // 2
    dark = center < 42
    runs = np.flatnonzero(np.convolve(dark[origin:].astype(int), np.ones(8), "valid") == 8)
    if not runs.size:
        raise CvError(422, "LINE_UNCERTAIN")
    rough = origin + int(runs[0])
    gap = max(6, width // 30)
    gaps = np.flatnonzero(np.convolve(dark[rough:].astype(int), np.ones(gap), "valid") == 0)
    # Broad white letters can briefly hide the body. Require stout below the shoulder.
    gaps = gaps[gaps + rough > rim + width]
    if not gaps.size:
        raise CvError(422, "LOW_CONFIDENCE")
    bottom = rough + int(gaps[0])
    if bottom - rim < width * 1.24:
        raise CvError(422, "BAD_ANGLE")
    if bottom - rough < 40 or rough - rim < 12:
        raise CvError(422, "LINE_UNCERTAIN")
    mark = _print(luma, left, right, rim, bottom)
    seam = _seam(bowl, rough, mark.x - left if mark else width // 2)
    return ContrastPint(left, right, rim, seam, bottom, mark)
