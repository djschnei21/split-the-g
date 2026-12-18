"""Runtime settings. Heuristic is the photo reader; production must use ONNX."""

from __future__ import annotations

import os
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Literal

# Matches packages/shared HEURISTIC_MODEL_VERSION and cv-contract.json.
HEURISTIC_MODEL_VERSION = "heuristic-dev"
NOT_READY_VERSION = "not-ready"

ADMISSION_LIMIT = 24
INFERENCE_LIMIT = 2

MAX_IMAGE_BYTES = 2_097_152
MAX_EDGE_PX = 1280
MAX_PIXELS = 1_638_400

MIN_LUMA = 22.0
MIN_LAPLACIAN = 35.0
MIN_CONFIDENCE = 0.55
MIN_LINE_CONFIDENCE = 0.50
MIN_BADGE_CONFIDENCE = 0.50
MIN_GLASS_HEIGHT_FRACTION = 0.40
MIN_G_HEIGHT_PX = 24.0
FULL_HEAD_MIN = 0.01
# A poured Guinness head is often a quarter of the glass. The synthetic low pint is
# still past this (its head is most of the bowl), so that fixture stays a retake.
FULL_HEAD_MAX = 0.40
FULL_RIM_TOLERANCE = 0.04
FULL_FOAM_SEAM_TOLERANCE = 0.04
FULL_G_CLEARANCE = 0.35
LINE_SEAM_WINDOW = 0.75
CROP_X_G = 1.5
CROP_Y_G = 1.0

VARIANTS = ("g_crossbar", "bottom_of_harp", "top_of_guinness")
BackendName = Literal["heuristic", "onnx"]
# Temporary friends-only staging. Only "1" or "true" (any case) opts in.
STAGING_FLAG = "CV_ALLOW_HEURISTIC_STAGING"


def explicit_opt_in(raw: str | None) -> bool:
    if raw is None:
        return False
    return raw.strip().lower() in {"1", "true"}


@dataclass(frozen=True)
class Settings:
    backend: BackendName | None
    production: bool
    model_dir: Path
    ready: bool
    model_version: str
    allow_heuristic_staging: bool = False


def load_settings() -> Settings:
    raw = os.environ.get("CV_BACKEND", "heuristic").strip().lower()
    production = os.environ.get("NODE_ENV", "").strip().lower() == "production"
    model_dir = Path(os.environ.get("MODEL_DIR", "models"))
    backend: BackendName | None = raw if raw in ("heuristic", "onnx") else None
    return Settings(
        backend=backend,
        production=production,
        model_dir=model_dir,
        ready=False,
        model_version=NOT_READY_VERSION,
        allow_heuristic_staging=explicit_opt_in(os.environ.get(STAGING_FLAG)),
    )


def prepare(settings: Settings) -> tuple[Settings, object | None]:
    """Return readiness plus a detector. Never substitutes heuristic for missing weights."""
    if settings.backend is None:
        return replace(settings, ready=False, model_version=NOT_READY_VERSION), None
    if settings.backend == "heuristic":
        if settings.production and not settings.allow_heuristic_staging:
            return replace(settings, ready=False, model_version=NOT_READY_VERSION), None
        from app.detector_heuristic import HeuristicDetector

        return (
            replace(settings, ready=True, model_version=HEURISTIC_MODEL_VERSION),
            HeuristicDetector(),
        )
    from app.detector_onnx import OnnxDetector

    try:
        detector = OnnxDetector.load(settings.model_dir)
    except Exception:
        return replace(settings, ready=False, model_version=NOT_READY_VERSION), None
    return replace(settings, ready=True, model_version=detector.model_version), detector
