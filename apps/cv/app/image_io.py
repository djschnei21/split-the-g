"""Bounded JPEG reads. Decode stays on a BytesIO; nothing is spooled to disk."""

from __future__ import annotations

from io import BytesIO

import numpy as np
from PIL import Image

from app.config import MAX_EDGE_PX, MAX_IMAGE_BYTES, MAX_PIXELS
from app.errors import CvError

Image.MAX_IMAGE_PIXELS = MAX_PIXELS

_OTHER_IMAGE = (
    b"\x89PNG\r\n\x1a\n",
    b"GIF87a",
    b"GIF89a",
    b"RIFF",
    b"BM",
)


def _header(request: object, name: str) -> str | None:
    headers = request.headers
    getter = getattr(headers, "get", None)
    if getter is None:
        return None
    value = getter(name)
    if value is None:
        value = getter(name.lower())
    if value is None:
        return None
    return str(value)


async def read_bounded(request: object) -> bytes:
    """Accumulate the body, rejecting overflow before the buffer grows."""
    encoding = _header(request, "content-encoding")
    if encoding is not None and encoding.strip().lower() != "identity":
        raise CvError(400, "INVALID_IMAGE")
    media = (_header(request, "content-type") or "").split(";", 1)[0].strip().lower()
    if media != "image/jpeg":
        raise CvError(415, "INVALID_IMAGE")

    declared: int | None = None
    raw_length = _header(request, "content-length")
    if raw_length is not None:
        try:
            declared = int(raw_length.strip(), 10)
        except ValueError:
            raise CvError(400, "INVALID_IMAGE") from None
        if declared > MAX_IMAGE_BYTES:
            raise CvError(413, "INVALID_IMAGE")
        if declared <= 0:
            raise CvError(400, "INVALID_IMAGE")

    buffer = bytearray()
    async for chunk in request.stream():
        if not chunk:
            continue
        next_size = len(buffer) + len(chunk)
        if next_size > MAX_IMAGE_BYTES:
            raise CvError(413, "INVALID_IMAGE")
        if declared is not None and next_size > declared:
            raise CvError(400, "INVALID_IMAGE")
        buffer.extend(chunk)
    if not buffer:
        raise CvError(400, "INVALID_IMAGE")
    if declared is not None and len(buffer) != declared:
        raise CvError(400, "INVALID_IMAGE")
    return bytes(buffer)


def validate_dimensions(width: int, height: int) -> None:
    if width < 1 or height < 1 or width > MAX_EDGE_PX or height > MAX_EDGE_PX:
        raise CvError(400, "INVALID_IMAGE")
    if width * height > MAX_PIXELS:
        raise CvError(400, "INVALID_IMAGE")


def _is_other_image(data: bytes) -> bool:
    return any(data.startswith(magic) for magic in _OTHER_IMAGE)


def _sof0_size(payload: bytes) -> tuple[int, int]:
    if len(payload) < 6 or payload[0] != 8 or payload[5] != 3:
        raise CvError(400, "INVALID_IMAGE")
    if len(payload) < 6 + 9:
        raise CvError(400, "INVALID_IMAGE")
    height = int.from_bytes(payload[1:3], "big")
    width = int.from_bytes(payload[3:5], "big")
    return width, height


def _skip_entropy(data: bytes, index: int) -> int:
    length = len(data)
    while index < length:
        if data[index] != 0xFF:
            index += 1
            continue
        nxt = index + 1
        if nxt >= length:
            raise CvError(400, "INVALID_IMAGE")
        marker = data[nxt]
        if marker == 0x00 or 0xD0 <= marker <= 0xD7:
            index = nxt + 1
            continue
        if marker == 0xFF:
            index = nxt
            continue
        return index
    raise CvError(400, "INVALID_IMAGE")


_ICC_MAGIC = b"ICC_PROFILE\x00"


def _camera_icc(payload: bytes) -> bool:
    """Phone cameras store a color profile in APP2. That is not location metadata."""
    return len(payload) >= len(_ICC_MAGIC) + 2 and payload.startswith(_ICC_MAGIC)


def inspect_jpeg(data: bytes) -> tuple[int, int]:
    """Header check before pixel decode. Rejects location metadata, extra frames, and padding."""
    if _is_other_image(data):
        raise CvError(415, "INVALID_IMAGE")
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        raise CvError(415, "INVALID_IMAGE")

    index = 2
    width: int | None = None
    height: int | None = None
    saw_sos = False
    saw_eoi = False
    length = len(data)
    while index < length:
        if data[index] != 0xFF:
            raise CvError(400, "INVALID_IMAGE")
        index += 1
        while index < length and data[index] == 0xFF:
            index += 1
        if index >= length:
            raise CvError(400, "INVALID_IMAGE")
        marker = data[index]
        index += 1
        if marker == 0xD9:
            saw_eoi = True
            break
        if marker in (0x00, 0xD8) or 0xD0 <= marker <= 0xD7:
            raise CvError(400, "INVALID_IMAGE")
        if index + 2 > length:
            raise CvError(400, "INVALID_IMAGE")
        segment_length = int.from_bytes(data[index : index + 2], "big")
        if segment_length < 2 or index + segment_length > length:
            raise CvError(400, "INVALID_IMAGE")
        payload = data[index + 2 : index + segment_length]
        if marker == 0xDA:
            if saw_sos:
                raise CvError(400, "INVALID_IMAGE")
            saw_sos = True
            index += segment_length
            index = _skip_entropy(data, index)
            continue
        if marker == 0xE2 and _camera_icc(payload):
            index += segment_length
            continue
        if marker in (0xFE, 0xE1) or 0xE2 <= marker <= 0xEF:
            raise CvError(400, "INVALID_IMAGE")
        if marker == 0xE0:
            if not payload.startswith((b"JFIF\x00", b"JFXX\x00")):
                raise CvError(400, "INVALID_IMAGE")
        elif marker in (0xDB, 0xC4, 0xDD):
            pass
        elif marker == 0xC0:
            if width is not None:
                raise CvError(400, "INVALID_IMAGE")
            width, height = _sof0_size(payload)
            validate_dimensions(width, height)
        elif 0xC0 <= marker <= 0xCF:
            raise CvError(400, "INVALID_IMAGE")
        else:
            raise CvError(400, "INVALID_IMAGE")
        index += segment_length

    if not saw_eoi or index != length or width is None or height is None or not saw_sos:
        raise CvError(400, "INVALID_IMAGE")
    return width, height


def decode_rgb(data: bytes) -> np.ndarray:
    width, height = inspect_jpeg(data)
    buffer = BytesIO(data)
    try:
        with Image.open(buffer) as image:
            if image.format != "JPEG":
                raise CvError(415, "INVALID_IMAGE")
            if getattr(image, "n_frames", 1) != 1:
                raise CvError(400, "INVALID_IMAGE")
            if image.size != (width, height):
                raise CvError(400, "INVALID_IMAGE")
            info = {str(key).lower(): value for key, value in image.info.items()}
            if any(key in info for key in ("exif", "xmp", "comment")):
                raise CvError(400, "INVALID_IMAGE")
            rgb = image.convert("RGB")
            array = np.asarray(rgb, dtype=np.uint8)
    except CvError:
        raise
    except Exception:
        raise CvError(400, "INVALID_IMAGE") from None
    finally:
        buffer.close()
    if array.shape != (height, width, 3) or array.dtype != np.uint8:
        raise CvError(400, "INVALID_IMAGE")
    return np.array(array, dtype=np.uint8, copy=True)


def luma_plane(rgb: np.ndarray) -> np.ndarray:
    plane = rgb.astype(np.float64, copy=False)
    return 0.299 * plane[:, :, 0] + 0.587 * plane[:, :, 1] + 0.114 * plane[:, :, 2]


def mean_luma(rgb: np.ndarray) -> float:
    if rgb.size == 0:
        return 0.0
    return float(luma_plane(rgb).mean())


def laplacian_variance(rgb: np.ndarray) -> float:
    """Variance of the four-neighbor Laplacian on interior pixels."""
    plane = luma_plane(rgb)
    if plane.shape[0] < 3 or plane.shape[1] < 3:
        return 0.0
    center = plane[1:-1, 1:-1]
    lap = plane[:-2, 1:-1] + plane[2:, 1:-1] + plane[1:-1, :-2] + plane[1:-1, 2:] - 4.0 * center
    return float(np.var(lap))
