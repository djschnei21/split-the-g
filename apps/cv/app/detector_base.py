"""Detector protocol. Coordinates are pixels of the image passed into that call."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

import numpy as np

CLASS_GLASS = 0
CLASS_BEER = 1
CLASS_FOAM = 2
CLASS_G = 3
CLASS_HARP = 4
CLASS_BADGE = 5
CLASS_BAR = 6
CLASS_WORDMARK = 7
CLASS_RIM = 8
CLASS_SPLIT = 0

STAGE1_CLASS_NAMES = (
    "glass",
    "beer",
    "foam",
    "G",
    "harp",
    "guinness_00_badge",
    "g_bar",
    "wordmark",
    "rim",
)
STAGE2_CLASS_NAMES = ("split_line_fill",)
TARGET_CLASS = {
    "g_crossbar": CLASS_BAR,
    "bottom_of_harp": CLASS_HARP,
    "top_of_guinness": CLASS_WORDMARK,
}


@dataclass(frozen=True)
class Box:
    x1: float
    y1: float
    x2: float
    y2: float


@dataclass(frozen=True)
class Detection:
    class_id: int
    confidence: float
    box: Box


class DetectorBackend(Protocol):
    def detect_landmarks(self, rgb: np.ndarray) -> list[Detection]:
        """Stage-1 hits in full-frame pixels."""

    def detect_line(self, crop_rgb: np.ndarray) -> list[Detection]:
        """Stage-2 hits in crop pixels. Class 0 is the stout-foam fill."""
