"""The shared fixture is the contract. This app does not keep a second copy."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas import CONTRACT_MODELS, parse_contract

_SHARED = Path(__file__).resolve().parents[3] / "packages" / "shared"
FIXTURE = _SHARED / "fixtures" / "cv-contract.json"


def test_fixture_lives_in_shared_package() -> None:
    assert FIXTURE.is_file()
    assert FIXTURE.parts[-4:] == ("packages", "shared", "fixtures", "cv-contract.json")
    assert not (Path(__file__).resolve().parents[1] / "fixtures" / "cv-contract.json").exists()


def test_shared_contract_accepts_and_rejects() -> None:
    text = FIXTURE.read_text(encoding="utf-8")
    assert "data:image" not in text
    assert "/9j/" not in text
    document = json.loads(text)
    assert [item["variant"] for item in document["accept"] if item["schema"] == "afterOk"] == [
        "g_crossbar",
        "bottom_of_harp",
        "top_of_guinness",
    ]
    names = {item["name"] for item in document["accept"]}
    for code in (
        "TOO_DARK",
        "TOO_BLURRY",
        "LOGO_NOT_FOUND",
        "HARP_NOT_FOUND",
        "FULLNESS_UNCERTAIN",
        "PINT_NOT_FULL",
        "LOW_CONFIDENCE",
        "LINE_UNCERTAIN",
    ):
        assert f"retake-{code}" in names
    for item in document["accept"]:
        parse_contract(item["schema"], item["value"])
    for item in document["reject"]:
        with pytest.raises(ValidationError):
            parse_contract(item["schema"], item["value"])


def test_contract_models_cover_the_fixture_names() -> None:
    document = json.loads(FIXTURE.read_text(encoding="utf-8"))
    used = {item["schema"] for item in document["accept"] + document["reject"]}
    assert used <= set(CONTRACT_MODELS)
