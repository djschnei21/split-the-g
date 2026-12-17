import hashlib
import json
from pathlib import Path

import numpy as np
import pytest

from app.detector_base import STAGE1_CLASS_NAMES, STAGE2_CLASS_NAMES, Box
from app.detector_onnx import (
    LetterboxMeta,
    SessionView,
    decode_detections,
    letterbox,
    validate_manifest,
)
from app.errors import ContractError


def _tensor(
    candidates: list[tuple[float, float, float, float, list[float]]],
    classes: int,
) -> np.ndarray:
    array = np.zeros((1, 4 + classes, len(candidates)), dtype=np.float32)
    for index, (cx, cy, width, height, probs) in enumerate(candidates):
        array[0, 0, index] = cx
        array[0, 1, index] = cy
        array[0, 2, index] = width
        array[0, 3, index] = height
        array[0, 4:, index] = probs
    return array


def _identity(side: int = 64) -> LetterboxMeta:
    return LetterboxMeta(side, side, side, side, side, 0, 0)


def test_odd_padding_and_round_trip() -> None:
    portrait = np.zeros((300, 100, 3), dtype=np.uint8)
    _tensor_out, meta = letterbox(portrait, 320)
    assert meta.rw == 107
    assert meta.rh == 320
    assert meta.pad_left == 106
    assert (meta.side - meta.rw - meta.pad_left) == 107
    assert meta.pad_left != (meta.side - meta.rw - meta.pad_left)

    landscape = np.full((200, 400, 3), 40, dtype=np.uint8)
    landscape[40:80, 20:60] = 200
    output, meta = letterbox(landscape, 320)
    assert output.shape == (1, 3, 320, 320)
    assert output.dtype == np.float32
    assert output[0, 0, 0, 0] == pytest.approx(114 / 255)
    _assert_round_trip(landscape, 320)
    _assert_round_trip(np.zeros((400, 200, 3), dtype=np.uint8), 320)


def _assert_round_trip(rgb: np.ndarray, side: int) -> None:
    _output, meta = letterbox(rgb, side)
    source = Box(10, 12, 40, 55)
    sx = meta.rw / meta.src_w
    sy = meta.rh / meta.src_h
    x1 = source.x1 * sx + meta.pad_left
    y1 = source.y1 * sy + meta.pad_top
    x2 = source.x2 * sx + meta.pad_left
    y2 = source.y2 * sy + meta.pad_top
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    probs = [0.1, 0.8] + [0.0] * 7
    decoded = decode_detections(_tensor([(cx, cy, x2 - x1, y2 - y1, probs)], 9), meta, 9)
    assert len(decoded) == 1
    box = decoded[0].box
    assert box.x1 == pytest.approx(source.x1, abs=1.5)
    assert box.y1 == pytest.approx(source.y1, abs=1.5)
    assert box.x2 == pytest.approx(source.x2, abs=1.5)
    assert box.y2 == pytest.approx(source.y2, abs=1.5)
    assert decoded[0].class_id == 1


def test_nms_overlapping_classes_and_low_confidence() -> None:
    meta = _identity(64)
    # Two same-class boxes with IoU > 0.45, one distant box, and a second class on the same anchor.
    overlap = _tensor(
        [
            (10, 10, 12, 12, [0.2, 0.9, 0, 0]),
            (12, 10, 12, 12, [0.1, 0.6, 0, 0]),
            (40, 40, 8, 8, [0.0, 0.7, 0, 0]),
            (10, 10, 12, 12, [0.05, 0.2, 0.85, 0]),
            (50, 50, 6, 6, [0.2, 0, 0, 0]),
        ],
        4,
    )
    decoded = decode_detections(overlap, meta, 4)
    by_class: dict[int, list[float]] = {}
    for hit in decoded:
        by_class.setdefault(hit.class_id, []).append(hit.confidence)
    assert by_class[1] == pytest.approx([0.9, 0.7])
    assert by_class[2] == pytest.approx([0.85])
    assert by_class[0] == pytest.approx([0.2])


def test_wrong_shape_and_malformed_probabilities() -> None:
    meta = _identity()
    with pytest.raises(ContractError):
        decode_detections(np.zeros((1, 3, 2), dtype=np.float32), meta, 9)
    with pytest.raises(ContractError):
        decode_detections(np.zeros((1, 13, 1), dtype=np.float32), meta, 9)
    bad = _tensor([(8, 8, 4, 4, [1.2, 0, 0])], 3)
    with pytest.raises(ContractError):
        decode_detections(bad, meta, 3)
    nan = _tensor([(8, 8, 4, 4, [float("nan"), 0, 0])], 3)
    with pytest.raises(ContractError):
        decode_detections(nan, meta, 3)


def test_padding_boxes_are_clipped_or_dropped() -> None:
    image = np.zeros((40, 10, 3), dtype=np.uint8)
    _output, meta = letterbox(image, 320)
    assert meta.pad_left > 10
    pad_box = _tensor([(2, 2, 4, 4, [0.9] + [0] * 8)], 9)
    assert decode_detections(pad_box, meta, 9) == []
    cx = meta.pad_left + meta.rw / 2
    cy = meta.pad_top + meta.rh / 2
    kept = decode_detections(_tensor([(cx, cy, 6, 6, [0.1, 0.8] + [0] * 7)], 9), meta, 9)
    assert len(kept) == 1
    assert 0 <= kept[0].box.x1 < kept[0].box.x2 <= image.shape[1]


def test_manifest_rejects_hash_labels_and_paths() -> None:
    stage1 = b"stage-1"
    stage2 = b"stage-2"
    files = {"stage1_pint.onnx": stage1, "stage2_split_line.onnx": stage2}
    views = {
        "stage1": SessionView("images", "output0", "tensor(float)", 640),
        "stage2": SessionView("images", "output0", "tensor(float)", 320),
    }
    manifest = {
        "modelVersion": "pint-line-v1",
        "stage1": _stage("stage1_pint.onnx", stage1, 640, list(STAGE1_CLASS_NAMES)),
        "stage2": _stage("stage2_split_line.onnx", stage2, 320, list(STAGE2_CLASS_NAMES)),
    }
    assert validate_manifest(manifest, files, views) == "pint-line-v1"
    broken = json.loads(json.dumps(manifest))
    broken["stage1"]["sha256"] = "0" * 64
    with pytest.raises(ContractError):
        validate_manifest(broken, files, views)
    broken = json.loads(json.dumps(manifest))
    broken["stage1"]["classes"] = list(reversed(STAGE1_CLASS_NAMES))
    with pytest.raises(ContractError):
        validate_manifest(broken, files, views)
    broken = json.loads(json.dumps(manifest))
    broken["stage1"]["filename"] = "../stage1_pint.onnx"
    with pytest.raises(ContractError):
        validate_manifest(broken, files, views)
    broken = json.loads(json.dumps(manifest))
    broken["stage2"]["side"] = 640
    with pytest.raises(ContractError):
        validate_manifest(broken, files, views)


def _stage(filename: str, blob: bytes, side: int, classes: list[str]) -> dict[str, object]:
    return {
        "filename": filename,
        "sha256": hashlib.sha256(blob).hexdigest(),
        "inputName": "images",
        "outputName": "output0",
        "side": side,
        "classes": classes,
    }


def test_real_model_parity_is_not_satisfied_by_a_fake() -> None:
    model_dir = Path("models")
    required = [
        model_dir / "manifest.json",
        model_dir / "stage1_pint.onnx",
        model_dir / "stage2_split_line.onnx",
    ]
    if not all(path.is_file() for path in required):
        pytest.skip("release weights are absent; fabricated tensors do not satisfy this gate")
    import onnxruntime as ort

    from app.detector_onnx import OnnxDetector

    detector = OnnxDetector.load(model_dir)
    assert isinstance(detector._stage1, ort.InferenceSession)
    assert isinstance(detector._stage2, ort.InferenceSession)
    assert type(detector._stage1).__module__.startswith("onnxruntime")
