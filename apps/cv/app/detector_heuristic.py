"""Synthetic markers, and photographed pints read from the stout."""

from __future__ import annotations

import numpy as np

from app.detector_base import (
    CLASS_BEER,
    CLASS_FOAM,
    CLASS_GLASS,
    CLASS_SPLIT,
    Box,
    Detection,
)

COLOR_TOLERANCE = 16
MIN_PIXELS = 20
MARKER_CONFIDENCE = 0.93
LINE_STEP_MIN = 25.0

# Flat RGB markers. Pairs stay farther apart than 2 * COLOR_TOLERANCE.
MARKER_COLORS: dict[int, tuple[int, int, int]] = {
    CLASS_GLASS: (0, 160, 70),
    8: (255, 0, 144),
    CLASS_FOAM: (252, 250, 242),
    CLASS_BEER: (70, 48, 32),
    3: (200, 160, 20),
    4: (20, 70, 210),
    5: (40, 210, 210),
    6: (16, 16, 16),
    7: (180, 30, 60),
}
ALT_FOAM = (190, 190, 100)
ALT_BEER = (100, 190, 190)
BACKGROUND = (118, 126, 134)


def _mask(rgb: np.ndarray, color: tuple[int, int, int]) -> np.ndarray:
    diff = np.abs(rgb.astype(np.int16) - np.array(color, dtype=np.int16))
    return np.all(diff <= COLOR_TOLERANCE, axis=2)


def painted_glass(rgb: np.ndarray) -> bool:
    return bool(_mask(rgb, MARKER_COLORS[CLASS_GLASS]).any())


def _bbox(mask: np.ndarray) -> tuple[Box, int] | None:
    ys, xs = np.nonzero(mask)
    if xs.size < MIN_PIXELS:
        return None
    box = Box(float(xs.min()), float(ys.min()), float(xs.max()) + 1, float(ys.max()) + 1)
    return box, int(xs.size)


class HeuristicDetector:
    """Color ranges for landmarks, and the strongest light-to-dark step for the seam."""

    def detect_landmarks(self, rgb: np.ndarray) -> list[Detection]:
        glass = _bbox(_mask(rgb, MARKER_COLORS[CLASS_GLASS]))
        if glass is None:
            from app.detector_photo import landmarks_for_pint, read_contrast_pint

            pint = read_contrast_pint(rgb)
            return [] if pint is None else landmarks_for_pint(pint)
        found: list[Detection] = []
        glass_box, _count = glass
        found.append(Detection(CLASS_GLASS, MARKER_CONFIDENCE, glass_box))

        foam = self._foam_band(rgb, glass_box)
        if foam is not None:
            found.append(Detection(CLASS_FOAM, MARKER_CONFIDENCE, foam))
        beer_mask = _mask(rgb, MARKER_COLORS[CLASS_BEER]) | _mask(rgb, ALT_BEER)
        beer = _bbox(beer_mask)
        if beer is not None:
            found.append(Detection(CLASS_BEER, MARKER_CONFIDENCE, beer[0]))
        for class_id, color in MARKER_COLORS.items():
            if class_id in (CLASS_GLASS, CLASS_FOAM, CLASS_BEER):
                continue
            hit = _bbox(_mask(rgb, color))
            if hit is not None:
                found.append(Detection(class_id, MARKER_CONFIDENCE, hit[0]))
        return found

    def _foam_band(self, rgb: np.ndarray, glass: Box) -> Box | None:
        mask = _mask(rgb, MARKER_COLORS[CLASS_FOAM]) | _mask(rgb, ALT_FOAM)
        x1 = max(0, int(glass.x1))
        x2 = min(mask.shape[1], int(glass.x2))
        if x2 - x1 < 2:
            return None
        rows = mask[:, x1:x2].mean(axis=1) >= 0.35
        start: int | None = None
        end = 0
        for index, flag in enumerate(rows):
            if flag and start is None:
                start = index
            elif not flag and start is not None:
                end = index
                break
        else:
            if start is None:
                return None
            end = len(rows)
        if start is None:
            return None
        band = np.zeros_like(mask)
        band[start:end, x1:x2] = mask[start:end, x1:x2]
        hit = _bbox(band)
        if hit is None:
            return None
        return hit[0]

    def detect_line(self, crop_rgb: np.ndarray) -> list[Detection]:
        plane = (
            0.299 * crop_rgb[:, :, 0]
            + 0.587 * crop_rgb[:, :, 1]
            + 0.114 * crop_rgb[:, :, 2]
        ).astype(np.float64)
        height, width = plane.shape
        if height < 3 or width < 3:
            return []
        left = max(1, width // 4)
        right = min(width - 1, (3 * width) // 4)
        if right - left < 2:
            return []
        rows = plane[:, left:right].mean(axis=1)
        steps = rows[:-1] - rows[1:]
        index = int(np.argmax(steps))
        strength = float(steps[index])
        top = float(index + 1)
        if strength < LINE_STEP_MIN or not (0 < top < height):
            return []
        return [
            Detection(
                CLASS_SPLIT,
                0.9,
                Box(1.0, top, float(width - 1), float(height - 1)),
            )
        ]
