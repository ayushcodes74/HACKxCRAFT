"""Admin CRUD and aggregate-only analytics service (Backend Module 5)."""

from __future__ import annotations

from app.config import Settings
from app.exceptions import ConflictError, NotFoundError, ServiceUnavailableError
from app.repositories.base import FacilityRepository
from app.repositories.cost_coverage_base import CostCoverageRepository
from app.repositories.emergency_symptoms_base import EmergencySymptomRepository
from app.repositories.medicine_base import MedicineStoreRepository
from app.schemas.admin import (
    AdminAnalyticsData,
    AdminCostUpdateRequest,
    AdminHospitalCreateRequest,
    AdminHospitalUpdateRequest,
)
from app.schemas.common import ApiResponse, DataSource, DataStatus, ResponseMeta
from app.schemas.cost import TreatmentCostRecord
from app.schemas.facility import Hospital
from app.services.metadata import build_response_meta


def _resolve_mutation_provenance(
    settings: Settings,
    requested_source: DataSource | None,
    requested_status: DataStatus | None,
) -> tuple[DataSource, DataStatus, list[str]]:
    """Keep demo-mode mutations unmistakably labeled synthetic and non-persistent."""
    notes: list[str] = []
    if settings.repository_backend in {"demo", "data"}:
        is_demo = settings.repository_backend == "demo"
        source: DataSource = "synthetic_demo" if is_demo else (requested_source or "curated_public")
        data_status: DataStatus = "synthetic" if is_demo else "unverified"
        notes.append(
            f"Mutation applied to in-memory '{settings.repository_backend}' catalog repository only; "
            "changes are NOT persistent (not saved to CSV/database) across restarts or workers, and do not affect /api/ai/*."
        )
        if requested_source == "provider_supplied" or requested_status == "verified":
            notes.append(
                "Requested provider_supplied/verified metadata was downgraded because "
                "no persistent verified catalog backend is connected."
            )
            if is_demo:
                source = "synthetic_demo"
            data_status = "synthetic" if is_demo else "unverified"
        return source, data_status, notes

    source = requested_source or "curated_public"
    data_status = requested_status or "unverified"
    if data_status == "verified" and source != "provider_supplied":
        data_status = "unverified"
        notes.append(
            "Only provider_supplied records are marked verified automatically; "
            "status set to unverified."
        )
    return source, data_status, notes


def create_hospital(
    facility_repo: FacilityRepository,
    settings: Settings,
    payload: AdminHospitalCreateRequest,
) -> ApiResponse[Hospital]:
    source, data_status, notes = _resolve_mutation_provenance(
        settings, payload.source, payload.data_status
    )
    hospital_data = payload.model_dump(exclude={"source", "data_status", "last_verified"})
    last_verified = None if data_status == "synthetic" else payload.last_verified

    hospital = Hospital(
        **hospital_data,
        source=source,
        data_status=data_status,
        last_verified=last_verified,
    )
    try:
        created = facility_repo.create_hospital(hospital)
    except NotImplementedError as exc:
        raise ServiceUnavailableError(
            code="repository_read_only",
            message="The configured facility repository does not support admin writes.",
            details={},
        ) from exc
    if created is None:
        raise ConflictError(
            code="hospital_already_exists",
            message=f"Hospital '{payload.hospital_id}' already exists.",
            details={"hospital_id": payload.hospital_id},
        )
    meta = build_response_meta([created], extra_notes=notes)
    return ApiResponse(data=created, meta=meta, error=None)


def update_hospital(
    facility_repo: FacilityRepository,
    settings: Settings,
    hospital_id: str,
    payload: AdminHospitalUpdateRequest,
) -> ApiResponse[Hospital]:
    source, data_status, notes = _resolve_mutation_provenance(
        settings, payload.source, payload.data_status
    )
    hospital_data = payload.model_dump(exclude={"source", "data_status", "last_verified"})
    last_verified = None if data_status == "synthetic" else payload.last_verified

    hospital = Hospital(
        hospital_id=hospital_id,
        **hospital_data,
        source=source,
        data_status=data_status,
        last_verified=last_verified,
    )
    try:
        updated = facility_repo.update_hospital(hospital_id, hospital)
    except NotImplementedError as exc:
        raise ServiceUnavailableError(
            code="repository_read_only",
            message="The configured facility repository does not support admin writes.",
            details={},
        ) from exc
    if updated is None:
        raise NotFoundError(
            code="hospital_not_found",
            message=f"Hospital '{hospital_id}' was not found.",
            details={"hospital_id": hospital_id},
        )
    meta = build_response_meta([updated], extra_notes=notes)
    return ApiResponse(data=updated, meta=meta, error=None)


def update_cost_record(
    cost_repo: CostCoverageRepository,
    settings: Settings,
    cost_id: str,
    payload: AdminCostUpdateRequest,
) -> ApiResponse[TreatmentCostRecord]:
    source, data_status, notes = _resolve_mutation_provenance(
        settings, payload.source, payload.data_status
    )
    record_data = payload.model_dump(exclude={"source", "data_status", "last_verified"})
    last_verified = None if data_status == "synthetic" else payload.last_verified

    record = TreatmentCostRecord(
        cost_id=cost_id,
        **record_data,
        source=source,
        data_status=data_status,
        last_verified=last_verified,
    )
    try:
        updated = cost_repo.update_cost_record(cost_id, record)
    except NotImplementedError as exc:
        raise ServiceUnavailableError(
            code="repository_read_only",
            message="The configured cost repository does not support admin writes.",
            details={},
        ) from exc
    if updated is None:
        raise NotFoundError(
            code="cost_record_not_found",
            message=f"Cost record '{cost_id}' was not found.",
            details={"cost_id": cost_id},
        )
    meta = build_response_meta([updated], extra_notes=notes)
    return ApiResponse(data=updated, meta=meta, error=None)


def get_aggregate_analytics(
    *,
    facility_repo: FacilityRepository,
    cost_repo: CostCoverageRepository,
    med_repo: MedicineStoreRepository,
    emergency_repo: EmergencySymptomRepository,
    settings: Settings,
) -> ApiResponse[AdminAnalyticsData]:
    """Return strictly aggregate catalog counts; NO personal or user data."""
    hospitals = facility_repo.list_hospitals()
    emergency_hospitals = sum(1 for h in hospitals if h.emergency_available is True)
    hospital_categories = {
        category: sum(1 for h in hospitals if h.category == category)
        for category in ("govt", "trust", "private", "corporate")
    }
    labs = facility_repo.list_labs()
    lab_types = {}
    for lab in labs:
        lab_types[lab.lab_type] = lab_types.get(lab.lab_type, 0) + 1
    cost_records = cost_repo.list_cost_records()
    city_tiers = {}
    for cost in cost_records:
        tier = cost.city_tier or "unspecified"
        city_tiers[tier] = city_tiers.get(tier, 0) + 1
    counts = {
        "total_hospitals": len(hospitals),
        "total_emergency_hospitals": emergency_hospitals,
        "total_doctors": facility_repo.count_doctors(),
        "total_labs": len(labs),
        "total_cost_records": len(cost_records),
        "total_insurance_rules": len(cost_repo.list_insurance_rules()),
        "total_medicines": len(med_repo.list_medicines()),
        "total_jan_aushadhi_stores": len(med_repo.list_jan_aushadhi_stores()),
        "total_ambulances": len(emergency_repo.list_ambulances()),
        "total_blood_banks": len(emergency_repo.list_blood_banks()),
    }
    notes = [
        "Aggregate catalog counts only; no patient names, emails, health conditions, "
        "prescriptions, or policy numbers are exposed.",
        "Usage, traffic, and savings event analytics are unavailable because no "
        "event-tracking dataset is connected in this repository.",
    ]
    if settings.repository_backend == "demo":
        notes.append(
            "Counts reflect the local synthetic demo in-memory repositories only."
        )
    data = AdminAnalyticsData(
        catalog_counts=counts,
        distributions={
            "hospital_category": hospital_categories,
            "lab_type": lab_types,
            "cost_city_tier": city_tiers,
        },
        usage_events_status="unavailable",
        notes=notes,
    )
    meta = ResponseMeta(
        source="synthetic_demo" if settings.repository_backend == "demo" else "curated_public",
        data_status="synthetic" if settings.repository_backend == "demo" else "unverified",
        last_verified=None,
        notes=notes,
    )
    return ApiResponse(data=data, meta=meta, error=None)
