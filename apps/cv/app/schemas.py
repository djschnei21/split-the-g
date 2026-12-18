"""Pydantic models for the private CV wire contract.

Field rules match packages/shared `beforeOk`, `afterOk`, `cvRetake`, `cvFailure`,
and `normBox`, including the shared fixture at packages/shared/fixtures/cv-contract.json.
"""

from __future__ import annotations

import math
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, ValidationError, field_validator, model_validator

from app.errors import CvError

_VERSION = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")

RETAKE_CODES = (
    "TOO_DARK",
    "TOO_BLURRY",
    "LOGO_NOT_FOUND",
    "HARP_NOT_FOUND",
    "FULLNESS_UNCERTAIN",
    "PINT_NOT_FULL",
    "LOW_CONFIDENCE",
    "LINE_UNCERTAIN",
    "BAD_ANGLE",
    "LINE_UNCHANGED",
)
FAILURE_CODES = ("INVALID_IMAGE", "INVALID_VARIANT", "CV_UNAVAILABLE")
RetakeCode = Literal[
    "TOO_DARK",
    "TOO_BLURRY",
    "LOGO_NOT_FOUND",
    "HARP_NOT_FOUND",
    "FULLNESS_UNCERTAIN",
    "PINT_NOT_FULL",
    "LOW_CONFIDENCE",
    "LINE_UNCERTAIN",
    "BAD_ANGLE",
    "LINE_UNCHANGED",
]
FailureCode = Literal["INVALID_IMAGE", "INVALID_VARIANT", "CV_UNAVAILABLE"]


def _finite_unit(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("not a real number")
    number = float(value)
    if not math.isfinite(number) or number < 0 or number > 1:
        raise ValueError("out of range")
    return number


def _version(value: object) -> str:
    if not isinstance(value, str) or _VERSION.fullmatch(value) is None:
        raise ValueError("invalid model version")
    return value


def _strict_bool(value: object) -> bool:
    if not isinstance(value, bool):
        raise ValueError("boolean required")
    return value


class NormBox(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x1: float
    y1: float
    x2: float
    y2: float
    confidence: float

    @field_validator("x1", "y1", "x2", "y2", "confidence", mode="before")
    @classmethod
    def _unit(cls, value: object) -> float:
        return _finite_unit(value)

    @model_validator(mode="after")
    def _ordered(self) -> NormBox:
        if not (self.x1 < self.x2 and self.y1 < self.y2):
            raise ValueError("flipped box")
        return self


def _contains(outer: NormBox, inner: NormBox) -> bool:
    return (
        inner.x1 >= outer.x1
        and inner.y1 >= outer.y1
        and inner.x2 <= outer.x2
        and inner.y2 <= outer.y2
    )


class CvGeometry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    glassBox: NormBox
    gBox: NormBox
    barBox: NormBox | None
    harpBox: NormBox | None
    wordmarkBox: NormBox | None
    detectedY: float

    @field_validator("detectedY", mode="before")
    @classmethod
    def _line(cls, value: object) -> float:
        return _finite_unit(value)

    @model_validator(mode="after")
    def _inside_glass(self) -> CvGeometry:
        if not _contains(self.glassBox, self.gBox):
            raise ValueError("landmark outside glass")
        if self.detectedY < self.glassBox.y1 or self.detectedY > self.glassBox.y2:
            raise ValueError("line outside glass")
        for box in (self.barBox, self.harpBox, self.wordmarkBox):
            if box is not None and not _contains(self.glassBox, box):
                raise ValueError("landmark outside glass")
        return self


class BeforeOk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: Literal[True]
    verified: Literal[True]
    isGuinness00: bool
    confidence: float
    modelVersion: str
    glassTop: float | None = None
    glassBottom: float | None = None
    suggestedY: float | None = None
    snapped: bool | None = None
    seamT: float | None = None
    letterT: float | None = None

    @field_validator("isGuinness00", mode="before")
    @classmethod
    def _flag(cls, value: object) -> bool:
        return _strict_bool(value)

    @field_validator("confidence", mode="before")
    @classmethod
    def _confidence(cls, value: object) -> float:
        return _finite_unit(value)

    @field_validator("modelVersion", mode="before")
    @classmethod
    def _model(cls, value: object) -> str:
        return _version(value)


class PhotoGeometry(BaseModel):
    """A valid seam needs no invented G, harp or wordmark boxes."""

    model_config = ConfigDict(extra="forbid")
    glassBox: NormBox
    detectedY: float
    barY: float | None

    @model_validator(mode="after")
    def _inside(self) -> PhotoGeometry:
        for y in (self.detectedY, self.barY):
            if y is not None and not self.glassBox.y1 <= y <= self.glassBox.y2:
                raise ValueError("line outside glass")
        return self


class AfterOk(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: Literal[True]
    geometry: CvGeometry | PhotoGeometry
    confidence: float
    modelVersion: str

    @field_validator("confidence", mode="before")
    @classmethod
    def _confidence(cls, value: object) -> float:
        return _finite_unit(value)

    @field_validator("modelVersion", mode="before")
    @classmethod
    def _model(cls, value: object) -> str:
        return _version(value)


class RetakeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: Literal[False]
    reasonCode: RetakeCode


class FailureBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: Literal[False]
    reasonCode: FailureCode


class HealthBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: bool
    backend: Literal["heuristic", "onnx"]
    modelVersion: str

    @field_validator("ok", mode="before")
    @classmethod
    def _ok(cls, value: object) -> bool:
        return _strict_bool(value)

    @field_validator("modelVersion", mode="before")
    @classmethod
    def _model(cls, value: object) -> str:
        return _version(value)


CONTRACT_MODELS = {
    "beforeOk": BeforeOk,
    "afterOk": AfterOk,
    "cvRetake": RetakeBody,
    "cvFailure": FailureBody,
    "normBox": NormBox,
}


def parse_contract(schema: str, value: object) -> BaseModel:
    model = CONTRACT_MODELS[schema]
    return model.model_validate(value)


def dump_ok(model: BeforeOk | AfterOk) -> dict[str, object]:
    payload = model.model_dump(mode="json")
    type(model).model_validate(payload)
    return payload


def failure_payload(reason_code: str) -> dict[str, object]:
    if reason_code in RETAKE_CODES:
        body: BaseModel = RetakeBody(ok=False, reasonCode=reason_code)  # type: ignore[arg-type]
    elif reason_code in FAILURE_CODES:
        body = FailureBody(ok=False, reasonCode=reason_code)  # type: ignore[arg-type]
    else:
        raise CvError(503, "CV_UNAVAILABLE")
    return body.model_dump(mode="json")


def ensure_validation_error(schema: str, value: object) -> None:
    try:
        parse_contract(schema, value)
    except ValidationError:
        return
    raise AssertionError(f"{schema} accepted invalid payload")
