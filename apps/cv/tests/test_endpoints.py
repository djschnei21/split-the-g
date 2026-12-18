import asyncio
import threading
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import ADMISSION_LIMIT, INFERENCE_LIMIT, Settings
from app.main import create_app, handle_image
from tests.fixtures import (
    HEIGHT,
    WIDTH,
    ScriptedDetector,
    encode_jpeg,
    flat_image,
    make_request,
    ready_settings,
    render_pint,
    standard_landmarks,
)

HEADERS = {"content-type": "image/jpeg", "x-scoring-variant": "g_crossbar"}


def _client(detector=None, settings: Settings | None = None, **limits):
    app = create_app(settings or ready_settings(), detector, **limits)
    return TestClient(app), app


def _post(
    client: TestClient,
    path: str,
    body: bytes,
    variant: str = "g_crossbar",
    content_type: str = "image/jpeg",
):
    headers = {"content-type": content_type, "x-scoring-variant": variant}
    return client.post(path, content=body, headers=headers)


def test_health_and_production_refusal(monkeypatch) -> None:
    client, _app = _client()
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json() == {"ok": True, "backend": "heuristic", "modelVersion": "heuristic-dev"}

    missing = Settings("onnx", False, Path("models"), False, "not-ready")
    onnx_client, _ = _client(settings=missing)
    denied = onnx_client.get("/health")
    assert denied.status_code == 503
    assert denied.json()["ok"] is False
    assert denied.json()["backend"] == "onnx"

    production = Settings("heuristic", True, Path("models"), False, "not-ready")
    prod_client, _ = _client(settings=production)
    assert production.allow_heuristic_staging is False
    assert prod_client.get("/health").status_code == 503
    jpeg = encode_jpeg(render_pint())
    blocked = _post(prod_client, "/v1/verify-before", jpeg)
    assert blocked.status_code == 503
    assert blocked.json() == {"ok": False, "reasonCode": "CV_UNAVAILABLE"}
    assert "heuristic" not in blocked.text or blocked.json()["reasonCode"] == "CV_UNAVAILABLE"


def test_resource_limits_are_the_contract_defaults() -> None:
    assert ADMISSION_LIMIT == 24
    assert INFERENCE_LIMIT == 2


def test_full_pint_products_variants_and_wide_miss() -> None:
    client, _app = _client()
    full = encode_jpeg(render_pint())
    before = _post(client, "/v1/verify-before", full)
    assert before.status_code == 200, before.text
    body = before.json()
    assert body["verified"] is True
    assert body["isGuinness00"] is False
    assert "scoreQ" not in body
    assert "geometry" not in body

    zero = encode_jpeg(render_pint(badge=True))
    branded = _post(client, "/v1/verify-before", zero)
    assert branded.status_code == 200
    assert branded.json()["isGuinness00"] is True

    laced = _post(client, "/v1/verify-before", encode_jpeg(render_pint(lacing=True)))
    assert laced.status_code == 200

    low = _post(client, "/v1/verify-before", encode_jpeg(render_pint("low")))
    assert low.status_code == 422
    assert low.json() == {"ok": False, "reasonCode": "PINT_NOT_FULL"}

    for variant in ("g_crossbar", "bottom_of_harp", "top_of_guinness"):
        scored = _post(client, "/v1/score-after", full, variant)
        assert scored.status_code == 200, (variant, scored.text)
        payload = scored.json()
        assert payload["geometry"]["detectedY"] > 0
        assert "scoreQ" not in payload
        assert "isGuinness00" not in payload

    wide = _post(client, "/v1/score-after", encode_jpeg(render_pint("wide")))
    assert wide.status_code == 200, wide.text
    geometry = wide.json()["geometry"]
    g_height = geometry["gBox"]["y2"] - geometry["gBox"]["y1"]
    bar_y = (geometry["barBox"]["y1"] + geometry["barBox"]["y2"]) / 2
    assert abs(geometry["detectedY"] - bar_y) / g_height >= 3

    low_after = _post(client, "/v1/score-after", encode_jpeg(render_pint("low")))
    assert low_after.status_code == 200
    uncertain = _post(client, "/v1/score-after", encode_jpeg(render_pint("uncertain")))
    assert uncertain.status_code == 422
    assert uncertain.json()["reasonCode"] == "LINE_UNCERTAIN"


def test_scripted_edges() -> None:
    image = encode_jpeg(render_pint())
    cases = [
        (standard_landmarks(drop=frozenset({"g"})), "g_crossbar", "LOGO_NOT_FOUND"),
        (standard_landmarks(drop=frozenset({"harp"})), "bottom_of_harp", "HARP_NOT_FOUND"),
        (standard_landmarks(drop=frozenset({"wordmark"})), "top_of_guinness", "LOW_CONFIDENCE"),
        (standard_landmarks(drop=frozenset({"bar"})), "g_crossbar", "LOW_CONFIDENCE"),
        (standard_landmarks(drop=frozenset({"rim"})), "g_crossbar", "FULLNESS_UNCERTAIN"),
        (standard_landmarks(confidence=0.54), "g_crossbar", "LOW_CONFIDENCE"),
        (standard_landmarks() + standard_landmarks()[:1], "g_crossbar", "LOW_CONFIDENCE"),
    ]
    for landmarks, variant, code in cases:
        client, _app = _client(ScriptedDetector(landmarks))
        response = _post(client, "/v1/verify-before", image, variant)
        assert response.status_code == 422, (code, response.text)
        assert response.json()["reasonCode"] == code

    blur_client, _app = _client(ScriptedDetector(standard_landmarks()))
    blur = _post(blur_client, "/v1/verify-before", encode_jpeg(flat_image(90)))
    assert blur.status_code == 422
    assert blur.json()["reasonCode"] == "TOO_BLURRY"

    dark = _post(blur_client, "/v1/verify-before", encode_jpeg(flat_image(8)))
    assert dark.status_code == 422
    assert dark.json()["reasonCode"] == "TOO_DARK"

    line_client, _app = _client(ScriptedDetector(standard_landmarks(), line="none"))
    missing_line = _post(line_client, "/v1/score-after", image)
    assert missing_line.status_code == 422
    assert missing_line.json()["reasonCode"] == "LINE_UNCERTAIN"

    foam_gap = standard_landmarks()
    # Pull the foam bottom away from the beer so the head is unclear rather than low.
    foam_gap = [hit for hit in foam_gap if hit.class_id != 2]
    from tests.fixtures import det

    foam_gap.append(det(2, (44, 66, 276, 100)))
    gap_client, _app = _client(ScriptedDetector(foam_gap))
    gap = _post(gap_client, "/v1/verify-before", image)
    assert gap.status_code == 422
    assert gap.json()["reasonCode"] == "FULLNESS_UNCERTAIN"


def test_invalid_inputs_hide_framework_detail() -> None:
    client, _app = _client()
    png = _post(client, "/v1/verify-before", b"\x89PNG\r\n\x1a\n" + b"\x00" * 16)
    assert png.status_code == 415
    assert png.json() == {"ok": False, "reasonCode": "INVALID_IMAGE"}
    empty = _post(client, "/v1/verify-before", b"")
    assert empty.status_code == 400
    variant = _post(client, "/v1/verify-before", encode_jpeg(render_pint()), variant="sideways")
    assert variant.status_code == 400
    assert variant.json()["reasonCode"] == "INVALID_VARIANT"
    over = b"\xff\xd8" + b"\x00" * (2_097_152)
    too_big = _post(client, "/v1/score-after", over)
    assert too_big.status_code == 413
    assert "traceback" not in too_big.text.lower()
    assert "Traceback" not in too_big.text

    class Boom(ScriptedDetector):
        def detect_landmarks(self, rgb):
            raise RuntimeError("UNIQUE_SECRET_IMAGE_BYTES")

    boom_client, _app = _client(Boom([]))
    crashed = _post(boom_client, "/v1/verify-before", encode_jpeg(render_pint()))
    assert crashed.status_code == 503
    assert crashed.json() == {"ok": False, "reasonCode": "CV_UNAVAILABLE"}
    assert "UNIQUE_SECRET" not in crashed.text


def test_inference_does_not_overlap_when_the_slot_is_one() -> None:
    state = {"current": 0, "max": 0}
    lock = threading.Lock()

    class Slow(ScriptedDetector):
        def detect_landmarks(self, rgb):
            with lock:
                state["current"] += 1
                state["max"] = max(state["max"], state["current"])
            try:
                threading.Event().wait(0.05)
                return super().detect_landmarks(rgb)
            finally:
                with lock:
                    state["current"] -= 1

    app = create_app(
        ready_settings(),
        Slow(standard_landmarks()),
        admission_limit=2,
        inference_limit=1,
    )
    jpeg = encode_jpeg(render_pint())

    async def both() -> list[object]:
        return await asyncio.gather(
            handle_image(make_request(app, jpeg, HEADERS), "before"),
            handle_image(make_request(app, jpeg, HEADERS), "before"),
        )

    responses = asyncio.run(both())
    assert [response.status_code for response in responses] == [200, 200]
    assert state["max"] == 1
    assert app.state.admission_inflight == 0
    assert app.state.inference_inflight == 0


def test_twelve_snaps_queue_for_two_inference_slots() -> None:
    state = {"current": 0, "max": 0}
    lock = threading.Lock()

    class Slow(ScriptedDetector):
        def detect_landmarks(self, rgb):
            with lock:
                state["current"] += 1
                state["max"] = max(state["max"], state["current"])
            try:
                threading.Event().wait(0.03)
                return super().detect_landmarks(rgb)
            finally:
                with lock:
                    state["current"] -= 1

    app = create_app(
        ready_settings(),
        Slow(standard_landmarks()),
        admission_limit=ADMISSION_LIMIT,
        inference_limit=INFERENCE_LIMIT,
    )
    jpeg = encode_jpeg(render_pint())

    async def burst() -> tuple[list[object], float]:
        started = time.perf_counter()
        responses = await asyncio.gather(
            *[handle_image(make_request(app, jpeg, HEADERS), "before") for _ in range(12)]
        )
        return list(responses), (time.perf_counter() - started) * 1000

    responses, elapsed_ms = asyncio.run(burst())
    assert [response.status_code for response in responses] == [200] * 12
    assert state["max"] == INFERENCE_LIMIT
    assert elapsed_ms < 8000
    assert app.state.admission_inflight == 0
    assert app.state.inference_inflight == 0


def test_admission_rejects_the_extra_request() -> None:
    release = threading.Event()
    started = threading.Event()

    class Block(ScriptedDetector):
        def detect_landmarks(self, rgb):
            started.set()
            assert release.wait(5)
            return super().detect_landmarks(rgb)

    app = create_app(
        ready_settings(),
        Block(standard_landmarks()),
        admission_limit=1,
        inference_limit=1,
    )
    jpeg = encode_jpeg(flat_image(120))
    # Flat image is blurry, but the blocker runs before the blur check returns.
    # Use a sharp pint so the first request can finish after release.
    jpeg = encode_jpeg(render_pint())

    async def run() -> None:
        first = asyncio.create_task(handle_image(make_request(app, jpeg, HEADERS), "before"))
        assert await asyncio.to_thread(started.wait, 5)
        second = await handle_image(make_request(app, jpeg, HEADERS), "before")
        assert second.status_code == 503
        release.set()
        response = await first
        assert response.status_code == 200

    asyncio.run(run())
    assert app.state.admission_inflight == 0


def test_dark_frame_does_not_need_a_model() -> None:
    class Explode(ScriptedDetector):
        def detect_landmarks(self, rgb):
            raise AssertionError("detector ran on a dark frame")

    client, _app = _client(Explode([]))
    response = _post(client, "/v1/verify-before", encode_jpeg(flat_image(8)))
    assert response.status_code == 422
    assert response.json()["reasonCode"] == "TOO_DARK"
    assert WIDTH == 320 and HEIGHT == 640
