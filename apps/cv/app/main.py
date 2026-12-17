"""FastAPI service. Raw JPEG in memory, JSON out, no access log and no photo spool."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import TypeVar

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect

from app.config import (
    ADMISSION_LIMIT,
    INFERENCE_LIMIT,
    VARIANTS,
    Settings,
    load_settings,
    prepare,
)
from app.errors import CvError
from app.image_io import decode_rgb, read_bounded
from app.pipeline import run_score_after, run_verify_before
from app.schemas import AfterOk, BeforeOk, HealthBody, failure_payload

logger = logging.getLogger("split_the_g.cv")
T = TypeVar("T")

ROUTE_HEALTH = "/health"
ROUTE_BEFORE = "/v1/verify-before"
ROUTE_AFTER = "/v1/score-after"
_KNOWN = {ROUTE_HEALTH, ROUTE_BEFORE, ROUTE_AFTER}


def configure_logging() -> None:
    logger.setLevel(logging.INFO)
    logger.propagate = True
    if not any(isinstance(handler, logging.StreamHandler) for handler in logger.handlers):
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(name)s %(message)s"))
        logger.addHandler(handler)


def _log(route: str, status: int, started: float, code: str | None) -> None:
    safe_route = route if route in _KNOWN else "other"
    elapsed = (time.perf_counter() - started) * 1000
    logger.info("route=%s status=%s ms=%.1f code=%s", safe_route, status, elapsed, code or "-")


def _json(status: int, payload: dict[str, object]) -> JSONResponse:
    response = JSONResponse(status_code=status, content=payload)
    response.headers["Cache-Control"] = "no-store"
    return response


def _route_template(path: str) -> str:
    return path if path in _KNOWN else "other"


async def _admit(app: FastAPI, kind: str) -> bool:
    limit = app.state.admission_limit if kind == "admission" else app.state.inference_limit
    attr = "admission_inflight" if kind == "admission" else "inference_inflight"
    async with app.state.lock:
        if getattr(app.state, attr) >= limit:
            return False
        setattr(app.state, attr, getattr(app.state, attr) + 1)
        return True


async def _release(app: FastAPI, kind: str) -> None:
    attr = "admission_inflight" if kind == "admission" else "inference_inflight"
    async with app.state.lock:
        setattr(app.state, attr, getattr(app.state, attr) - 1)


async def _uncancel_current() -> int:
    current = asyncio.current_task()
    count = 0
    if current is None:
        return 0
    while current.cancelling():
        current.uncancel()
        count += 1
    return count


def _recancel(count: int) -> None:
    current = asyncio.current_task()
    if current is not None and count:
        current.cancel()


async def _run_infer(app: FastAPI, rgb: object, phase: str, variant: str) -> BeforeOk | AfterOk:
    if not await _admit(app, "inference"):
        raise CvError(503, "CV_UNAVAILABLE")
    try:
        settings: Settings = app.state.settings
        detector = app.state.detector
        if not settings.ready or detector is None:
            raise CvError(503, "CV_UNAVAILABLE")

        def work() -> BeforeOk | AfterOk:
            if phase == "before":
                return run_verify_before(rgb, detector, variant, settings.model_version)  # type: ignore[arg-type]
            return run_score_after(rgb, detector, variant, settings.model_version)  # type: ignore[arg-type]

        return await asyncio.to_thread(work)
    finally:
        await _release(app, "inference")


async def handle_image(request: Request, phase: str) -> JSONResponse:
    started = time.perf_counter()
    route = ROUTE_BEFORE if phase == "before" else ROUTE_AFTER
    try:
        return await _handle_image(request, phase, route, started)
    except ClientDisconnect:
        raise
    except CvError as exc:
        _log(route, exc.status_code, started, exc.reason_code)
        return _json(exc.status_code, failure_payload(exc.reason_code))
    except Exception:
        _log(route, 503, started, "CV_UNAVAILABLE")
        return _json(503, failure_payload("CV_UNAVAILABLE"))


async def _handle_image(request: Request, phase: str, route: str, started: float) -> JSONResponse:
    variant = request.headers.get("x-scoring-variant")
    if variant not in VARIANTS:
        raise CvError(400, "INVALID_VARIANT")
    settings: Settings = request.app.state.settings
    if not settings.ready or request.app.state.detector is None:
        raise CvError(503, "CV_UNAVAILABLE")

    admitted = False
    task: asyncio.Task[BeforeOk | AfterOk] | None = None
    try:
        if not await _admit(request.app, "admission"):
            raise CvError(503, "CV_UNAVAILABLE")
        admitted = True
        body = await read_bounded(request)
        rgb = decode_rgb(body)
        task = asyncio.create_task(_run_infer(request.app, rgb, phase, variant))
        try:
            result = await asyncio.shield(task)
        except asyncio.CancelledError:
            pending = await _uncancel_current()
            try:
                if not task.done():
                    await task
            finally:
                _recancel(pending)
            raise
        payload = result.model_dump(mode="json", exclude_none=isinstance(result, BeforeOk))
        type(result).model_validate(payload)
        _log(route, 200, started, None)
        return _json(200, payload)
    finally:
        pending = await _uncancel_current()
        try:
            if task is not None and not task.done():
                await task
            if admitted:
                await _release(request.app, "admission")
        finally:
            _recancel(pending)


def _health_response(settings: Settings) -> JSONResponse:
    if settings.backend not in ("heuristic", "onnx"):
        return _json(503, failure_payload("CV_UNAVAILABLE"))
    payload = HealthBody(
        ok=settings.ready,
        backend=settings.backend,
        modelVersion=settings.model_version,
    ).model_dump(mode="json")
    return _json(200 if settings.ready else 503, payload)


def create_app(
    settings: Settings | None = None,
    detector: object | None = None,
    *,
    admission_limit: int = ADMISSION_LIMIT,
    inference_limit: int = INFERENCE_LIMIT,
) -> FastAPI:
    if settings is None:
        resolved, auto = prepare(load_settings())
    else:
        resolved = settings
        auto = detector if resolved.ready else None
        if auto is None and resolved.ready and resolved.backend == "heuristic":
            from app.detector_heuristic import HeuristicDetector

            auto = HeuristicDetector()
    if detector is not None and resolved.ready:
        auto = detector

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = resolved
    app.state.detector = auto
    app.state.admission_limit = admission_limit
    app.state.inference_limit = inference_limit
    app.state.admission_inflight = 0
    app.state.inference_inflight = 0
    app.state.lock = asyncio.Lock()

    @app.get(ROUTE_HEALTH)
    async def health() -> JSONResponse:
        started = time.perf_counter()
        response = _health_response(app.state.settings)
        code = None if response.status_code == 200 else "CV_UNAVAILABLE"
        _log(ROUTE_HEALTH, response.status_code, started, code)
        return response

    @app.post(ROUTE_BEFORE)
    async def verify_before(request: Request) -> JSONResponse:
        return await handle_image(request, "before")

    @app.post(ROUTE_AFTER)
    async def score_after(request: Request) -> JSONResponse:
        return await handle_image(request, "after")

    @app.exception_handler(CvError)
    async def _cv_error(request: Request, exc: CvError) -> JSONResponse:
        _log(
            _route_template(request.url.path),
            exc.status_code,
            time.perf_counter(),
            exc.reason_code,
        )
        return _json(exc.status_code, failure_payload(exc.reason_code))

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, _exc: RequestValidationError) -> JSONResponse:
        _log(_route_template(request.url.path), 400, time.perf_counter(), "INVALID_IMAGE")
        return _json(400, failure_payload("INVALID_IMAGE"))

    @app.exception_handler(HTTPException)
    async def _http(request: Request, exc: HTTPException) -> JSONResponse:
        status = exc.status_code if exc.status_code in (400, 404, 405, 413, 415, 503) else 503
        code = "INVALID_IMAGE" if status in (400, 413, 415) else "CV_UNAVAILABLE"
        _log(_route_template(request.url.path), status, time.perf_counter(), code)
        return _json(status, failure_payload(code))

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, _exc: Exception) -> JSONResponse:
        _log(_route_template(request.url.path), 503, time.perf_counter(), "CV_UNAVAILABLE")
        return _json(503, failure_payload("CV_UNAVAILABLE"))

    return app


configure_logging()
app = create_app()
