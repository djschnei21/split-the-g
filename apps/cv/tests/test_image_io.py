import asyncio
from io import BytesIO

import numpy as np
import pytest
from PIL import Image, ImageCms

from app.config import MAX_IMAGE_BYTES
from app.errors import CvError
from app.image_io import (
    decode_rgb,
    inspect_jpeg,
    laplacian_variance,
    mean_luma,
    read_bounded,
    validate_dimensions,
)
from tests.fixtures import encode_jpeg, render_pint


class StubRequest:
    def __init__(
        self,
        chunks: list[bytes],
        headers: dict[str, str] | None = None,
        fail_if_read: bool = False,
    ) -> None:
        self.headers = {key.lower(): value for key, value in (headers or {}).items()}
        self._chunks = chunks
        self.fail_if_read = fail_if_read
        self.reads = 0

    async def stream(self):
        if self.fail_if_read:
            raise AssertionError("body should not be read")
        for chunk in self._chunks:
            self.reads += 1
            yield chunk


def _read(
    chunks: list[bytes],
    headers: dict[str, str] | None = None,
    fail_if_read: bool = False,
) -> bytes:
    request = StubRequest(chunks, headers, fail_if_read)
    return asyncio.run(read_bounded(request))


def _jpeg_headers(length: int | None = None) -> dict[str, str]:
    headers = {"content-type": "image/jpeg"}
    if length is not None:
        headers["content-length"] = str(length)
    return headers


def test_dimension_bounds() -> None:
    validate_dimensions(1, 1)
    validate_dimensions(1280, 1280)
    for width, height in ((0, 10), (1281, 10), (1280, 1281), (-1, 8)):
        with pytest.raises(CvError) as caught:
            validate_dimensions(width, height)
        assert caught.value.status_code == 400


def test_body_limits_without_declared_length() -> None:
    headers = _jpeg_headers()
    one_mebibyte = 1024 * 1024
    with pytest.raises(CvError) as empty:
        _read([b""], headers)
    assert empty.value.status_code == 400

    under = b"\xff\xd8" + b"\x00" * (one_mebibyte + 1 - 2)
    assert len(under) == one_mebibyte + 1
    accepted = _read([under[:100], under[100:]], headers)
    assert len(accepted) == one_mebibyte + 1
    with pytest.raises(CvError) as decoded:
        decode_rgb(accepted)
    assert decoded.value.status_code == 400

    exact = b"\xff\xd8" + b"\x00" * (MAX_IMAGE_BYTES - 2)
    assert len(exact) == MAX_IMAGE_BYTES
    assert len(_read([exact], headers)) == MAX_IMAGE_BYTES
    with pytest.raises(CvError) as exact_error:
        decode_rgb(exact)
    assert exact_error.value.status_code == 400

    over = exact + b"\x00"
    with pytest.raises(CvError) as over_error:
        _read([over[: MAX_IMAGE_BYTES - 10], over[MAX_IMAGE_BYTES - 10 :]], headers)
    assert over_error.value.status_code == 413


def test_declared_length_is_enforced_before_the_buffer_grows() -> None:
    headers = _jpeg_headers(MAX_IMAGE_BYTES + 1)
    with pytest.raises(CvError) as caught:
        _read([b"\xff\xd8"], headers, fail_if_read=True)
    assert caught.value.status_code == 413

    short = _jpeg_headers(4)
    with pytest.raises(CvError) as mismatch:
        _read([b"\xff\xd8\xff\xd9\x00"], short)
    assert mismatch.value.status_code == 400


def test_rejects_non_jpeg_metadata_and_padding(monkeypatch: pytest.MonkeyPatch) -> None:
    jpeg = encode_jpeg(render_pint())
    decoded = decode_rgb(jpeg)
    assert decoded.shape == (640, 320, 3)
    inspect_jpeg(jpeg)

    with pytest.raises(CvError) as png:
        decode_rgb(b"\x89PNG\r\n\x1a\n" + b"\x00" * 32)
    assert png.value.status_code == 415

    with pytest.raises(CvError) as text:
        decode_rgb(b"not-an-image")
    assert text.value.status_code == 415

    with pytest.raises(CvError) as padded:
        decode_rgb(jpeg + b"\x00")
    assert padded.value.status_code == 400

    with pytest.raises(CvError) as truncated:
        decode_rgb(jpeg[:-8])
    assert truncated.value.status_code == 400

    comment = jpeg[:2] + b"\xff\xfe\x00\x06test" + jpeg[2:]
    exif = jpeg[:2] + b"\xff\xe1\x00\x08Exif\x00\x00" + jpeg[2:]
    for blob in (comment, exif, jpeg + jpeg):
        with pytest.raises(CvError) as bad:
            decode_rgb(blob)
        assert bad.value.status_code == 400

    huge = _sof(1281, 1280)

    def boom(*_args, **_kwargs):
        raise AssertionError("pixels were decoded")

    monkeypatch.setattr(Image, "open", boom)
    with pytest.raises(CvError) as oversized:
        decode_rgb(huge)
    assert oversized.value.status_code == 400


def test_camera_icc_profile_decodes() -> None:
    rgb = render_pint()
    profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    buffer = BytesIO()
    Image.fromarray(rgb, mode="RGB").save(
        buffer,
        format="JPEG",
        quality=95,
        subsampling=0,
        icc_profile=profile,
    )
    camera = buffer.getvalue()
    assert b"ICC_PROFILE\x00" in camera
    decoded = decode_rgb(camera)
    assert decoded.shape == rgb.shape
    assert decoded.dtype == np.uint8

    other = camera[:2] + b"\xff\xe2\x00\x0aNotICC!!!" + camera[2:]
    with pytest.raises(CvError) as foreign:
        decode_rgb(other)
    assert foreign.value.status_code == 400

    adobe = camera[:2] + b"\xff\xee\x00\x0eAdobe\x00\x64\x00\x00\x00\x00\x00" + camera[2:]
    with pytest.raises(CvError) as app14:
        decode_rgb(adobe)
    assert app14.value.status_code == 400


def test_progressive_and_encoding_are_rejected() -> None:
    sof2 = b"\xff\xd8\xff\xc2\x00\x0b\x08\x00\x08\x00\x08\x03\x01\x11\x00\xff\xd9"
    with pytest.raises(CvError):
        decode_rgb(sof2)
    request = StubRequest(
        [encode_jpeg(render_pint())],
        {"content-type": "image/jpeg", "content-encoding": "gzip"},
    )
    with pytest.raises(CvError) as caught:
        asyncio.run(read_bounded(request))
    assert caught.value.status_code == 400


def test_luma_and_laplacian() -> None:
    dark = np.full((8, 8, 3), 10, dtype=np.uint8)
    assert mean_luma(dark) == pytest.approx(10)
    bright = np.full((8, 8, 3), 200, dtype=np.uint8)
    assert mean_luma(bright) == pytest.approx(200)
    ramp = np.linspace(40, 80, 32, dtype=np.float32)
    smooth = np.repeat(ramp[:, None], 32, axis=1)
    smooth_rgb = np.repeat(smooth[:, :, None], 3, axis=2).astype(np.uint8)
    assert laplacian_variance(smooth_rgb) < 35
    checker = np.indices((32, 32)).sum(axis=0) % 2
    sharp = np.where(checker[..., None] == 0, 0, 40).astype(np.uint8)
    sharp = np.repeat(sharp, 3, axis=2) if sharp.ndim == 2 else sharp
    # indices broadcast already made HxWx1 then we may have broken it. Rebuild.
    base = (np.indices((32, 32)).sum(axis=0) % 2) * 40
    sharp = np.stack([base, base, base], axis=-1).astype(np.uint8)
    assert laplacian_variance(sharp) >= 35


def _sof(height: int, width: int) -> bytes:
    payload = bytes(
        [
            8,
            height >> 8,
            height & 255,
            width >> 8,
            width & 255,
            3,
            1,
            0x11,
            0,
            2,
            0x11,
            0,
            3,
            0x11,
            0,
        ]
    )
    return b"\xff\xd8\xff\xc0" + (len(payload) + 2).to_bytes(2, "big") + payload + b"\xff\xd9"
