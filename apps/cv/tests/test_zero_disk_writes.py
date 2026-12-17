"""Fail file and spool creation during requests, including a read-only temp directory."""

from __future__ import annotations

import asyncio
import builtins
import logging
import os
import subprocess
import sys
import tempfile
import threading
from contextlib import contextmanager
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app, handle_image
from tests.fixtures import (
    ScriptedDetector,
    encode_jpeg,
    make_request,
    ready_settings,
    render_pint,
    standard_landmarks,
)

TOKEN = "UNIQUE_TOKEN_9f3a"
SECRET = "UNIQUE_SECRET_IMAGE_BYTES"


@contextmanager
def block_persistence(tmp_path: Path):
    ro = tmp_path / "ro-tmp"
    ro.mkdir()
    os.chmod(ro, 0o555)
    violations: list[str] = []
    real_open = builtins.open
    real_os_open = os.open
    previous = tempfile.tempdir
    tempfile.tempdir = str(ro)

    def note(kind: str) -> None:
        violations.append(kind)
        raise RuntimeError("disk write blocked")

    def guarded_open(file, mode="r", *args, **kwargs):
        text = mode if isinstance(mode, str) else ""
        if any(flag in text for flag in ("w", "a", "x", "+")):
            note(f"open:{file}")
        return real_open(file, mode, *args, **kwargs)

    def guarded_os_open(path, flags, *args, **kwargs):
        write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
        if flags & write_flags:
            note(f"os.open:{path}")
        return real_os_open(path, flags, *args, **kwargs)

    def boom(label):
        def _boom(*_args, **_kwargs):
            note(label)

        return _boom

    patches = {
        "SpooledTemporaryFile": boom("SpooledTemporaryFile"),
        "TemporaryFile": boom("TemporaryFile"),
        "NamedTemporaryFile": boom("NamedTemporaryFile"),
        "mkstemp": boom("mkstemp"),
    }
    saved = {name: getattr(tempfile, name) for name in patches}
    saved_write = Path.write_bytes
    saved_text = Path.write_text
    builtins.open = guarded_open
    os.open = guarded_os_open
    for name, fn in patches.items():
        setattr(tempfile, name, fn)
    Path.write_bytes = boom("Path.write_bytes")  # type: ignore[method-assign]
    Path.write_text = boom("Path.write_text")  # type: ignore[method-assign]
    try:
        yield violations
    finally:
        builtins.open = real_open
        os.open = real_os_open
        tempfile.tempdir = previous
        for name, fn in saved.items():
            setattr(tempfile, name, fn)
        Path.write_bytes = saved_write
        Path.write_text = saved_text
        os.chmod(ro, 0o755)


def _headers(variant: str = "g_crossbar") -> dict[str, str]:
    return {
        "content-type": "image/jpeg",
        "x-scoring-variant": variant,
        "x-debug-token": TOKEN,
    }


def test_requests_do_not_touch_disk(tmp_path: Path, caplog) -> None:
    caplog.set_level(logging.INFO, logger="split_the_g.cv")
    jpeg = encode_jpeg(render_pint())
    app = create_app(ready_settings())
    with TestClient(app) as client, block_persistence(tmp_path) as violations:
        ok = client.post("/v1/verify-before", content=jpeg, headers=_headers())
        assert ok.status_code == 200
        big = b"\xff\xd8" + b"\x00" * (1024 * 1024)
        large = client.post("/v1/score-after", content=big, headers=_headers())
        assert large.status_code == 400
        invalid = client.post("/v1/verify-before", content=jpeg, headers=_headers("nope"))
        assert invalid.status_code == 400

        class Boom(ScriptedDetector):
            def detect_landmarks(self, rgb):
                raise RuntimeError(SECRET)

        boom = create_app(ready_settings(), Boom([]))
        with TestClient(boom) as boom_client:
            crashed = boom_client.post("/v1/verify-before", content=jpeg, headers=_headers())
        assert crashed.status_code == 503
    assert violations == []
    text = caplog.text
    assert TOKEN not in text
    assert SECRET not in text
    assert "ffd8" not in text.lower()
    for record in caplog.records:
        assert record.exc_info is None


def test_cancellation_keeps_the_worker_and_the_disk(tmp_path: Path, caplog) -> None:
    caplog.set_level(logging.INFO, logger="split_the_g.cv")
    started = threading.Event()
    release = threading.Event()
    finished = threading.Event()

    class Block(ScriptedDetector):
        def detect_landmarks(self, rgb):
            started.set()
            assert release.wait(5)
            try:
                return super().detect_landmarks(rgb)
            finally:
                finished.set()

    app = create_app(ready_settings(), Block(standard_landmarks()))
    jpeg = encode_jpeg(render_pint())

    async def run() -> None:
        task = asyncio.create_task(handle_image(make_request(app, jpeg, _headers()), "before"))
        assert await asyncio.to_thread(started.wait, 5)
        task.cancel()
        await asyncio.sleep(0.05)
        assert not task.done()
        assert not finished.is_set()
        assert app.state.inference_inflight == 1
        release.set()
        with pytest_raises_cancel():
            await task
        assert finished.is_set()
        assert app.state.admission_inflight == 0
        assert app.state.inference_inflight == 0

    with block_persistence(tmp_path) as violations:
        asyncio.run(run())
    assert violations == []
    assert TOKEN not in caplog.text
    assert SECRET not in caplog.text


class pytest_raises_cancel:
    def __enter__(self):
        return self

    def __exit__(self, exc_type, _exc, _tb):
        if exc_type is None or not issubclass(exc_type, asyncio.CancelledError):
            return False
        return True


def test_readonly_temp_directory_survives_a_request(tmp_path: Path) -> None:
    ro = tmp_path / "ro"
    ro.mkdir()
    os.chmod(ro, 0o555)
    script = r"""
import os, tempfile
from fastapi.testclient import TestClient
from app.main import create_app
from tests.fixtures import encode_jpeg, ready_settings, render_pint
assert not os.access(os.environ["TMPDIR"], os.W_OK)
tempfile.tempdir = os.environ["TMPDIR"]
jpeg = encode_jpeg(render_pint())
app = create_app(ready_settings())
with TestClient(app) as client:
    response = client.post(
        "/v1/verify-before",
        content=jpeg,
        headers={"content-type": "image/jpeg", "x-scoring-variant": "g_crossbar"},
    )
print(response.status_code)
if response.status_code != 200:
    raise SystemExit(response.text)
"""
    env = os.environ.copy()
    env["TMPDIR"] = str(ro)
    env["TEMP"] = str(ro)
    env["TMP"] = str(ro)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["CV_BACKEND"] = "heuristic"
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    try:
        proc = subprocess.run(
            [sys.executable, "-c", script],
            cwd=str(ro),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
    finally:
        os.chmod(ro, 0o755)
    assert proc.returncode == 0, proc.stderr + proc.stdout
