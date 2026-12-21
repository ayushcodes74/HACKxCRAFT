"""Admin CRUD and aggregate-only analytics routes (Backend Module 5)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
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
from app.routers.responses import envelope_json_response
from app.schemas.admin import (
    AdminAnalyticsData,
    AdminCostUpdateRequest,
    AdminHospitalCreateRequest,
    AdminHospitalUpdateRequest,
)
from app.schemas.common import ApiResponse, ErrorResponse
from app.schemas.cost import TreatmentCostRecord
from app.schemas.facility import DiagnosticLab, Hospital
from app.services import admin_service
from app.services.auth import VerifiedGoogleIdentity, require_admin_identity
from app.services.metadata import build_response_meta

router = APIRouter(prefix="/api/admin", tags=["Admin"])

_ADMIN_RESPONSES = {
    401: {"model": ErrorResponse, "description": "Missing, invalid, or expired Firebase/Google ID token."},
    403: {"model": ErrorResponse, "description": "Authenticated user is not in admin allowlist."},
    503: {"model": ErrorResponse, "description": "Firebase/Google auth or admin allowlist not configured."},
}


@router.get(
    "/hospitals",
    response_model=ApiResponse[list[Hospital]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List hospital catalog records for admin management",
)
def list_hospitals(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
) -> JSONResponse:
    records = facility_repo.list_hospitals()
    return envelope_json_response(
        ApiResponse(
            data=records,
            meta=build_response_meta(records),
            error=None,
        )
    )


@router.get(
    "/labs",
    response_model=ApiResponse[list[DiagnosticLab]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List diagnostic laboratory catalog records for admin management",
)
def list_labs(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    facility_repo: FacilityRepository = Depends(get_facility_repository),
) -> JSONResponse:
    records = facility_repo.list_labs()
    return envelope_json_response(
        ApiResponse(
            data=records,
            meta=build_response_meta(records),
            error=None,
        )
    )


@router.get(
    "/costs",
    response_model=ApiResponse[list[TreatmentCostRecord]],
    response_model_exclude_unset=True,
    responses={**_ADMIN_RESPONSES},
    summary="List treatment cost records for admin management",
)
def list_cost_records(
    _admin: VerifiedGoogleIdentity = Depends(require_admin_identity),
    cost_repo: CostCoverageRepository = Depends(get_cost_coverage_repository),
) -> JSONResponse:
    records = cost_repo.list_cost_records()
    return envelope_json_response(
        ApiResponse(
            data=records,
            meta=build_response_meta(records),
            error=None,
        )
    )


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
