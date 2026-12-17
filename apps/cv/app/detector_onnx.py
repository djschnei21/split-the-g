"""YOLOv8-style letterbox, decode, and manifest checks. No weights are required for CI."""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from app.detector_base import STAGE1_CLASS_NAMES, STAGE2_CLASS_NAMES, Box, Detection
from app.errors import ContractError

_VERSION = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
FILL = 114
NMS_IOU = 0.45


@dataclass(frozen=True)
class LetterboxMeta:
    src_w: int
    src_h: int
    side: int
    rw: int
    rh: int
    pad_left: int
    pad_top: int


@dataclass(frozen=True)
class SessionView:
    input_name: str
    output_name: str
    input_type: str
    side: int


def _round(value: float) -> int:
    return int(math.floor(value + 0.5))


def letterbox(rgb: np.ndarray, side: int) -> tuple[np.ndarray, LetterboxMeta]:
    """Aspect-preserving bilinear resize, pad 114, NCHW float32 / 255."""
    src_h, src_w = int(rgb.shape[0]), int(rgb.shape[1])
    if src_w < 1 or src_h < 1 or side < 1:
        raise ContractError
    scale = min(side / src_w, side / src_h)
    rw = min(side, _round(src_w * scale))
    rh = min(side, _round(src_h * scale))
    rw = max(1, rw)
    rh = max(1, rh)
    pad_left = (side - rw) // 2
    pad_top = (side - rh) // 2
    resized = np.asarray(
        Image.fromarray(rgb, mode="RGB").resize((rw, rh), Image.Resampling.BILINEAR),
        dtype=np.uint8,
    )
    canvas = np.full((side, side, 3), FILL, dtype=np.uint8)
    canvas[pad_top : pad_top + rh, pad_left : pad_left + rw] = resized
    tensor = np.transpose(canvas.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]
    meta = LetterboxMeta(src_w, src_h, side, rw, rh, pad_left, pad_top)
    return np.ascontiguousarray(tensor), meta


def _iou(a: Box, b: Box) -> float:
    ix1 = max(a.x1, b.x1)
    iy1 = max(a.y1, b.y1)
    ix2 = min(a.x2, b.x2)
    iy2 = min(a.y2, b.y2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0:
        return 0.0
    union = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter
    if union <= 0:
        return 0.0
    return inter / union


def _to_source(x1: float, y1: float, x2: float, y2: float, meta: LetterboxMeta) -> Box | None:
    sx = meta.rw / meta.src_w
    sy = meta.rh / meta.src_h
    left = (x1 - meta.pad_left) / sx
    top = (y1 - meta.pad_top) / sy
    right = (x2 - meta.pad_left) / sx
    bottom = (y2 - meta.pad_top) / sy
    left = min(max(left, 0.0), float(meta.src_w))
    top = min(max(top, 0.0), float(meta.src_h))
    right = min(max(right, 0.0), float(meta.src_w))
    bottom = min(max(bottom, 0.0), float(meta.src_h))
    if right - left < 1e-3 or bottom - top < 1e-3:
        return None
    return Box(left, top, right, bottom)


def decode_detections(output: np.ndarray, meta: LetterboxMeta, num_classes: int) -> list[Detection]:
    """`[1, 4+C, N]` cx,cy,w,h then class probabilities. Highest class, then per-class NMS."""
    array = np.asarray(output)
    if array.ndim != 3 or array.shape[0] != 1 or array.shape[1] != 4 + num_classes:
        raise ContractError
    if not np.issubdtype(array.dtype, np.floating):
        raise ContractError
    preds = array[0]
    count = int(preds.shape[1])
    candidates: list[Detection] = []
    for index in range(count):
        cx, cy, width, height = (float(preds[i, index]) for i in range(4))
        probs = preds[4:, index].astype(np.float64, copy=False)
        if not np.isfinite(probs).all() or float(probs.min()) < 0 or float(probs.max()) > 1:
            raise ContractError
        if not all(math.isfinite(v) for v in (cx, cy, width, height)) or width <= 0 or height <= 0:
            raise ContractError
        class_id = int(np.argmax(probs))
        confidence = float(probs[class_id])
        box = _to_source(cx - width / 2, cy - height / 2, cx + width / 2, cy + height / 2, meta)
        if box is None:
            continue
        candidates.append(Detection(class_id, confidence, box))

    order = sorted(range(len(candidates)), key=lambda i: (-candidates[i].confidence, i))
    kept: list[Detection] = []
    for class_id in range(num_classes):
        selected: list[Detection] = []
        for index in order:
            det = candidates[index]
            if det.class_id != class_id:
                continue
            if all(_iou(det.box, prior.box) <= NMS_IOU for prior in selected):
                selected.append(det)
        kept.extend(selected)
    return kept


def validate_manifest(
    manifest: dict[str, object],
    files: dict[str, bytes],
    views: dict[str, SessionView],
) -> str:
    version = manifest.get("modelVersion")
    if not isinstance(version, str) or _VERSION.fullmatch(version) is None:
        raise ContractError
    stages = (
        ("stage1", "stage1_pint.onnx", 640, list(STAGE1_CLASS_NAMES)),
        ("stage2", "stage2_split_line.onnx", 320, list(STAGE2_CLASS_NAMES)),
    )
    for key, filename, side, classes in stages:
        stage = manifest.get(key)
        if not isinstance(stage, dict):
            raise ContractError
        name = stage.get("filename")
        if name != filename or "/" in filename or "\\" in str(name):
            raise ContractError
        if stage.get("sha256") != hashlib.sha256(files[filename]).hexdigest():
            raise ContractError
        if stage.get("side") != side or stage.get("classes") != classes:
            raise ContractError
        view = views.get(key)
        if view is None or view.side != side:
            raise ContractError
        if stage.get("inputName") != view.input_name or stage.get("outputName") != view.output_name:
            raise ContractError
        if view.input_type != "tensor(float)":
            raise ContractError
    return version


def _session_view(session: object, side: int) -> SessionView:
    inputs = session.get_inputs()
    outputs = session.get_outputs()
    if len(inputs) != 1 or len(outputs) != 1:
        raise ContractError
    return SessionView(inputs[0].name, outputs[0].name, inputs[0].type, side)


def _smoke(session: object, view: SessionView, num_classes: int) -> None:
    dummy = np.zeros((1, 3, view.side, view.side), dtype=np.float32)
    result = session.run(None, {view.input_name: dummy})
    output = np.asarray(result[0])
    if output.ndim != 3 or output.shape[0] != 1 or output.shape[1] != 4 + num_classes:
        raise ContractError


class OnnxDetector:
    def __init__(self, stage1: object, stage2: object, model_version: str) -> None:
        self._stage1 = stage1
        self._stage2 = stage2
        self._view1 = _session_view(stage1, 640)
        self._view2 = _session_view(stage2, 320)
        self.model_version = model_version

    @classmethod
    def load(cls, model_dir: Path) -> OnnxDetector:
        import onnxruntime as ort

        manifest_path = model_dir / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        files: dict[str, bytes] = {}
        sessions = {}
        views: dict[str, SessionView] = {}
        specs = (
            ("stage1", "stage1_pint.onnx", 640, 9),
            ("stage2", "stage2_split_line.onnx", 320, 1),
        )
        if not isinstance(manifest, dict):
            raise ContractError
        for key, filename, side, classes in specs:
            blob = (model_dir / filename).read_bytes()
            files[filename] = blob
            stage = manifest.get(key)
            digest = hashlib.sha256(blob).hexdigest()
            if not isinstance(stage, dict) or stage.get("sha256") != digest:
                raise ContractError
            session = ort.InferenceSession(blob, providers=["CPUExecutionProvider"])
            view = _session_view(session, side)
            views[key] = view
            sessions[key] = session
            _smoke(session, view, classes)
        version = validate_manifest(manifest, files, views)
        detector = cls(sessions["stage1"], sessions["stage2"], version)
        return detector

    def _run(
        self,
        session: object,
        view: SessionView,
        rgb: np.ndarray,
        num_classes: int,
    ) -> list[Detection]:
        tensor, meta = letterbox(rgb, view.side)
        if tensor.shape != (1, 3, view.side, view.side) or tensor.dtype != np.float32:
            raise ContractError
        result = session.run(None, {view.input_name: tensor})
        return decode_detections(np.asarray(result[0]), meta, num_classes)

    def detect_landmarks(self, rgb: np.ndarray) -> list[Detection]:
        return self._run(self._stage1, self._view1, rgb, len(STAGE1_CLASS_NAMES))

    def detect_line(self, crop_rgb: np.ndarray) -> list[Detection]:
        return self._run(self._stage2, self._view2, crop_rgb, len(STAGE2_CLASS_NAMES))
