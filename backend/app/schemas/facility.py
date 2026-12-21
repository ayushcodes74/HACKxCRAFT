"""Resource schemas for hospitals, doctors, diagnostic labs, and lab test prices."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from app.schemas.common import ProvenanceMixin

HospitalCategory = Literal["govt", "trust", "private", "corporate"]


class Doctor(ProvenanceMixin):
    """Doctor record associated with a hospital."""

    doctor_id: str = Field(..., description="Unique doctor identifier.")
    hospital_id: str = Field(..., description="Associated hospital identifier.")
    name: str = Field(..., description="Doctor display name.")
    specialty: str = Field(..., description="Primary medical specialty.")
    qualification: str | None = Field(
        default=None, description="Qualifications/degrees if known, else null."
    )
    experience_years: int | None = Field(
        default=None, ge=0, description="Reported years of experience if known."
    )
    consultation_fee_inr: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Indicative consultation fee in INR, or null when unknown. "
            "Not derived from PM-JAY/CGHS package rates."
        ),
    )
    languages: list[str] = Field(
        default_factory=list, description="Languages spoken if known."
    )
    availability_days: list[str] = Field(
        default_factory=list,
        description="Reported availability days if known (may be synthetic/unverified).",
    )
    timing_slot: str | None = Field(
        default=None,
        description="Reported timing slot if known (may be synthetic/unverified).",
    )


class Hospital(ProvenanceMixin):
    """Core hospital resource matching the agreed Arogya data specification."""

    hospital_id: str = Field(..., description="Unique hospital identifier.")
    name: str = Field(..., description="Hospital display name.")
    category: HospitalCategory = Field(
        ...,
        description=(
            "Hospital ownership category: govt, trust, private, or corporate. "
            "Medical specialties belong in the separate 'specialties' field."
        ),
    )
    address: str | None = Field(default=None, description="Street address if known.")
    latitude: float | None = Field(
        default=None, ge=-90, le=90, description="Latitude in decimal degrees if known."
    )
    longitude: float | None = Field(
        default=None,
        ge=-180,
        le=180,
        description="Longitude in decimal degrees if known.",
    )
    phone: str | None = Field(default=None, description="Contact phone number if known.")
    specialties: list[str] = Field(
        default_factory=list, description="Listed medical specialties."
    )
    facilities: list[str] = Field(
        default_factory=list, description="Listed hospital facilities and equipment."
    )
    room_tiers: list[str] = Field(
        default_factory=list,
        description="Listed room tier names (no unverified/derived room pricing).",
    )
    emergency_available: bool | None = Field(
        default=None,
        description="Whether emergency services are reported available; null if unknown.",
    )
    cashless_schemes: list[str] = Field(
        default_factory=list,
        description="Listed cashless schemes (e.g., PM-JAY, CGHS) if known.",
    )
    abdm_enabled: bool | None = Field(
        default=None,
        description=(
            "Stored facility flag indicating ABDM enablement; null if unknown. "
            "Does not prove live record-sharing integration unless externally verified."
        ),
    )
    rating: float | None = Field(
        default=None,
        ge=0,
        le=5,
        description="Reported rating (0-5) if available, else null. Never imputed.",
    )
    operating_hours: str | None = Field(
        default=None, description="Reported operating hours if known, else null."
    )


class HospitalWithDoctors(Hospital):
    """Hospital response including nested doctors and optional straight-line distance."""

    distance_km: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Approximate straight-line (Haversine) distance in km from query lat/lng. "
            "Omitted when coordinates are not supplied; not driving distance."
        ),
    )
    doctors: list[Doctor] = Field(
        default_factory=list,
        description="Associated doctors (filtered by specialty when requested).",
    )


class DiagnosticLab(ProvenanceMixin):
    """Core diagnostic lab resource matching the agreed Arogya data specification."""

    lab_id: str = Field(..., description="Unique diagnostic lab identifier.")
    name: str = Field(..., description="Diagnostic lab display name.")
    lab_type: str = Field(
        ..., description="Lab type (e.g., pathology, imaging, full_service)."
    )
    address: str | None = Field(default=None, description="Street address if known.")
    latitude: float | None = Field(
        default=None, ge=-90, le=90, description="Latitude in decimal degrees if known."
    )
    longitude: float | None = Field(
        default=None,
        ge=-180,
        le=180,
        description="Longitude in decimal degrees if known.",
    )
    phone: str | None = Field(default=None, description="Contact phone number if known.")
    home_collection: bool | None = Field(
        default=None,
        description="Whether home sample collection is reported available; null if unknown.",
    )
    nabl_accredited: bool | None = Field(
        default=None,
        description="Stored NABL accreditation flag; null if unknown.",
    )
    report_turnaround_hrs: float | None = Field(
        default=None,
        ge=0,
        description="Typical report turnaround time in hours if known; null if unknown.",
    )
    operating_hours: str | None = Field(
        default=None, description="Reported operating hours if known; null if unknown."
    )


class LabTestPrice(ProvenanceMixin):
    """Raw diagnostic test price record for a lab."""

    test_id: str = Field(..., description="Unique test-price record identifier.")
    lab_id: str = Field(..., description="Associated diagnostic lab identifier.")
    test_name: str = Field(..., description="Diagnostic test name.")
    category: str = Field(..., description="Test category (e.g., blood_panel, imaging).")
    lab_price_inr: float | None = Field(
        default=None,
        ge=0,
        description="Reported lab price in INR, or null when unknown.",
    )
    avg_hospital_price_inr: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Reference average hospital price in INR, or null when unknown. "
            "Not derived by multiplying PM-JAY/CGHS rates."
        ),
    )
    fasting_required: bool | None = Field(
        default=None,
        description="Whether fasting is required prior to the test; null if unknown.",
    )


class LabTestPriceWithSavings(LabTestPrice):
    """Lab test price record enriched with savings only when both prices exist."""

    savings_inr: float | None = Field(
        default=None,
        description=(
            "avg_hospital_price_inr - lab_price_inr when both prices are known; "
            "otherwise null."
        ),
    )
    savings_percent: float | None = Field(
        default=None,
        description=(
            "Percentage difference relative to avg_hospital_price_inr when both prices "
            "are known and avg_hospital_price_inr > 0; otherwise null."
        ),
    )


class LabWithTests(DiagnosticLab):
    """Diagnostic lab response including matching test-price records and optional distance."""

    distance_km: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Approximate straight-line (Haversine) distance in km from query lat/lng. "
            "Omitted when coordinates are not supplied; not driving distance."
        ),
    )
    tests: list[LabTestPriceWithSavings] = Field(
        default_factory=list,
        description="Matching lab test price records.",
    )
