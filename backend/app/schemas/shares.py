"""Pydantic schemas for temporary QR-based doctor sharing."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

ShareExpiryMinutes = Literal[15, 60, 1440, 10080]
ShareStatus = Literal["active", "expired", "revoked"]

_SAFE_REPORT_ID_RE = re.compile(r"^[A-Za-z0-9_\-:.]{1,100}$")
_SAFE_MEMBER_ID_RE = re.compile(r"^[A-Za-z0-9_\-:.]{1,100}$")

DOCTOR_SHARE_DISCLAIMER = (
    "Read-only temporary medical summary explicitly shared by the patient. "
    "This view does not expose the patient's full account, login details, insurance "
    "policies, or unselected records. Verify clinical details directly before treatment."
)


class SharedReportInput(BaseModel):
    """Explicitly selected report snapshot provided by the owning patient."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(..., min_length=1, max_length=100)
    title: str = Field(..., min_length=1, max_length=200)
    date: str | None = Field(default=None, max_length=32)
    type: str = Field(default="lab_report", min_length=1, max_length=40)
    summary: str | None = Field(default=None, max_length=1500)
    source: str | None = Field(default=None, max_length=120)
    raw_text: str | None = Field(default=None, max_length=6000)
    vault_record_id: str | None = Field(default=None, max_length=100)

    @field_validator("id")
    @classmethod
    def check_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or not _SAFE_REPORT_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid report identifier format.")
        return cleaned

    @field_validator("vault_record_id")
    @classmethod
    def check_vault_record_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not _SAFE_REPORT_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid vault record identifier format.")
        return cleaned

    @field_validator("title", "type")
    @classmethod
    def strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be blank.")
        return cleaned

    @field_validator("date", "summary", "source", "raw_text")
    @classmethod
    def strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class SharedReportView(BaseModel):
    """Read-only report payload exposed to the doctor via a valid share token."""

    id: str
    title: str
    date: str | None = None
    type: str
    summary: str | None = None
    source: str | None = None
    raw_text: str | None = None
    has_file: bool = False
    original_filename: str | None = None
    mime_type: str | None = None
    file_size_bytes: int | None = None
    file_sha256: str | None = None
    file_url: str | None = None


class ShareBasicProfile(BaseModel):
    """Optional minimal clinical context included only with explicit opt-in."""

    age: int | None = None
    blood_group: str | None = None
    known_conditions: str | None = None


class CreateShareRequest(BaseModel):
    """Create payload for POST /api/shares."""

    model_config = ConfigDict(extra="forbid")

    member_id: str = Field(..., min_length=1, max_length=100)
    label: str | None = Field(default=None, max_length=120)
    patient_display_name: str | None = Field(default=None, max_length=120)
    expires_in_minutes: ShareExpiryMinutes = 60
    include_basic_profile: bool = False
    records: list[SharedReportInput] = Field(..., min_length=1, max_length=20)

    @field_validator("member_id")
    @classmethod
    def check_member_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or not _SAFE_MEMBER_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid member identifier format.")
        return cleaned

    @field_validator("label", "patient_display_name")
    @classmethod
    def strip_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ShareSummary(BaseModel):
    """Owner-facing summary of a share link (never exposes raw token or token_hash)."""

    share_id: str
    member_id: str
    label: str | None = None
    token_hint: str
    patient_display_name: str
    include_basic_profile: bool = False
    record_count: int
    file_count: int = 0
    record_titles: list[str] = Field(default_factory=list)
    status: ShareStatus
    expires_at: datetime
    revoked_at: datetime | None = None
    access_count: int = 0
    last_accessed_at: datetime | None = None
    created_at: datetime


class ShareCreatedData(ShareSummary):
    """Returned ONCE on POST /api/shares with the plaintext share token & path."""

    share_token: str
    share_path: str


class ShareAccessLogItem(BaseModel):
    """Coarse, privacy-safe access event shown to the owning patient."""

    log_id: str
    accessed_at: datetime
    viewer_agent: str
    ip_hash: str


class DoctorShareView(BaseModel):
    """Strictly scoped read-only payload returned to doctors via GET /api/shares/public/{token}."""

    patient_display_name: str
    label: str | None = None
    basic_profile: ShareBasicProfile | None = None
    records: list[SharedReportView]
    created_at: datetime
    expires_at: datetime
    disclaimer: str = DOCTOR_SHARE_DISCLAIMER


class RevokeShareData(BaseModel):
    """Response payload for POST /api/shares/{share_id}/revoke."""

    share_id: str
    status: Literal["revoked"] = "revoked"
    revoked_at: datetime


class RevokeAllSharesData(BaseModel):
    """Response payload for POST /api/shares/revoke-all."""

    revoked_count: int
