from pathlib import Path

from fastapi.testclient import TestClient

from app.config import HEURISTIC_MODEL_VERSION, explicit_opt_in, load_settings, prepare
from app.main import create_app
from tests.fixtures import encode_jpeg, render_pint


def test_explicit_opt_in_accepts_only_one_or_true() -> None:
    assert explicit_opt_in(None) is False
    assert explicit_opt_in("") is False
    assert explicit_opt_in("0") is False
    assert explicit_opt_in("false") is False
    assert explicit_opt_in("yes") is False
    assert explicit_opt_in("1") is True
    assert explicit_opt_in(" TRUE ") is True


def test_production_heuristic_requires_explicit_staging_flag(monkeypatch) -> None:
    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.setenv("CV_BACKEND", "heuristic")
    monkeypatch.delenv("CV_ALLOW_HEURISTIC_STAGING", raising=False)

    refused, detector = prepare(load_settings())
    assert refused.ready is False
    assert detector is None
    client = TestClient(create_app())
    health = client.get("/health")
    assert health.status_code == 503
    blocked = client.post(
        "/v1/verify-before",
        content=encode_jpeg(render_pint()),
        headers={"content-type": "image/jpeg", "x-scoring-variant": "g_crossbar"},
    )
    assert blocked.status_code == 503
    assert blocked.json() == {"ok": False, "reasonCode": "CV_UNAVAILABLE"}

    monkeypatch.setenv("CV_ALLOW_HEURISTIC_STAGING", "yes")
    still_refused, detector = prepare(load_settings())
    assert still_refused.ready is False
    assert detector is None

    monkeypatch.setenv("CV_ALLOW_HEURISTIC_STAGING", "1")
    staged, detector = prepare(load_settings())
    assert staged.ready is True
    assert staged.allow_heuristic_staging is True
    assert staged.model_version == HEURISTIC_MODEL_VERSION
    assert detector is not None
    ready = TestClient(create_app())
    ok = ready.get("/health")
    assert ok.status_code == 200
    assert ok.json() == {"ok": True, "backend": "heuristic", "modelVersion": "heuristic-dev"}


def test_development_heuristic_does_not_need_the_staging_flag(monkeypatch) -> None:
    monkeypatch.setenv("NODE_ENV", "development")
    monkeypatch.setenv("CV_BACKEND", "heuristic")
    monkeypatch.delenv("CV_ALLOW_HEURISTIC_STAGING", raising=False)
    settings, detector = prepare(load_settings())
    assert settings.ready is True
    assert detector is not None
    assert settings.model_dir == Path("models")
