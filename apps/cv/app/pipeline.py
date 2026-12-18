"""Before and after geometry. This module does not compute a score."""

from __future__ import annotations

import math

import numpy as np

from app.config import (
    CROP_X_G,
    CROP_Y_G,
    FULL_FOAM_SEAM_TOLERANCE,
    FULL_G_CLEARANCE,
    FULL_HEAD_MAX,
    FULL_HEAD_MIN,
    FULL_RIM_TOLERANCE,
    LINE_SEAM_WINDOW,
    MIN_BADGE_CONFIDENCE,
    MIN_CONFIDENCE,
    MIN_G_HEIGHT_PX,
    MIN_GLASS_HEIGHT_FRACTION,
    MIN_LAPLACIAN,
    MIN_LINE_CONFIDENCE,
    MIN_LUMA,
)
from app.detector_base import (
    CLASS_BADGE,
    CLASS_BAR,
    CLASS_BEER,
    CLASS_FOAM,
    CLASS_G,
    CLASS_GLASS,
    CLASS_HARP,
    CLASS_RIM,
    CLASS_WORDMARK,
    TARGET_CLASS,
    Box,
    Detection,
    DetectorBackend,
)
from app.detector_heuristic import HeuristicDetector, painted_glass
from app.detector_photo import ContrastPint, read_contrast_pint
from app.errors import CvError
from app.image_io import laplacian_variance, mean_luma
from app.schemas import AfterOk, BeforeOk, CvGeometry, NormBox, PhotoGeometry

_EDGE_PX = 1.0


def _center(box: Box) -> tuple[float, float]:
    return (box.x1 + box.x2) / 2, (box.y1 + box.y2) / 2


def _inside(inner: Box, outer: Box) -> bool:
    return (
        inner.x1 >= outer.x1
        and inner.y1 >= outer.y1
        and inner.x2 <= outer.x2
        and inner.y2 <= outer.y2
    )


def _require(dets: list[Detection], class_id: int, minimum: float, missing: str) -> Detection:
    same = [det for det in dets if det.class_id == class_id]
    finite = all(math.isfinite(det.confidence) and 0 <= det.confidence <= 1 for det in same)
    if not finite:
        raise CvError(503, "CV_UNAVAILABLE")
    strong = [det for det in same if det.confidence >= minimum]
    if len(strong) > 1:
        raise CvError(422, "LOW_CONFIDENCE")
    if len(strong) == 1:
        return strong[0]
    if same:
        raise CvError(422, "LOW_CONFIDENCE")
    raise CvError(422, missing)


def _optional(dets: list[Detection], class_id: int, minimum: float, glass: Box) -> Detection | None:
    same = [det for det in dets if det.class_id == class_id and det.confidence >= minimum]
    if len(same) > 1:
        raise CvError(422, "LOW_CONFIDENCE")
    if len(same) == 1 and _inside(same[0].box, glass):
        return same[0]
    return None


def _framed(box: Box, width: int, height: int) -> bool:
    return (
        box.x1 >= _EDGE_PX
        and box.y1 >= _EDGE_PX
        and box.x2 <= width - _EDGE_PX
        and box.y2 <= height - _EDGE_PX
    )


def _norm(det: Detection | None, width: int, height: int) -> NormBox | None:
    if det is None:
        return None
    box = det.box
    return NormBox(
        x1=box.x1 / width,
        y1=box.y1 / height,
        x2=box.x2 / width,
        y2=box.y2 / height,
        confidence=float(det.confidence),
    )


def _quality(rgb: np.ndarray, glass: Box) -> None:
    height, width = rgb.shape[:2]
    y1 = max(0, int(math.floor(glass.y1)))
    x1 = max(0, int(math.floor(glass.x1)))
    y2 = min(height, int(math.ceil(glass.y2)))
    x2 = min(width, int(math.ceil(glass.x2)))
    crop = rgb[y1:y2, x1:x2]
    if crop.size == 0 or mean_luma(crop) < MIN_LUMA:
        raise CvError(422, "TOO_DARK")
    if laplacian_variance(crop) < MIN_LAPLACIAN:
        raise CvError(422, "TOO_BLURRY")


def _select(
    rgb: np.ndarray,
    dets: list[Detection],
    variant: str,
    *,
    before: bool,
) -> dict[str, Detection]:
    height, width = rgb.shape[:2]
    if mean_luma(rgb) < MIN_LUMA:
        raise CvError(422, "TOO_DARK")
    glass = _require(dets, CLASS_GLASS, MIN_CONFIDENCE, "LOGO_NOT_FOUND")
    gh = glass.box.y2 - glass.box.y1
    if not _framed(glass.box, width, height) or gh < MIN_GLASS_HEIGHT_FRACTION * height:
        raise CvError(422, "LOW_CONFIDENCE")
    _quality(rgb, glass.box)

    beer_missing = "FULLNESS_UNCERTAIN" if before else "LOW_CONFIDENCE"
    foam_missing = "FULLNESS_UNCERTAIN" if before else "LOW_CONFIDENCE"
    beer = _require(dets, CLASS_BEER, MIN_CONFIDENCE, beer_missing)
    foam = _require(dets, CLASS_FOAM, MIN_CONFIDENCE, foam_missing)
    g_mark = _require(dets, CLASS_G, MIN_CONFIDENCE, "LOGO_NOT_FOUND")
    if not _inside(g_mark.box, glass.box) or (g_mark.box.y2 - g_mark.box.y1) < MIN_G_HEIGHT_PX:
        raise CvError(422, "LOW_CONFIDENCE")
    if not _inside(beer.box, glass.box) or not _inside(foam.box, glass.box):
        raise CvError(422, "LOW_CONFIDENCE")

    target_id = TARGET_CLASS[variant]
    if variant == "bottom_of_harp":
        target = _require(dets, target_id, MIN_CONFIDENCE, "HARP_NOT_FOUND")
    else:
        target = _require(dets, target_id, MIN_CONFIDENCE, "LOW_CONFIDENCE")
    if not _inside(target.box, glass.box):
        raise CvError(422, "LOW_CONFIDENCE")
    _check_target(variant, target, g_mark)

    rim: Detection | None = None
    if before:
        rim = _require(dets, CLASS_RIM, MIN_CONFIDENCE, "FULLNESS_UNCERTAIN")
        if not _inside(rim.box, glass.box):
            raise CvError(422, "FULLNESS_UNCERTAIN")
        _fullness(glass, rim, foam, beer, g_mark)

    selected = {"glass": glass, "beer": beer, "foam": foam, "g": g_mark, "target": target}
    if rim is not None:
        selected["rim"] = rim
    return selected


def _check_target(variant: str, target: Detection, g_mark: Detection) -> None:
    if variant == "g_crossbar":
        cx, cy = _center(target.box)
        g = g_mark.box
        if not (g.x1 <= cx <= g.x2 and g.y1 <= cy <= g.y2):
            raise CvError(422, "LOW_CONFIDENCE")
    elif variant == "bottom_of_harp":
        if target.box.y2 > g_mark.box.y1:
            raise CvError(422, "LOW_CONFIDENCE")
    else:
        cx, cy = _center(g_mark.box)
        box = target.box
        if not (box.x1 <= cx <= box.x2 and box.y1 <= cy <= box.y2):
            raise CvError(422, "LOW_CONFIDENCE")


def _fullness(
    glass: Detection,
    rim: Detection,
    foam: Detection,
    beer: Detection,
    g_mark: Detection,
) -> None:
    height = glass.box.y2 - glass.box.y1
    g_height = g_mark.box.y2 - g_mark.box.y1
    if height <= 0 or g_height <= 0:
        raise CvError(422, "LOW_CONFIDENCE")
    rim_y = (rim.box.y1 + rim.box.y2) / 2
    top = foam.box.y1
    seam = beer.box.y1
    head = seam - top
    clearly_low = (
        head > FULL_HEAD_MAX * height
        or (top - rim_y) > FULL_RIM_TOLERANCE * height
        or seam > g_mark.box.y1 - FULL_G_CLEARANCE * g_height
    )
    unclear = (
        head < FULL_HEAD_MIN * height
        or abs(foam.box.y2 - seam) > FULL_FOAM_SEAM_TOLERANCE * height
        or (rim_y - top) > FULL_RIM_TOLERANCE * height
    )
    if clearly_low:
        raise CvError(422, "PINT_NOT_FULL")
    if unclear:
        raise CvError(422, "FULLNESS_UNCERTAIN")


def _crop(
    glass: Box,
    landmark: Box,
    seam_y: float,
    g_height: float,
    width: int,
    height: int,
) -> tuple[int, int, int, int]:
    cx, _cy = _center(landmark)
    x1 = math.floor(cx - CROP_X_G * g_height)
    x2 = math.ceil(cx + CROP_X_G * g_height)
    y1 = math.floor(seam_y - CROP_Y_G * g_height)
    y2 = math.ceil(seam_y + CROP_Y_G * g_height)
    x1 = max(int(x1), int(math.floor(glass.x1)), 0)
    y1 = max(int(y1), int(math.floor(glass.y1)), 0)
    x2 = min(int(x2), int(math.ceil(glass.x2)), width)
    y2 = min(int(y2), int(math.ceil(glass.y2)), height)
    if x2 - x1 < 2 or y2 - y1 < 2:
        raise CvError(422, "LINE_UNCERTAIN")
    return x1, y1, x2, y2


def _line(
    dets: list[Detection],
    crop: tuple[int, int, int, int],
    landmark: Box,
    seam_y: float,
    g_height: float,
) -> Detection:
    x1, y1, x2, y2 = crop
    strong = [
        det
        for det in dets
        if (
            det.class_id == 0
            and math.isfinite(det.confidence)
            and det.confidence >= MIN_LINE_CONFIDENCE
        )
    ]
    if len(strong) != 1:
        raise CvError(422, "LINE_UNCERTAIN")
    line = strong[0]
    crop_h = y2 - y1
    if not (0 < line.box.y1 < crop_h):
        raise CvError(422, "LINE_UNCERTAIN")
    abs_top = y1 + line.box.y1
    abs_x1 = x1 + line.box.x1
    abs_x2 = x1 + line.box.x2
    mark_x, _mark_y = _center(landmark)
    if not (abs_x1 <= mark_x <= abs_x2):
        raise CvError(422, "LINE_UNCERTAIN")
    if abs(abs_top - seam_y) > LINE_SEAM_WINDOW * g_height:
        raise CvError(422, "LINE_UNCERTAIN")
    return Detection(0, line.confidence, Box(abs_x1, abs_top, abs_x2, y1 + line.box.y2))


def _geometry(
    selected: dict[str, Detection],
    dets: list[Detection],
    detected_y: float,
    width: int,
    height: int,
) -> CvGeometry:
    glass = selected["glass"]
    boxes = {
        CLASS_BAR: _optional(dets, CLASS_BAR, MIN_CONFIDENCE, glass.box),
        CLASS_HARP: _optional(dets, CLASS_HARP, MIN_CONFIDENCE, glass.box),
        CLASS_WORDMARK: _optional(dets, CLASS_WORDMARK, MIN_CONFIDENCE, glass.box),
    }
    # The chosen target is required even if the optional pass would drop it.
    target = selected["target"]
    boxes[target.class_id] = target
    return CvGeometry(
        glassBox=_norm(glass, width, height),
        gBox=_norm(selected["g"], width, height),
        barBox=_norm(boxes.get(6), width, height),
        harpBox=_norm(boxes.get(CLASS_HARP), width, height),
        wordmarkBox=_norm(boxes.get(CLASS_WORDMARK), width, height),
        detectedY=detected_y,
    )


def _badge(dets: list[Detection], glass: Box) -> bool:
    return any(
        det.class_id == CLASS_BADGE
        and det.confidence >= MIN_BADGE_CONFIDENCE
        and _inside(det.box, glass)
        for det in dets
    )


def _photo(rgb: np.ndarray, detector: DetectorBackend) -> ContrastPint | None:
    if not isinstance(detector, HeuristicDetector) or painted_glass(rgb):
        return None
    try:
        pint = read_contrast_pint(rgb)
    except CvError as exc:
        if laplacian_variance(rgb) < MIN_LAPLACIAN:
            raise CvError(422, "TOO_BLURRY") from exc
        raise
    box = Box(pint.x1, pint.rim, pint.x2, pint.beer_bottom)
    if box.y2 - box.y1 < MIN_GLASS_HEIGHT_FRACTION * rgb.shape[0]:
        raise CvError(422, "LOW_CONFIDENCE")
    _quality(rgb, box)
    return pint


def run_verify_before(
    rgb: np.ndarray,
    detector: DetectorBackend,
    variant: str,
    model_version: str,
) -> BeforeOk:
    if mean_luma(rgb) < MIN_LUMA:
        raise CvError(422, "TOO_DARK")
    pint = _photo(rgb, detector)
    if pint:
        height = rgb.shape[0]
        span = pint.beer_bottom - pint.rim
        seam_t = (pint.seam - pint.rim) / span
        if seam_t > FULL_HEAD_MAX or (pint.mark and pint.mark.top <= pint.seam):
            raise CvError(422, "PINT_NOT_FULL")
        if seam_t < FULL_HEAD_MIN:
            raise CvError(422, "FULLNESS_UNCERTAIN")
        # A starting handle for manual placement is not a detected crossbar.
        suggested = pint.rim + 0.46 * span
        snapped = pint.mark is not None and variant == "g_crossbar"
        if pint.mark and variant != "bottom_of_harp":
            suggested = pint.mark.bar if snapped else pint.mark.top
        return BeforeOk(
            ok=True, verified=True, isGuinness00=False, confidence=0.9,
            modelVersion=model_version, glassTop=pint.rim / height,
            glassBottom=pint.beer_bottom / height, suggestedY=suggested / height,
            seamT=seam_t, snapped=snapped,
            letterT=pint.mark.height / span if pint.mark else None,
        )
    dets = list(detector.detect_landmarks(rgb))
    selected = _select(rgb, dets, variant, before=True)
    confidences = [
        selected["glass"].confidence,
        selected["beer"].confidence,
        selected["foam"].confidence,
        selected["g"].confidence,
        selected["target"].confidence,
        selected["rim"].confidence,
    ]
    height, width = rgb.shape[:2]
    glass = selected["glass"].box
    target = selected["target"].box
    span = glass.y2 - glass.y1
    placed: dict[str, float | bool] = {}
    if not painted_glass(rgb):
        placed = {
            "glassTop": glass.y1 / height,
            "glassBottom": glass.y2 / height,
            "suggestedY": (target.y2 if variant == "bottom_of_harp" else target.y1) / height,
            "snapped": variant == "g_crossbar",
            "letterT": (selected["g"].box.y2 - selected["g"].box.y1) / span,
        }
    return BeforeOk(
        ok=True,
        verified=True,
        isGuinness00=_badge(dets, selected["glass"].box),
        confidence=min(confidences),
        modelVersion=model_version,
        seamT=(selected["beer"].box.y1 - glass.y1) / span,
        **placed,
    )


def run_score_after(
    rgb: np.ndarray,
    detector: DetectorBackend,
    variant: str,
    model_version: str,
) -> AfterOk:
    height, width = rgb.shape[:2]
    if mean_luma(rgb) < MIN_LUMA:
        raise CvError(422, "TOO_DARK")
    pint = _photo(rgb, detector)
    if pint:
        glass = NormBox(
            x1=pint.x1 / width, x2=pint.x2 / width,
            y1=pint.rim / height, y2=pint.beer_bottom / height, confidence=0.9,
        )
        return AfterOk(
            ok=True, confidence=0.9, modelVersion=model_version,
            geometry=PhotoGeometry(
                glassBox=glass, detectedY=pint.seam / height,
                barY=pint.mark.bar / height if pint.mark else None,
            ),
        )
    dets = list(detector.detect_landmarks(rgb))
    selected = _select(rgb, dets, variant, before=False)
    g_height = selected["g"].box.y2 - selected["g"].box.y1
    seam = selected["beer"].box.y1
    crop = _crop(selected["glass"].box, selected["target"].box, seam, g_height, width, height)
    x1, y1, x2, y2 = crop
    hits = list(detector.detect_line(rgb[y1:y2, x1:x2]))
    line = _line(hits, crop, selected["target"].box, seam, g_height)
    detected_y = line.box.y1 / height
    line_confidence = line.confidence
    geometry = _geometry(selected, dets, detected_y, width, height)
    confidences = [
        selected["glass"].confidence,
        selected["beer"].confidence,
        selected["foam"].confidence,
        selected["g"].confidence,
        selected["target"].confidence,
        line_confidence,
    ]
    return AfterOk(
        ok=True,
        geometry=geometry,
        confidence=min(confidences),
        modelVersion=model_version,
    )
