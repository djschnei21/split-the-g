"""A photographed pint is the pale head against the black stout. No painted markers."""

import numpy as np

from app.config import HEURISTIC_MODEL_VERSION
from app.detector_heuristic import HeuristicDetector
from app.pipeline import run_score_after, run_verify_before


def _pint(seam_row: int) -> np.ndarray:
    rgb = np.full((640, 480, 3), (92, 74, 58), np.uint8)
    rgb[120:seam_row, 180:320] = (214, 196, 150)
    rgb[seam_row:560, 170:330] = (12, 10, 9)
    return rgb


def test_contrast_pint_verifies_and_scores_the_seam() -> None:
    detector = HeuristicDetector()
    full = _pint(210)
    before = run_verify_before(full, detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
    assert before.verified is True
    assert before.glassTop is not None
    assert before.glassBottom is not None
    assert before.suggestedY is not None
    assert before.glassTop < before.suggestedY < before.glassBottom
    span = before.glassBottom - before.glassTop
    glass_t = (before.suggestedY - before.glassTop) / span

    def seam_fraction(image: np.ndarray) -> tuple[float, float]:
        scored = run_score_after(image, detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
        glass = scored.geometry.glassBox
        detected = scored.geometry.detectedY
        assert glass.y1 < detected < glass.y2
        return detected, (detected - glass.y1) / (glass.y2 - glass.y1)

    full_y, full_t = seam_fraction(full)
    drank_y, drank_t = seam_fraction(_pint(360))
    assert drank_t - full_t > 0.15
    assert abs(drank_y - full_y) > 0.05
    # The saved mark is a fraction of this glass. Shifting the photo must not move it.
    assert 0 < glass_t < 1

    shifted = np.full_like(full, (92, 74, 58))
    shifted[40:, :] = full[:-40, :]
    shifted_y, shifted_t = seam_fraction(shifted)
    assert abs(shifted_y - full_y) > 0.02
    assert abs(shifted_t - full_t) < 0.04


def test_flat_photo_is_not_a_pint() -> None:
    detector = HeuristicDetector()
    flat = np.full((480, 360, 3), (140, 140, 140), np.uint8)
    assert detector.detect_landmarks(flat) == []
