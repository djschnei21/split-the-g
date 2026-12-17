"""A photographed pint is the pale head against the black stout. No painted markers."""

import numpy as np
import pytest

from app.config import HEURISTIC_MODEL_VERSION
from app.detector_heuristic import HeuristicDetector
from app.errors import CvError
from app.image_io import decode_rgb
from app.pipeline import run_score_after, run_verify_before
from tests.fixtures import encode_jpeg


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
    assert before.snapped is False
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


@pytest.mark.parametrize("ink", [(180, 131, 60), (238, 237, 232)])
@pytest.mark.parametrize("top", [245, 285, 330, 361])
def test_crossbar_top_not_center_or_fixed_fraction(top, ink) -> None:
    rgb = _pint(210)
    # An open G and a row of separated strokes, printed against dark stout.
    g = rgb[top : top + 36, 194:218]
    g[:, :4] = g[:4] = g[-4:] = g[:10, -4:] = g[19:, -4:] = g[19:23, 12:] = ink
    for x in range(222, 300, 9):
        rgb[top + 4 : top + 36, x : x + 4] = ink
    image = decode_rgb(encode_jpeg(rgb))
    before = run_verify_before(image, HeuristicDetector(), "g_crossbar", HEURISTIC_MODEL_VERSION)
    assert before.snapped
    assert abs(before.suggestedY * len(image) - (top + 19)) <= 1
    assert before.letterT == pytest.approx(36 / 440, abs=0.004)


@pytest.mark.parametrize("run", [run_verify_before, run_score_after])
def test_quality_is_required_on_both_shots_but_not_print(run) -> None:
    def check(image: np.ndarray):
        return run(image, HeuristicDetector(), "g_crossbar", HEURISTIC_MODEL_VERSION)

    tilted = _pint(210)
    for x in range(180, 320):
        tilted[120:300, x] = (12, 10, 9)
        tilted[120 : 210 + (x - 250) // 2, x] = (214, 196, 150)
    wide = _pint(210)
    wide[120:210, 50:375] = (214, 196, 150)
    wide[210:490, 50:375] = (12, 10, 9)
    wide[490:] = (92, 74, 58)
    for image, code in [
        (tilted, "BAD_ANGLE"),
        (wide, "BAD_ANGLE"),
        (np.full_like(tilted, 100), "TOO_BLURRY"),
        (np.zeros_like(tilted), "TOO_DARK"),
    ]:
        with pytest.raises(CvError, match=code):
            check(image)
    for slope in (-0.1, 0, 0.1):
        image = _pint(210)
        for x in range(180, 320):
            image[120:300, x] = (12, 10, 9)
            image[120 : 210 + round((x - 250) * slope), x] = (214, 196, 150)
        assert check(image).ok


@pytest.mark.parametrize("offset", [0, 7, 22])
def test_precision_under_translation_and_small_sips(offset) -> None:
    detector = HeuristicDetector()
    for row in [210, 213, 219, 265, 299, 310, 359, 391]:
        image = _pint(row)
        shifted = np.full_like(image, (92, 74, 58))
        shifted[offset:] = image[: len(image) - offset]
        scored = run_score_after(shifted, detector, "g_crossbar", HEURISTIC_MODEL_VERSION)
        assert abs(scored.geometry.detectedY * len(image) - (row + offset)) <= 1
