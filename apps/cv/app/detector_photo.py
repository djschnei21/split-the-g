"""A photographed pint. The stout is black and the head is pale; that edge is the line.

The printed G sits in a different place on a tulip, a 500 ml glass, a 0.0, a nonic,
an embossed pint, or a shaker. This reader does not guess the letter. It finds the
glass and the stout line. The player places the target on the glass.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.detector_base import (
    CLASS_BAR,
    CLASS_BEER,
    CLASS_FOAM,
    CLASS_G,
    CLASS_GLASS,
    CLASS_HARP,
    CLASS_RIM,
    CLASS_WORDMARK,
    Box,
    Detection,
)

# A photographed head is often a quarter of the glass. A half-empty pint is not full.
PHOTO_HEAD_MAX = 0.40
# One letter-height, as a fraction of the glass. The score still uses this scale.
LETTER_FRACTION = 1 / 12
# Official tulips carry the word a little below the middle of the bowl.
DEFAULT_TARGET = 0.46
_CONFIDENCE = 0.9


@dataclass(frozen=True)
class ContrastPint:
    """Pixel boxes. `target_t` is how far down the glass the suggested mark sits."""

    x1: int
    x2: int
    foam_top: int
    seam: int
    beer_bottom: int
    target_t: float

    @property
    def target_y(self) -> int:
        span = self.beer_bottom - self.foam_top
        return self.foam_top + int(round(self.target_t * span))


def _luma(rgb: np.ndarray) -> np.ndarray:
    plane = rgb.astype(np.float32)
    return 0.299 * plane[:, :, 0] + 0.587 * plane[:, :, 1] + 0.114 * plane[:, :, 2]


def _label(mask: np.ndarray) -> tuple[np.ndarray, int]:
    height, width = mask.shape
    labels = np.zeros((height, width), np.int32)
    parent = [0]

    def find(node: int) -> int:
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    count = 0
    for y in range(height):
        for x in range(width):
            if not mask[y, x]:
                continue
            left = int(labels[y, x - 1]) if x else 0
            up = int(labels[y - 1, x]) if y else 0
            if left and up:
                labels[y, x] = left
                left_root, up_root = find(left), find(up)
                if left_root != up_root:
                    parent[up_root] = left_root
            elif left or up:
                labels[y, x] = left or up
            else:
                count += 1
                parent.append(count)
                labels[y, x] = count
    roots: dict[int, int] = {}
    out = np.zeros_like(labels)
    next_id = 0
    ys, xs = np.nonzero(labels)
    for y, x in zip(ys.tolist(), xs.tolist(), strict=True):
        root = find(int(labels[y, x]))
        mapped = roots.get(root)
        if mapped is None:
            next_id += 1
            mapped = next_id
            roots[root] = mapped
        out[y, x] = mapped
    return out, next_id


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
    sat = (
        np.maximum(np.maximum(red, small[:, :, 1].astype(np.int16)), blue)
        - np.minimum(np.minimum(red, small[:, :, 1].astype(np.int16)), blue)
    )
    cream = (plane > 150) & (plane < 245) & (sat < 100) & (red + 12 >= blue)
    labels, count = _label(_dilate(cream))
    height, width = plane.shape
    dark = plane < 32
    best: tuple[float, int, int, int, int] | None = None
    for class_id in range(1, count + 1):
        ys, xs = np.nonzero(labels == class_id)
        if xs.size < 40:
            continue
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


def _glass_body(
    luma: np.ndarray, head: tuple[int, int, int, int]
) -> tuple[int, int, int, int, int] | None:
    height, width = luma.shape
    x1, y1, x2, y2 = head
    x1 = max(0, x1 - 8)
    x2 = min(width, x2 + 8)
    if x2 - x1 < 20:
        return None
    sliver = luma[:, x1:x2]
    median = np.median(sliver, axis=1)
    dark_frac = (sliver < 30).mean(axis=1)
    foam_top = y1
    while foam_top > 1 and float(median[foam_top - 1]) > 125:
        foam_top -= 1
    origin = min(height - 2, max(y1, (y1 + y2) // 2))
    seam = None
    y = origin
    while y < height - 6:
        if float(median[y]) < 42 and float(np.median(median[y : y + 6])) < 48:
            seam = y
            break
        y += 1
    if seam is None or seam - foam_top < 12:
        return None
    bottom = seam + 1
    gap = 0
    for y in range(seam + 1, height - 1):
        if dark_frac[y] > 0.42 or float(median[y]) < 36:
            bottom = y + 1
            gap = 0
        else:
            gap += 1
            if gap > 10:
                break
    if bottom - seam < 40:
        return None
    columns = (luma[seam:bottom] < 30).mean(axis=0) > 0.4
    xs = np.nonzero(columns)[0]
    if xs.size < 8:
        return None
    # The dark run that covers the cream cap is the bowl, not the table.
    runs: list[tuple[int, int]] = []
    start = int(xs[0])
    prev = start
    for value in xs[1:].tolist():
        if value - prev > 8:
            runs.append((start, prev + 1))
            start = int(value)
        prev = int(value)
    runs.append((start, prev + 1))
    covering = [run for run in runs if run[0] <= x2 and run[1] >= x1]
    chosen = max(covering or runs, key=lambda run: run[1] - run[0])
    left = max(2, max(chosen[0] - 6, x1 - int(width * 0.08)))
    right = min(width - 2, min(chosen[1] + 6, x2 + int(width * 0.08)))
    if right - left < 40:
        return None
    return left, foam_top, right, seam, min(bottom, height - 2)


def _letter_hint(rgb: np.ndarray, pint_box: tuple[int, int, int, int, int]) -> float | None:
    """A wide row of separated yellow strokes under the head. None when the print is unclear."""
    x1, foam_top, x2, seam, beer_bottom = pint_box
    chroma = rgb[:, :, 0].astype(np.float32) - rgb[:, :, 2].astype(np.float32)
    height = chroma.shape[0]
    cumulative = np.cumsum(chroma, axis=0)
    local = np.empty_like(chroma)
    radius = 16
    for y in range(height):
        start = max(0, y - radius)
        end = min(height - 1, y + radius)
        total = cumulative[end] - (cumulative[start - 1] if start else 0)
        local[y] = total / (end - start + 1)
    score = np.clip(chroma - local, 0, None)
    span = beer_bottom - foam_top
    y1 = seam + 8
    y2 = min(beer_bottom - 8, seam + int(span * 0.42))
    if y2 - y1 < 24:
        return None
    best: tuple[int, int] | None = None
    for y in range(y1, y2, 4):
        columns = score[y : y + 16, x1:x2].mean(axis=0)
        peak = float(columns.max()) if columns.size else 0
        if peak <= 0:
            continue
        flags = columns > peak * 0.45
        letters = 0
        previous = False
        for flag in flags.tolist():
            if flag and not previous:
                letters += 1
            previous = bool(flag)
        if letters >= 6 and (best is None or letters > best[0]):
            best = (letters, y + 8)
    if best is None:
        return None
    return (best[1] - foam_top) / span


def read_contrast_pint(rgb: np.ndarray) -> ContrastPint | None:
    if rgb.ndim != 3 or rgb.shape[2] != 3 or min(rgb.shape[0], rgb.shape[1]) < 64:
        return None
    luma = _luma(rgb)
    found = _head(rgb, luma)
    if found is None:
        return None
    body = _glass_body(luma, found)
    if body is None:
        return None
    x1, foam_top, x2, seam, beer_bottom = body
    height = rgb.shape[0]
    glass_h = beer_bottom - foam_top
    if glass_h < int(height * 0.35) or x2 - x1 < 40:
        return None
    span = beer_bottom - foam_top
    seam_t = (seam - foam_top) / span
    # The mark has to sit below the stout or a full pint is read as already drunk.
    floor_t = min(0.78, seam_t + 0.10)
    hint = _letter_hint(rgb, body)
    # A printed word is only a suggestion, and only when it sits where the G usually does.
    target = DEFAULT_TARGET if hint is None or abs(hint - DEFAULT_TARGET) > 0.12 else hint
    target = min(0.82, max(floor_t, target))
    return ContrastPint(x1, x2, max(2, foam_top), seam, min(rgb.shape[0] - 2, beer_bottom), target)


def _box(x1: int, y1: int, x2: int, y2: int) -> Box:
    return Box(float(x1), float(y1), float(x2), float(y2))


def landmarks_for_pint(pint: ContrastPint) -> list[Detection]:
    """Glass, head, stout, and a target mark the existing geometry checks can score."""
    inset = max(2, (pint.x2 - pint.x1) // 40)
    glass_h = pint.beer_bottom - pint.foam_top
    letter = max(24, int(glass_h * LETTER_FRACTION))
    half = letter // 2
    # The crossbar has to clear the stout by more than the fullness margin.
    min_center = pint.seam + int(0.9 * letter)
    center = min(pint.beer_bottom - half - 2, max(min_center, pint.target_y))
    g_top = center - half
    g_x1 = pint.x1 + inset * 3
    g_x2 = g_x1 + max(16, (pint.x2 - pint.x1) // 8)
    bar_h = max(4, letter // 5)
    bar_y = center - bar_h // 2
    harp_y2 = g_top
    harp_y1 = max(pint.foam_top + 2, harp_y2 - letter)
    left = pint.x1 + inset
    right = pint.x2 - inset
    return [
        Detection(
            CLASS_GLASS,
            _CONFIDENCE,
            _box(pint.x1, pint.foam_top, pint.x2, pint.beer_bottom),
        ),
        Detection(CLASS_BEER, _CONFIDENCE, _box(left, pint.seam, right, pint.beer_bottom)),
        Detection(CLASS_FOAM, _CONFIDENCE, _box(left, pint.foam_top, right, pint.seam)),
        Detection(CLASS_RIM, _CONFIDENCE, _box(left, pint.foam_top, right, pint.foam_top + 4)),
        Detection(CLASS_G, _CONFIDENCE, _box(g_x1, g_top, g_x2, g_top + letter)),
        Detection(CLASS_BAR, _CONFIDENCE, _box(g_x1 + 2, bar_y, g_x2 - 2, bar_y + bar_h)),
        Detection(CLASS_WORDMARK, _CONFIDENCE, _box(g_x1, g_top, pint.x2 - inset, g_top + letter)),
        Detection(
            CLASS_HARP,
            _CONFIDENCE,
            _box(g_x1, harp_y1, g_x2, harp_y2 if harp_y2 > harp_y1 + 4 else harp_y1 + 8),
        ),
    ]
