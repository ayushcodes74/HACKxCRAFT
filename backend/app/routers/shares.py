"""API routes for temporary QR-based doctor record sharing."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse

from app.repositories.records_base import HealthRecordRepository
from app.repositories.records_provider import get_health_record_repository
from app.repositories.shares_base import ShareRepository
from app.repositories.shares_provider import get_share_repository
from app.repositories.user_data_base import UserDataRepository
from app.repositories.user_data_provider import get_user_data_repository
from app.routers.responses import envelope_json_response
from app.schemas.common import ApiResponse, ErrorResponse
from app.schemas.family_plans import UserProfile
from app.schemas.shares import (
    CreateShareRequest,
    DoctorShareView,
    RevokeAllSharesData,
    RevokeShareData,
    ShareAccessLogItem,
    ShareCreatedData,
    ShareSummary,
)
from app.services import share_service
from app.services.auth import get_current_user
from app.services.rate_limiter import (
    rate_limit_share_create,
    rate_limit_share_file,
    rate_limit_share_public,
)

router = APIRouter(prefix="/api/shares", tags=["Temporary Doctor Sharing"])

_AUTH_RESPONSES = {
    401: {"model": ErrorResponse, "description": "Missing, invalid, or expired Bearer token."},
    503: {"model": ErrorResponse, "description": "Auth or persistent share repository unavailable."},
}

_PRIVATE_SHARE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    "Pragma": "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}


def _share_response(envelope, *, status_code: int = 200) -> JSONResponse:
    resp = envelope_json_response(envelope, status_code=status_code)
    for k, v in _PRIVATE_SHARE_HEADERS.items():
        resp.headers[k] = v
    return resp


@router.get(
    "/public/{token}",
    response_model=ApiResponse[DoctorShareView],
    response_model_exclude_unset=True,
    dependencies=[Depends(rate_limit_share_public)],
    responses={
        404: {"model": ErrorResponse, "description": "Invalid or unknown share token."},
        410: {"model": ErrorResponse, "description": "Share link expired or revoked."},
        429: {"model": ErrorResponse, "description": "Too many requests."},
    },
    summary="Open a temporary read-only doctor share link (no login required)",
    description=(
        "Unauthenticated read-only endpoint returning only the explicitly selected records "
        "for a valid, unexpired, unrevoked cryptographic share token. Logs every open."
    ),
)
def open_public_share(
    token: str,
    request: Request,
    share_repo: ShareRepository = Depends(get_share_repository),
) -> JSONResponse:
    user_agent = request.headers.get("user-agent")
    client_ip = request.client.host if request.client else None
    envelope = share_service.open_public_share(
        share_repo,
        token,
        user_agent=user_agent,
        client_ip=client_ip,
    )
    return _share_response(envelope)


@router.get(
    "/public/{token}/records/{record_id}/file",
    dependencies=[Depends(rate_limit_share_file)],
    responses={
        404: {"model": ErrorResponse, "description": "Share link or shared file not found."},
        409: {"model": ErrorResponse, "description": "Stored file checksum mismatch."},
        410: {"model": ErrorResponse, "description": "Share link expired or revoked."},
        429: {"model": ErrorResponse, "description": "Too many requests."},
    },
    summary="Preview or download an original file included in a valid doctor share link",
    description=(
        "Streams the exact original uploaded file (PNG, JPG, WebP, or PDF) only if the share "
        "token is valid, unexpired, and unrevoked and the requested record_id is explicitly "
        "part of that share."
    ),
)
def get_public_share_file(
    token: str,
    record_id: str,
    download: bool = Query(default=False),
    share_repo: ShareRepository = Depends(get_share_repository),
    record_repo: HealthRecordRepository = Depends(get_health_record_repository),
) -> Response:
    file_bytes, mime_type, filename, force_attachment = share_service.get_public_share_file(
        share_repo, record_repo, token, record_id
    )
    as_attachment = bool(download or force_attachment)
    disp = "attachment" if as_attachment else "inline"
    headers = {
        **_PRIVATE_SHARE_HEADERS,
        "Content-Disposition": f'{disp}; filename="{filename}"',
        "Content-Length": str(len(file_bytes)),
    }
    if not as_attachment:
        # Allow same-origin Doctor Share page to render PDFs inline while blocking cross-origin framing.
        headers["X-Frame-Options"] = "SAMEORIGIN"
        headers["Content-Security-Policy"] = "frame-ancestors 'self'"
    return Response(content=file_bytes, media_type=mime_type, headers=headers)


@router.post(
    "/revoke-all",
    response_model=ApiResponse[RevokeAllSharesData],
    response_model_exclude_unset=True,
    responses={**_AUTH_RESPONSES},
    summary="Revoke all active doctor share links for the signed-in user",
)
def revoke_all_shares(
    user: UserProfile = Depends(get_current_user),
    share_repo: ShareRepository = Depends(get_share_repository),
) -> JSONResponse:
    return _share_response(share_service.revoke_all_shares(share_repo, user))


@router.post(
    "",
    response_model=ApiResponse[ShareCreatedData],
    response_model_exclude_unset=True,
    status_code=201,
    dependencies=[Depends(rate_limit_share_create)],
    responses={**_AUTH_RESPONSES, 404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
    summary="Create a temporary QR-shareable link for explicitly selected reports",
    description=(
        "Generates a 256-bit cryptographically secure share token (stored only as SHA-256 hash) "
        "with expiry and instant revocation. The plaintext token is returned only once."
    ),
)
def create_share(
    payload: CreateShareRequest,
    user: UserProfile = Depends(get_current_user),
    user_repo: UserDataRepository = Depends(get_user_data_repository),
    share_repo: ShareRepository = Depends(get_share_repository),
    record_repo: HealthRecordRepository = Depends(get_health_record_repository),
) -> JSONResponse:
    return _share_response(
        share_service.create_share(
            share_repo, user_repo, user, payload, record_repo=record_repo
        ),
        status_code=201,
    )


@router.get(
    "",
    response_model=ApiResponse[list[ShareSummary]],
    response_model_exclude_unset=True,
    responses={**_AUTH_RESPONSES},
    summary="List doctor share links created by the signed-in user",
)
def list_shares(
    member_id: str | None = Query(default=None, max_length=100),
    user: UserProfile = Depends(get_current_user),
    share_repo: ShareRepository = Depends(get_share_repository),
) -> JSONResponse:
    return _share_response(
        share_service.list_shares(share_repo, user, member_id=member_id)
    )


@router.get(
    "/{share_id}/access-logs",
    response_model=ApiResponse[list[ShareAccessLogItem]],
    response_model_exclude_unset=True,
    responses={**_AUTH_RESPONSES, 404: {"model": ErrorResponse}},
    summary="View access history for a specific doctor share link",
)
def list_access_logs(
    share_id: str,
    user: UserProfile = Depends(get_current_user),
    share_repo: ShareRepository = Depends(get_share_repository),
) -> JSONResponse:
    return _share_response(
        share_service.list_access_logs(share_repo, user, share_id)
    )


@router.post(
    "/{share_id}/revoke",
    response_model=ApiResponse[RevokeShareData],
    response_model_exclude_unset=True,
    responses={**_AUTH_RESPONSES, 404: {"model": ErrorResponse}},
    summary="Instantly revoke a doctor share link",
)
def revoke_share(
    share_id: str,
    user: UserProfile = Depends(get_current_user),
    share_repo: ShareRepository = Depends(get_share_repository),
) -> JSONResponse:
    return _share_response(
        share_service.revoke_share(share_repo, user, share_id)
    )
