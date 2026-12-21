"""Admin authentication, CRUD, catalog inspection, and user overview routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app.config import Settings, get_settings
from app.repositories.base import FacilityRepository
from app.repositories.cost_coverage_base import CostCoverageRepository
from app.repositories.cost_coverage_provider import get_cost_coverage_repository
from app.repositories.emergency_symptoms_base import EmergencySymptomRepository
from app.repositories.emergency_symptoms_provider import get_emergency_symptom_repository
from app.repositories.medicine_base import MedicineStoreRepository
from app.repositories.medicine_provider import get_medicine_store_repository
from app.repositories.provider import get_facility_repository
from app.repositories.user_data_base import UserDataRepository
from app.repositories.user_data_provider import get_user_data_repository
from app.routers.responses import envelope_json_response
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
    AdminSessionInfo,
    AdminUsersResponseData,
)
from app.schemas.common import ApiResponse, ErrorResponse, ResponseMeta
from app.schemas.cost import TreatmentCostRecord
from app.schemas.facility import DiagnosticLab, Hospital, LabTestPrice
from app.services import admin_service
from app.services.auth import VerifiedGoogleIdentity, require_admin_identity
from app.services.rate_limiter import enforce_rate_limit

router = APIRouter(prefix="/api/admin", tags=["Admin"])

_ADMIN_RESPONSES = {
    401: {"model": ErrorResponse, "description": "Missing, invalid, or expired admin token."},
    403: {"model": ErrorResponse, "description": "Authenticated user is not in admin allowlist."},
    503: {"model": ErrorResponse, "description": "Admin auth not configured."},
}


def _get_optional_user_data_repo(
    settings: Settings = Depends(get_settings),
) -> UserDataRepository | None:
    try:
        return get_user_data_repository(settings=settings)
    except Exception:
        return None


@router.post(
    "/login",
    response_model=ApiResponse[AdminLoginResponse],
    responses={
        401: {"model": ErrorResponse, "description": "Invalid admin login ID or password."},
        429: {"model": ErrorResponse, "description": "Too many login attempts."},
        503: {"model": ErrorResponse, "description": "Admin password login not configured."},
    },
    summary="Sign in to Admin Portal with login ID and password",
)
def admin_login(
    payload: AdminLoginRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    enforce_rate_limit(request, scope="admin_login", limit=15, settings=settings)
    return envelope_json_response(admin_service.login_with_password(settings, payload))


@router.get(
    "/session",
    response_model=ApiResponse[AdminSessionInfo],
    responses={**_ADMIN_RESPONSES},
    summary="Verify active admin session",
)
def admin_session(
    admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
) -> JSONResponse:
    data = AdminSessionInfo(
        admin_id=admin.email or admin.google_sub,
        email=admin.email,
        name=admin.name,
        auth_provider=admin.auth_provider,
    )
    meta = ResponseMeta(source="provider_supplied", data_status="verified", last_verified=None)
    return envelope_json_response(ApiResponse(data=data, meta=meta, error=None))


@router.get(
    "/overview",
    response_model=ApiResponse[AdminOverviewData],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="Extended admin overview metrics across catalog and user DB",
)
def get_overview(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    cost_repo: CostCoverageRepository = Depends(get_cost_coverage_repository),
    med_repo: MedicineStoreRepository = Depends(get_medicine_store_repository),
    emergency_repo: EmergencySymptomRepository = Depends(get_emergency_symptom_repository),
    user_repo: UserDataRepository | None = Depends(_get_optional_user_data_repo),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.get_overview_admin(
            facility_repo=facility_repo,
            cost_repo=cost_repo,
            med_repo=med_repo,
            emergency_repo=emergency_repo,
            user_repo=user_repo,
            settings=settings,
        )
    )


@router.get(
    "/hospitals",
    response_model=ApiResponse[list[Hospital]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List all registered hospitals (admin only)",
)
def list_hospitals(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
) -> JSONResponse:
    return envelope_json_response(admin_service.list_hospitals_admin(facility_repo))


@router.post(
    "/hospitals",
    response_model=ApiResponse[Hospital],
    response_model_exclude_unset=True,
    status_code=201,
    responses={**_ADMIN_RESPONSES, 409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Create a hospital record (admin only)",
)
def create_hospital(
    payload: AdminHospitalCreateRequest,
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.create_hospital(facility_repo, settings, payload),
        status_code=201,
    )


@router.put(
    "/hospitals/{hospital_id}",
    response_model=ApiResponse[Hospital],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES, 404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Replace a hospital record (admin only)",
)
def update_hospital(
    hospital_id: str,
    payload: AdminHospitalUpdateRequest,
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.update_hospital(facility_repo, settings, hospital_id, payload)
    )


@router.get(
    "/labs",
    response_model=ApiResponse[list[AdminLabWithTests]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List all registered diagnostic labs and their test prices (admin only)",
)
def list_labs(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
) -> JSONResponse:
    return envelope_json_response(admin_service.list_labs_admin(facility_repo))


@router.post(
    "/labs",
    response_model=ApiResponse[DiagnosticLab],
    response_model_exclude_unset=True,
    status_code=201,
    responses={**_ADMIN_RESPONSES, 409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Create a diagnostic lab record (admin only)",
)
def create_lab(
    payload: AdminLabCreateRequest,
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.create_lab(facility_repo, settings, payload),
        status_code=201,
    )


@router.put(
    "/labs/{lab_id}",
    response_model=ApiResponse[DiagnosticLab],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES, 404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Replace a diagnostic lab record (admin only)",
)
def update_lab(
    lab_id: str,
    payload: AdminLabUpdateRequest,
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.update_lab(facility_repo, settings, lab_id, payload)
    )


@router.post(
    "/labs/{lab_id}/tests",
    response_model=ApiResponse[LabTestPrice],
    response_model_exclude_unset=True,
    status_code=201,
    responses={**_ADMIN_RESPONSES, 404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Add a test price record to a diagnostic lab (admin only)",
)
def add_lab_test(
    lab_id: str,
    payload: AdminLabTestCreateRequest,
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.add_lab_test(facility_repo, settings, lab_id, payload),
        status_code=201,
    )


@router.get(
    "/doctors",
    response_model=ApiResponse[list[AdminDoctorItem]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List all doctors across all hospitals (admin only)",
)
def list_doctors(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
) -> JSONResponse:
    return envelope_json_response(admin_service.list_doctors_admin(facility_repo))


@router.get(
    "/users",
    response_model=ApiResponse[AdminUsersResponseData],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List registered user accounts and activity counts (admin only)",
)
def list_users(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    user_repo: UserDataRepository | None = Depends(_get_optional_user_data_repo),
) -> JSONResponse:
    return envelope_json_response(admin_service.list_registered_users_admin(user_repo))


@router.get(
    "/costs",
    response_model=ApiResponse[list[TreatmentCostRecord]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List all indicative treatment cost records (admin only)",
)
def list_costs(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    cost_repo: CostCoverageRepository = Depends(get_cost_coverage_repository),
) -> JSONResponse:
    return envelope_json_response(admin_service.list_costs_admin(cost_repo))


@router.put(
    "/costs/{cost_id}",
    response_model=ApiResponse[TreatmentCostRecord],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES, 404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Replace an indicative treatment cost record (admin only)",
)
def update_cost_record(
    cost_id: str,
    payload: AdminCostUpdateRequest,
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    cost_repo: CostCoverageRepository = Depends(get_cost_coverage_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.update_cost_record(cost_repo, settings, cost_id, payload)
    )


@router.get(
    "/catalog",
    response_model=ApiResponse[AdminCatalogBundle],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="Read-only snapshot of rules, medicines, stores, and emergency directory (admin only)",
)
def get_catalog_bundle(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    cost_repo: CostCoverageRepository = Depends(get_cost_coverage_repository),
    med_repo: MedicineStoreRepository = Depends(get_medicine_store_repository),
    emergency_repo: EmergencySymptomRepository = Depends(get_emergency_symptom_repository),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.get_catalog_bundle_admin(
            cost_repo=cost_repo,
            med_repo=med_repo,
            emergency_repo=emergency_repo,
        )
    )


@router.get(
    "/analytics",
    response_model=ApiResponse[AdminAnalyticsData],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="Aggregate-only catalog analytics (admin only)",
    description="Returns aggregate counts only; never exposes patient or user PII.",
)
def get_analytics(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
    cost_repo: CostCoverageRepository = Depends(get_cost_coverage_repository),
    med_repo: MedicineStoreRepository = Depends(get_medicine_store_repository),
    emergency_repo: EmergencySymptomRepository = Depends(get_emergency_symptom_repository),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    return envelope_json_response(
        admin_service.get_aggregate_analytics(
            facility_repo=facility_repo,
            cost_repo=cost_repo,
            med_repo=med_repo,
            emergency_repo=emergency_repo,
            settings=settings,
        )
    )
