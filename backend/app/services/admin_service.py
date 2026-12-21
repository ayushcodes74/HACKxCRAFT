"""Admin CRUD and aggregate-only analytics service (Backend Module 5)."""

from __future__ import annotations

import hmac
from datetime import datetime, timezone

from app.config import Settings
from app.exceptions import ConflictError, NotFoundError, ServiceUnavailableError, UnauthorizedError
from app.repositories.base import FacilityRepository
from app.repositories.cost_coverage_base import CostCoverageRepository
from app.repositories.emergency_symptoms_base import EmergencySymptomRepository
from app.repositories.medicine_base import MedicineStoreRepository
from app.repositories.user_data_base import UserDataRepository
from app.schemas.admin import (
    AdminAnalyticsData,
    AdminCatalogBundle,
    AdminCostUpdateRequest,
    AdminDoctorItem,
    AdminHospitalCreateRequest,
    AdminHospitalUpdateRequest,
    AdminLabCreateRequest,
    AdminLabTestCreateRequest,
    AdminLabUpdateRequest,
    AdminLabWithTests,
    AdminLoginRequest,
    AdminLoginResponse,
    AdminOverviewData,
    AdminRegisteredUserItem,
    AdminUsersResponseData,
)
from app.schemas.common import ApiResponse, DataSource, DataStatus, ResponseMeta
from app.schemas.cost import TreatmentCostRecord
from app.schemas.facility import DiagnosticLab, Hospital, LabTestPrice
from app.services.auth import (
    is_admin_password_login_configured,
    issue_admin_session_token,
    verify_admin_password,
)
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


def login_with_password(
    settings: Settings,
    payload: AdminLoginRequest,
) -> ApiResponse[AdminLoginResponse]:
    """Verify configured ADMIN_LOGIN_ID + ADMIN_PASSWORD_HASH/ADMIN_PASSWORD."""
    if not is_admin_password_login_configured(settings):
        raise ServiceUnavailableError(
            code="admin_login_not_configured",
            message=(
                "Admin login ID/password is not configured on this server. "
                "Set ADMIN_LOGIN_ID and ADMIN_PASSWORD_HASH in backend/.env."
            ),
            details={},
        )
    expected_id = (settings.admin_login_id or "").strip().lower()
    provided_id = payload.login_id.strip().lower()
    id_ok = hmac.compare_digest(
        provided_id.encode("utf-8"), expected_id.encode("utf-8")
    )
    pw_ok = verify_admin_password(payload.password, settings)
    if not (id_ok and pw_ok):
        raise UnauthorizedError(
            code="invalid_credentials",
            message="Invalid admin login ID or password.",
            details={},
        )
    token, exp_ts = issue_admin_session_token(settings.admin_login_id or expected_id, settings)
    data = AdminLoginResponse(
        token=token,
        admin_id=settings.admin_login_id or expected_id,
        expires_at=datetime.fromtimestamp(exp_ts, tz=timezone.utc),
    )
    meta = ResponseMeta(
        source="provider_supplied",
        data_status="verified",
        last_verified=None,
        notes=["Signed server-side admin session token issued (8-hour expiry)."],
    )
    return ApiResponse(data=data, meta=meta, error=None)


def list_hospitals_admin(
    facility_repo: FacilityRepository,
) -> ApiResponse[list[Hospital]]:
    hospitals = facility_repo.list_hospitals()
    return ApiResponse(data=hospitals, meta=build_response_meta(hospitals), error=None)


def list_labs_admin(
    facility_repo: FacilityRepository,
) -> ApiResponse[list[AdminLabWithTests]]:
    labs = facility_repo.list_labs()
    all_tests = facility_repo.list_lab_test_prices()
    tests_by_lab: dict[str, list[LabTestPrice]] = {}
    for t in all_tests:
        tests_by_lab.setdefault(t.lab_id, []).append(t)
    items = [
        AdminLabWithTests(
            **lab.model_dump(),
            tests=tests_by_lab.get(lab.lab_id, []),
            test_count=len(tests_by_lab.get(lab.lab_id, [])),
        )
        for lab in labs
    ]
    return ApiResponse(data=items, meta=build_response_meta(labs), error=None)


def create_lab(
    facility_repo: FacilityRepository,
    settings: Settings,
    payload: AdminLabCreateRequest,
) -> ApiResponse[DiagnosticLab]:
    source, data_status, notes = _resolve_mutation_provenance(
        settings, payload.source, payload.data_status
    )
    lab_data = payload.model_dump(exclude={"source", "data_status", "last_verified"})
    last_verified = None if data_status == "synthetic" else payload.last_verified
    lab = DiagnosticLab(
        **lab_data,
        source=source,
        data_status=data_status,
        last_verified=last_verified,
    )
    try:
        created = facility_repo.create_lab(lab)
    except NotImplementedError as exc:
        raise ServiceUnavailableError(
            code="repository_read_only",
            message="The configured facility repository does not support admin lab writes.",
            details={},
        ) from exc
    if created is None:
        raise ConflictError(
            code="lab_already_exists",
            message=f"Diagnostic lab '{payload.lab_id}' already exists.",
            details={"lab_id": payload.lab_id},
        )
    return ApiResponse(data=created, meta=build_response_meta([created], extra_notes=notes), error=None)


def update_lab(
    facility_repo: FacilityRepository,
    settings: Settings,
    lab_id: str,
    payload: AdminLabUpdateRequest,
) -> ApiResponse[DiagnosticLab]:
    source, data_status, notes = _resolve_mutation_provenance(
        settings, payload.source, payload.data_status
    )
    lab_data = payload.model_dump(exclude={"source", "data_status", "last_verified"})
    last_verified = None if data_status == "synthetic" else payload.last_verified
    lab = DiagnosticLab(
        lab_id=lab_id,
        **lab_data,
        source=source,
        data_status=data_status,
        last_verified=last_verified,
    )
    try:
        updated = facility_repo.update_lab(lab_id, lab)
    except NotImplementedError as exc:
        raise ServiceUnavailableError(
            code="repository_read_only",
            message="The configured facility repository does not support admin lab writes.",
            details={},
        ) from exc
    if updated is None:
        raise NotFoundError(
            code="lab_not_found",
            message=f"Diagnostic lab '{lab_id}' was not found.",
            details={"lab_id": lab_id},
        )
    return ApiResponse(data=updated, meta=build_response_meta([updated], extra_notes=notes), error=None)


def add_lab_test(
    facility_repo: FacilityRepository,
    settings: Settings,
    lab_id: str,
    payload: AdminLabTestCreateRequest,
) -> ApiResponse[LabTestPrice]:
    if not any(lab.lab_id == lab_id for lab in facility_repo.list_labs()):
        raise NotFoundError(
            code="lab_not_found",
            message=f"Diagnostic lab '{lab_id}' was not found.",
            details={"lab_id": lab_id},
        )
    source, data_status, notes = _resolve_mutation_provenance(
        settings, payload.source, payload.data_status
    )
    test_data = payload.model_dump(exclude={"source", "data_status", "last_verified"})
    last_verified = None if data_status == "synthetic" else payload.last_verified
    test = LabTestPrice(
        lab_id=lab_id,
        **test_data,
        source=source,
        data_status=data_status,
        last_verified=last_verified,
    )
    try:
        created = facility_repo.add_lab_test_price(test)
    except NotImplementedError as exc:
        raise ServiceUnavailableError(
            code="repository_read_only",
            message="The configured facility repository does not support adding lab test prices.",
            details={},
        ) from exc
    if created is None:
        raise ConflictError(
            code="test_already_exists",
            message=f"Test price record '{payload.test_id}' already exists.",
            details={"test_id": payload.test_id},
        )
    return ApiResponse(data=created, meta=build_response_meta([created], extra_notes=notes), error=None)


def list_doctors_admin(
    facility_repo: FacilityRepository,
) -> ApiResponse[list[AdminDoctorItem]]:
    hospitals = {h.hospital_id: h for h in facility_repo.list_hospitals()}
    doctors = facility_repo.list_all_doctors()
    items = [
        AdminDoctorItem(
            **d.model_dump(),
            hospital_name=hospitals[d.hospital_id].name if d.hospital_id in hospitals else None,
            hospital_category=(
                hospitals[d.hospital_id].category if d.hospital_id in hospitals else None
            ),
        )
        for d in doctors
    ]
    return ApiResponse(data=items, meta=build_response_meta(doctors), error=None)


def _safe_list_users(
    user_repo: UserDataRepository | None,
) -> tuple[bool, list[AdminRegisteredUserItem], str | None]:
    if user_repo is None:
        return (
            False,
            [],
            "User database is not connected. Configure DATABASE_URL in backend/.env to view registered users.",
        )
    try:
        raw_rows = user_repo.list_users_for_admin()
        items = [AdminRegisteredUserItem(**row) for row in raw_rows]
        return True, items, None
    except NotImplementedError:
        return False, [], "Active user repository does not support admin user listing."
    except Exception as exc:
        return False, [], f"Could not query registered users: {type(exc).__name__}"


def list_registered_users_admin(
    user_repo: UserDataRepository | None,
) -> ApiResponse[AdminUsersResponseData]:
    db_ok, users, msg = _safe_list_users(user_repo)
    notes = [
        "Account metadata and activity counts only; OCR text, prescriptions, "
        "and medical record contents are not exposed here."
    ]
    if msg:
        notes.append(msg)
    data = AdminUsersResponseData(db_available=db_ok, users=users, message=msg)
    meta = ResponseMeta(
        source="provider_supplied" if db_ok else "synthetic_demo",
        data_status="unverified",
        last_verified=None,
        notes=notes,
    )
    return ApiResponse(data=data, meta=meta, error=None)


def list_costs_admin(
    cost_repo: CostCoverageRepository,
) -> ApiResponse[list[TreatmentCostRecord]]:
    records = cost_repo.list_cost_records()
    return ApiResponse(data=records, meta=build_response_meta(records), error=None)


def get_catalog_bundle_admin(
    *,
    cost_repo: CostCoverageRepository,
    med_repo: MedicineStoreRepository,
    emergency_repo: EmergencySymptomRepository,
) -> ApiResponse[AdminCatalogBundle]:
    rules = cost_repo.list_insurance_rules()
    meds = med_repo.list_medicines()
    stores = med_repo.list_jan_aushadhi_stores()
    ambulances = emergency_repo.list_ambulances()
    blood_banks = emergency_repo.list_blood_banks()
    bundle = AdminCatalogBundle(
        insurance_rules=rules,
        medicines=meds,
        jan_aushadhi_stores=stores,
        ambulances=ambulances,
        blood_banks=blood_banks,
    )
    meta = ResponseMeta(
        source="curated_public",
        data_status="unverified",
        last_verified=None,
        notes=["Full read-only snapshot of rules, medicines, Jan Aushadhi stores, and emergency directories."],
    )
    return ApiResponse(data=bundle, meta=meta, error=None)


def get_overview_admin(
    *,
    facility_repo: FacilityRepository,
    cost_repo: CostCoverageRepository,
    med_repo: MedicineStoreRepository,
    emergency_repo: EmergencySymptomRepository,
    user_repo: UserDataRepository | None,
    settings: Settings,
) -> ApiResponse[AdminOverviewData]:
    hospitals = facility_repo.list_hospitals()
    labs = facility_repo.list_labs()
    test_prices = facility_repo.list_lab_test_prices()
    hospital_categories: dict[str, int] = {}
    for h in hospitals:
        cat = str(h.category)
        hospital_categories[cat] = hospital_categories.get(cat, 0) + 1
    lab_types: dict[str, int] = {}
    for lab in labs:
        lt = str(lab.lab_type or "other")
        lab_types[lt] = lab_types.get(lt, 0) + 1

    db_ok, users, user_msg = _safe_list_users(user_repo)
    user_counts = {
        "total_users": len(users),
        "consented_users": sum(1 for u in users if u.privacy_consent_accepted),
        "total_members": sum(u.members_count for u in users),
        "total_plans": sum(u.plans_count for u in users),
        "total_reminders": sum(u.reminders_count for u in users),
        "total_records": sum(u.records_count for u in users),
        "total_shares": sum(u.shares_count for u in users),
    }

    catalog_counts = {
        "total_hospitals": len(hospitals),
        "total_emergency_hospitals": sum(1 for h in hospitals if h.emergency_available is True),
        "total_doctors": facility_repo.count_doctors(),
        "total_labs": len(labs),
        "total_lab_tests": len(test_prices),
        "total_cost_records": len(cost_repo.list_cost_records()),
        "total_insurance_rules": len(cost_repo.list_insurance_rules()),
        "total_medicines": len(med_repo.list_medicines()),
        "total_jan_aushadhi_stores": len(med_repo.list_jan_aushadhi_stores()),
        "total_ambulances": len(emergency_repo.list_ambulances()),
        "total_blood_banks": len(emergency_repo.list_blood_banks()),
    }
    notes = [
        f"Catalog mutations in '{settings.repository_backend}' mode stay in memory until restart "
        "(do not overwrite data/*.csv).",
    ]
    if user_msg:
        notes.append(user_msg)
    data = AdminOverviewData(
        catalog_counts=catalog_counts,
        hospital_categories=hospital_categories,
        lab_types=lab_types,
        user_db_available=db_ok,
        user_counts=user_counts,
        repository_backend=settings.repository_backend,
        notes=notes,
    )
    meta = ResponseMeta(
        source="synthetic_demo" if settings.repository_backend == "demo" else "curated_public",
        data_status="synthetic" if settings.repository_backend == "demo" else "unverified",
        last_verified=None,
        notes=notes,
    )
    return ApiResponse(data=data, meta=meta, error=None)
