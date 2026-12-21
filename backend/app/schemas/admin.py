"""Schemas for Backend Module 5: Admin CRUD and aggregate-only analytics."""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.common import DataSource, DataStatus
from app.schemas.cost import ConfidenceLevel
from app.schemas.facility import HospitalCategory

_PHONE_RE = re.compile(r"^[+0-9\- ()]{6,25}$")
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_\-:.]{1,100}$")


def _check_phone(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not _PHONE_RE.fullmatch(cleaned):
        raise ValueError("Invalid phone format.")
    return cleaned


class AdminHospitalCreateRequest(BaseModel):
    """Payload for POST /api/admin/hospitals.

    Rejects extra fields so callers cannot inject role/is_admin/user_id claims.
    """

    model_config = ConfigDict(extra="forbid")

    hospital_id: str = Field(..., min_length=1, max_length=100)
    name: str = Field(..., min_length=1, max_length=200)
    category: HospitalCategory = Field(
        ...,
        description="Hospital ownership category: govt, trust, private, or corporate.",
    )
    address: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    phone: str | None = Field(default=None, max_length=25)
    specialties: list[str] = Field(default_factory=list, max_length=50)
    facilities: list[str] = Field(default_factory=list, max_length=50)
    room_tiers: list[str] = Field(default_factory=list, max_length=20)
    emergency_available: bool | None = None
    cashless_schemes: list[str] = Field(default_factory=list, max_length=20)
    abdm_enabled: bool | None = None
    rating: float | None = Field(default=None, ge=0, le=5)
    operating_hours: str | None = Field(default=None, max_length=100)
    source: DataSource | None = None
    data_status: DataStatus | None = None
    last_verified: date | None = None

    @field_validator("hospital_id")
    @classmethod
    def check_hospital_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not _SAFE_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid hospital_id format.")
        return cleaned

    @field_validator("name")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        return _check_phone(value)

    @model_validator(mode="after")
    def validate_coord_pair(self) -> AdminHospitalCreateRequest:
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class AdminHospitalUpdateRequest(BaseModel):
    """Full-update payload for PUT /api/admin/hospitals/{hospital_id}."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=200)
    category: HospitalCategory = Field(
        ...,
        description="Hospital ownership category: govt, trust, private, or corporate.",
    )
    address: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    phone: str | None = Field(default=None, max_length=25)
    specialties: list[str] = Field(default_factory=list, max_length=50)
    facilities: list[str] = Field(default_factory=list, max_length=50)
    room_tiers: list[str] = Field(default_factory=list, max_length=20)
    emergency_available: bool | None = None
    cashless_schemes: list[str] = Field(default_factory=list, max_length=20)
    abdm_enabled: bool | None = None
    rating: float | None = Field(default=None, ge=0, le=5)
    operating_hours: str | None = Field(default=None, max_length=100)
    source: DataSource | None = None
    data_status: DataStatus | None = None
    last_verified: date | None = None

    @field_validator("name")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        return _check_phone(value)

    @model_validator(mode="after")
    def validate_coord_pair(self) -> AdminHospitalUpdateRequest:
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class AdminCostUpdateRequest(BaseModel):
    """Full-update payload for PUT /api/admin/costs/{cost_id}."""

    model_config = ConfigDict(extra="forbid")

    hospital_id: str | None = Field(default=None, max_length=100)
    hospital_category: HospitalCategory | None = Field(
        default=None,
        description="Hospital ownership category: govt, trust, private, or corporate.",
    )
    city_tier: str | None = Field(default=None, max_length=30)
    specialty: str | None = Field(default=None, max_length=100)
    treatment_name: str = Field(..., min_length=1, max_length=150)
    treatment_type: str | None = Field(default=None, max_length=50)
    room_category: str | None = Field(default=None, max_length=50)
    cost_min_inr: float = Field(..., ge=0)
    cost_expected_inr: float = Field(..., ge=0)
    cost_max_inr: float = Field(..., ge=0)
    est_diagnostics_inr: float | None = Field(default=None, ge=0)
    est_medicines_inr: float | None = Field(default=None, ge=0)
    est_followup_inr: float | None = Field(default=None, ge=0)
    confidence_level: ConfidenceLevel
    data_source: str = Field(..., min_length=1, max_length=100)
    source: DataSource | None = None
    data_status: DataStatus | None = None
    last_verified: date | None = None

    @field_validator("hospital_id")
    @classmethod
    def check_hospital_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not _SAFE_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid hospital_id format.")
        return cleaned

    @field_validator("treatment_name", "data_source")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @model_validator(mode="after")
    def validate_range(self) -> AdminCostUpdateRequest:
        if not (self.cost_min_inr <= self.cost_expected_inr <= self.cost_max_inr):
            raise ValueError(
                "Cost range must satisfy cost_min_inr <= cost_expected_inr <= cost_max_inr."
            )
        return self


class AdminAnalyticsData(BaseModel):
    """Aggregate-only catalog counts; contains NO personal or patient data."""

    catalog_counts: dict[str, Any]
    distributions: dict[str, dict[str, int]] = Field(default_factory=dict)
    usage_events_status: Literal["unavailable"] = "unavailable"
    notes: list[str] = Field(default_factory=list)
