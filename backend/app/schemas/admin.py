"""Schemas for Backend Module 5: Admin CRUD and aggregate-only analytics."""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.common import DataSource, DataStatus
from app.schemas.cost import ConfidenceLevel
from app.schemas.coverage import InsuranceRule
from app.schemas.emergency import Ambulance, BloodBank
from app.schemas.facility import DiagnosticLab, Doctor, HospitalCategory, LabTestPrice
from app.schemas.records import JanAushadhiStore, Medicine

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


class AdminLoginRequest(BaseModel):
    """Payload for POST /api/admin/login."""

    model_config = ConfigDict(extra="forbid")

    login_id: str = Field(..., min_length=1, max_length=200)
    password: str = Field(..., min_length=1, max_length=256)

    @field_validator("login_id")
    @classmethod
    def strip_login_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("login_id must not be empty.")
        return cleaned


class AdminLoginResponse(BaseModel):
    """Returned after verifying admin login ID and password."""

    token: str
    admin_id: str
    auth_method: Literal["password"] = "password"
    expires_at: datetime


class AdminSessionInfo(BaseModel):
    """Current authenticated admin identity info."""

    admin_id: str
    email: str | None = None
    name: str | None = None
    auth_provider: str


class AdminLabCreateRequest(BaseModel):
    """Payload for POST /api/admin/labs."""

    model_config = ConfigDict(extra="forbid")

    lab_id: str = Field(..., min_length=1, max_length=100)
    name: str = Field(..., min_length=1, max_length=200)
    lab_type: str = Field(..., min_length=1, max_length=60)
    address: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    phone: str | None = Field(default=None, max_length=25)
    home_collection: bool | None = None
    nabl_accredited: bool | None = None
    report_turnaround_hrs: float | None = Field(default=None, ge=0, le=720)
    operating_hours: str | None = Field(default=None, max_length=100)
    source: DataSource | None = None
    data_status: DataStatus | None = None
    last_verified: date | None = None

    @field_validator("lab_id")
    @classmethod
    def check_lab_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not _SAFE_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid lab_id format.")
        return cleaned

    @field_validator("name", "lab_type")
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
    def validate_coord_pair(self) -> AdminLabCreateRequest:
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class AdminLabUpdateRequest(BaseModel):
    """Full-update payload for PUT /api/admin/labs/{lab_id}."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=200)
    lab_type: str = Field(..., min_length=1, max_length=60)
    address: str | None = Field(default=None, max_length=300)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    phone: str | None = Field(default=None, max_length=25)
    home_collection: bool | None = None
    nabl_accredited: bool | None = None
    report_turnaround_hrs: float | None = Field(default=None, ge=0, le=720)
    operating_hours: str | None = Field(default=None, max_length=100)
    source: DataSource | None = None
    data_status: DataStatus | None = None
    last_verified: date | None = None

    @field_validator("name", "lab_type")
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
    def validate_coord_pair(self) -> AdminLabUpdateRequest:
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class AdminLabTestCreateRequest(BaseModel):
    """Payload for POST /api/admin/labs/{lab_id}/tests."""

    model_config = ConfigDict(extra="forbid")

    test_id: str = Field(..., min_length=1, max_length=100)
    test_name: str = Field(..., min_length=1, max_length=150)
    category: str = Field(..., min_length=1, max_length=60)
    lab_price_inr: float = Field(..., ge=0)
    avg_hospital_price_inr: float | None = Field(default=None, ge=0)
    fasting_required: bool | None = None
    source: DataSource | None = None
    data_status: DataStatus | None = None
    last_verified: date | None = None

    @field_validator("test_id")
    @classmethod
    def check_test_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not _SAFE_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid test_id format.")
        return cleaned

    @field_validator("test_name", "category")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned


class AdminLabWithTests(DiagnosticLab):
    """Diagnostic lab record bundled with its test price records for admin."""

    tests: list[LabTestPrice] = Field(default_factory=list)
    test_count: int = 0


class AdminDoctorItem(Doctor):
    """Doctor record enriched with associated hospital name for admin tables."""

    hospital_name: str | None = None
    hospital_category: str | None = None


class AdminRegisteredUserItem(BaseModel):
    """Safe account metadata and aggregate counts for a registered user."""

    user_id: str
    name: str | None = None
    email: str | None = None
    auth_provider: str = "google"
    preferred_lang: str = "en"
    privacy_consent_accepted: bool = False
    consent_timestamp: datetime | None = None
    created_at: datetime | None = None
    members_count: int = 0
    plans_count: int = 0
    reminders_count: int = 0
    records_count: int = 0
    shares_count: int = 0


class AdminUsersResponseData(BaseModel):
    """Registered user listing bundled with DB connection status."""

    db_available: bool
    users: list[AdminRegisteredUserItem] = Field(default_factory=list)
    message: str | None = None


class AdminOverviewData(BaseModel):
    """Extended admin overview metrics across catalog and user DB."""

    catalog_counts: dict[str, int]
    hospital_categories: dict[str, int]
    lab_types: dict[str, int]
    user_db_available: bool
    user_counts: dict[str, int]
    repository_backend: str
    notes: list[str] = Field(default_factory=list)


class AdminCatalogBundle(BaseModel):
    """Complete read-only snapshot of rules, medicines, stores, and emergency directory."""

    insurance_rules: list[InsuranceRule] = Field(default_factory=list)
    medicines: list[Medicine] = Field(default_factory=list)
    jan_aushadhi_stores: list[JanAushadhiStore] = Field(default_factory=list)
    ambulances: list[Ambulance] = Field(default_factory=list)
    blood_banks: list[BloodBank] = Field(default_factory=list)
