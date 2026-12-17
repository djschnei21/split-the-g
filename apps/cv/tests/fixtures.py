"""In-memory pints and detector doubles. Nothing here touches the filesystem."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image
from starlette.requests import Request

from app.config import HEURISTIC_MODEL_VERSION, Settings
from app.detector_base import Box, Detection
from app.detector_heuristic import ALT_BEER, ALT_FOAM, BACKGROUND, MARKER_COLORS

WIDTH = 320
HEIGHT = 640


def ready_settings() -> Settings:
    return Settings(
        backend="heuristic",
        production=False,
        model_dir=Path("models"),
        ready=True,
        model_version=HEURISTIC_MODEL_VERSION,
    )


def encode_jpeg(rgb: np.ndarray) -> bytes:
    buffer = BytesIO()
    Image.fromarray(rgb, mode="RGB").save(buffer, format="JPEG", quality=95, subsampling=0)
    return buffer.getvalue()


def _paint(image: np.ndarray, box: tuple[int, int, int, int], color: tuple[int, int, int]) -> None:
    x1, y1, x2, y2 = box
    image[y1:y2, x1:x2] = color


def render_pint(
    profile: str = "full",
    *,
    badge: bool = False,
    lacing: bool = False,
    dim: bool = False,
    omit: frozenset[str] = frozenset(),
) -> np.ndarray:
    """Stylized pint. `low` keeps the beer surface above the G and still fails fullness."""
    image = np.empty((HEIGHT, WIDTH, 3), dtype=np.int16)
    image[:] = BACKGROUND
    _paint(image, (36, 36, 284, 600), MARKER_COLORS[0])
    if profile == "low":
        # Thick head, but the beer surface is still above the G.
        seam = 400
        foam = (44, 66, 276, seam)
        beer = (44, seam, 276, 580)
        # Keep the harp above the seam crop so the foam-to-beer step stays visible.
        harp = (155, 280, 215, 340)
        word = (140, 430, 220, 460)
        g_box = (150, 420, 210, 470)
        bar = (160, 436, 200, 452)
    elif profile == "wide":
        seam = 280
        foam = (44, 66, 276, seam)
        beer = (44, seam, 276, 580)
        harp = (48, 66, 90, 78)
        word = (50, 96, 120, 124)
        g_box = (48, 80, 108, 130)
        bar = (58, 96, 98, 112)
    else:
        seam = 130
        foam = (44, 66, 276, seam)
        beer = (44, seam, 276, 580)
        harp = (155, 360, 215, 420)
        word = (130, 440, 230, 475)
        g_box = (150, 430, 210, 480)
        bar = (160, 448, 200, 464)
    if profile == "uncertain":
        foam_color = ALT_FOAM
        beer_color = ALT_BEER
    else:
        foam_color = MARKER_COLORS[2]
        beer_color = MARKER_COLORS[1]
    if "foam" not in omit:
        _paint(image, foam, foam_color)
    if "beer" not in omit:
        _paint(image, beer, beer_color)
    if "rim" not in omit:
        _paint(image, (44, 50, 276, 66), MARKER_COLORS[8])
    if "harp" not in omit:
        _paint(image, harp, MARKER_COLORS[4])
    if "wordmark" not in omit:
        _paint(image, word, MARKER_COLORS[7])
    if "g" not in omit:
        _paint(image, g_box, MARKER_COLORS[3])
    if "bar" not in omit:
        _paint(image, bar, MARKER_COLORS[6])
    if badge and "badge" not in omit:
        _paint(image, (220, 80, 250, 110), MARKER_COLORS[5])
    if lacing:
        _paint(image, (180, 250, 210, 270), MARKER_COLORS[2])
    if not dim:
        yy, xx = np.indices((HEIGHT, WIDTH))
        image += np.where((yy + xx) % 2 == 0, 4, -4)[..., None]
    array = np.clip(image, 0, 255).astype(np.uint8)
    if dim:
        array = np.clip(array.astype(np.float32) * 0.05, 0, 255).astype(np.uint8)
    return array


def flat_image(value: int) -> np.ndarray:
    return np.full((HEIGHT, WIDTH, 3), value, dtype=np.uint8)


def det(
    class_id: int,
    box: tuple[float, float, float, float],
    confidence: float = 0.93,
) -> Detection:
    x1, y1, x2, y2 = box
    return Detection(class_id, confidence, Box(x1, y1, x2, y2))


def standard_landmarks(
    *,
    confidence: float = 0.93,
    drop: frozenset[str] = frozenset(),
    badge: bool = False,
    beer_y1: float = 130,
    g_box: tuple[float, float, float, float] = (150, 430, 210, 480),
    bar: tuple[float, float, float, float] = (160, 448, 200, 464),
    harp: tuple[float, float, float, float] = (155, 360, 215, 420),
    word: tuple[float, float, float, float] = (130, 440, 230, 475),
) -> list[Detection]:
    foam_y2 = beer_y1
    items = {
        "glass": det(0, (36, 36, 284, 600), confidence),
        "beer": det(1, (44, beer_y1, 276, 580), confidence),
        "foam": det(2, (44, 66, 276, foam_y2), confidence),
        "g": det(3, g_box, confidence),
        "harp": det(4, harp, confidence),
        "bar": det(6, bar, confidence),
        "wordmark": det(7, word, confidence),
        "rim": det(8, (44, 50, 276, 66), confidence),
    }
    if badge:
        items["badge"] = det(5, (220, 80, 250, 110), 0.8)
    return [item for name, item in items.items() if name not in drop]


class ScriptedDetector:
    def __init__(self, landmarks: list[Detection], line: str = "center") -> None:
        self.landmarks = landmarks
        self.line = line
        self.calls = 0

    def detect_landmarks(self, rgb: np.ndarray) -> list[Detection]:
        self.calls += 1
        return list(self.landmarks)

    def detect_line(self, crop_rgb: np.ndarray) -> list[Detection]:
        height, width = crop_rgb.shape[:2]
        if self.line == "none":
            return []
        if self.line == "low":
            return [det(0, (1, height / 2, width - 1, height - 1), 0.49)]
        if self.line == "edge":
            return [det(0, (1, 0, width - 1, height - 1), 0.9)]
        if self.line == "double":
            return [
                det(0, (1, height / 2, width - 1, height - 1), 0.9),
                det(0, (1, height / 2 + 1, width - 1, height - 1), 0.8),
            ]
        y1 = height / 2
        return [det(0, (1, y1, width - 1, max(y1 + 1, height - 1)), 0.92)]


def make_request(app: object, body: bytes, headers: dict[str, str]) -> Request:
    raw = [(key.lower().encode(), value.encode()) for key, value in headers.items()]
    sent = False

    async def receive() -> dict[str, object]:
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": body, "more_body": False}

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/v1/verify-before",
        "raw_path": b"/v1/verify-before",
        "query_string": b"",
        "headers": raw,
        "client": ("127.0.0.1", 1234),
        "server": ("127.0.0.1", 8001),
        "app": app,
    }
    return Request(scope, receive)
