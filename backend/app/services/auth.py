"""Firebase & Google ID token verification and injectable FastAPI auth dependencies.

Security rules:
- Never log raw tokens, authorization headers, or health data.
- Never trust user_id/email sent in request JSON as proof of identity.
- Return HTTP 503 if neither FIREBASE_PROJECT_ID nor GOOGLE_CLIENT_ID is configured
  or if google-auth is missing.
- Return HTTP 401 for missing, malformed, expired, or invalid tokens.
- For ADMIN_EMAILS matching, require email_verified=True on real verified tokens so
  unverified email/password signups cannot claim an allowlisted admin email.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass

from fastapi import Depends, Header

from app.config import Settings, get_settings
from app.exceptions import ForbiddenError, ServiceUnavailableError, UnauthorizedError
from app.repositories.user_data_base import UserDataRepository
from app.repositories.user_data_provider import get_user_data_repository
from app.schemas.family_plans import UserProfile

_VALID_GOOGLE_ISSUERS = frozenset(
    {"accounts.google.com", "https://accounts.google.com"}
)
_FIREBASE_ISSUER_PREFIX = "https://securetoken.google.com/"
_ADMIN_TOKEN_PREFIX = "adm1."
_ADMIN_SESSION_TTL_SECONDS = 8 * 3600
_EPHEMERAL_ADMIN_SECRET = secrets.token_bytes(32)


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padded = encoded + "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def hash_admin_password(password: str, *, iterations: int = 200_000) -> str:
    """Hash an admin password with PBKDF2-SHA256 and a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${_b64url_encode(salt)}${_b64url_encode(digest)}"


def verify_admin_password(password: str, settings: Settings) -> bool:
    """Constant-time verification against ADMIN_PASSWORD_HASH (preferred) or ADMIN_PASSWORD."""
    if not password:
        return False
    if settings.admin_password_hash:
        parts = settings.admin_password_hash.split("$")
        if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
            return False
        try:
            iterations = int(parts[1])
            salt = _b64url_decode(parts[2])
            expected = _b64url_decode(parts[3])
        except (ValueError, UnicodeDecodeError):
            return False
        if iterations < 10_000 or not salt or not expected:
            return False
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(actual, expected)
    if settings.admin_password:
        return hmac.compare_digest(
            password.encode("utf-8"), settings.admin_password.encode("utf-8")
        )
    return False


def _get_admin_signing_key(settings: Settings) -> bytes:
    if settings.admin_session_secret:
        return hashlib.sha256(settings.admin_session_secret.encode("utf-8")).digest()
    return _EPHEMERAL_ADMIN_SECRET


def issue_admin_session_token(
    login_id: str,
    settings: Settings,
    *,
    ttl_seconds: int = _ADMIN_SESSION_TTL_SECONDS,
) -> tuple[str, int]:
    """Issue a signed HMAC-SHA256 admin session token (`adm1.<payload>.<sig>`)."""
    now = int(time.time())
    exp = now + ttl_seconds
    payload = {
        "typ": "admin_session",
        "sub": f"admin_login:{login_id}",
        "login_id": login_id,
        "iat": now,
        "exp": exp,
    }
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(
        _get_admin_signing_key(settings),
        f"{_ADMIN_TOKEN_PREFIX}{payload_b64}".encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{_ADMIN_TOKEN_PREFIX}{payload_b64}.{_b64url_encode(sig)}", exp


def verify_admin_session_token(token: str, settings: Settings) -> VerifiedGoogleIdentity:
    """Verify an HMAC-signed `adm1.` session token."""
    if not token.startswith(_ADMIN_TOKEN_PREFIX):
        raise UnauthorizedError(code="invalid_token", message="Invalid admin token.", details={})
    body = token[len(_ADMIN_TOKEN_PREFIX) :]
    parts = body.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise UnauthorizedError(code="invalid_token", message="Malformed admin session token.", details={})
    payload_b64, sig_b64 = parts
    expected_sig = hmac.new(
        _get_admin_signing_key(settings),
        f"{_ADMIN_TOKEN_PREFIX}{payload_b64}".encode("ascii"),
        hashlib.sha256,
    ).digest()
    try:
        actual_sig = _b64url_decode(sig_b64)
    except (ValueError, UnicodeDecodeError) as exc:
        raise UnauthorizedError(code="invalid_token", message="Malformed admin token signature.", details={}) from exc
    if not hmac.compare_digest(actual_sig, expected_sig):
        raise UnauthorizedError(code="invalid_token", message="Invalid admin session token.", details={})
    try:
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise UnauthorizedError(code="invalid_token", message="Corrupt admin session token.", details={}) from exc
    if not isinstance(claims, dict) or claims.get("typ") != "admin_session":
        raise UnauthorizedError(code="invalid_token", message="Invalid admin token type.", details={})
    exp = claims.get("exp")
    if not isinstance(exp, int) or exp < int(time.time()):
        raise UnauthorizedError(code="token_expired", message="Admin session expired. Please sign in again.", details={})
    login_id = str(claims.get("login_id") or "").strip()
    if not login_id:
        raise UnauthorizedError(code="invalid_token", message="Admin token missing login_id.", details={})
    return VerifiedGoogleIdentity(
        google_sub=f"admin_login:{login_id}",
        email=login_id if "@" in login_id else None,
        name="Administrator",
        auth_provider="admin_password",
        email_verified=True,
        sign_in_provider="admin_password",
    )


def is_admin_password_login_configured(settings: Settings) -> bool:
    return bool(settings.admin_login_id and (settings.admin_password_hash or settings.admin_password))


@dataclass(frozen=True)
class VerifiedGoogleIdentity:
    """Claims extracted from a verified Firebase or Google ID token.

    For Firebase tokens, ``google_sub`` is namespaced as ``firebase:<uid>`` so
    user identities never collide with direct Google OAuth ``sub`` values.
    """

    google_sub: str
    email: str | None = None
    name: str | None = None
    avatar_url: str | None = None
    auth_provider: str = "google"
    firebase_uid: str | None = None
    email_verified: bool = True
    sign_in_provider: str | None = None


class TokenVerifier(ABC):
    """Injectable Google OAuth ID token verifier interface."""

    @abstractmethod
    def verify_id_token(self, token: str, *, client_id: str) -> VerifiedGoogleIdentity:
        """Verify Google OAuth token signature, issuer, audience, and expiry."""


class FirebaseTokenVerifier(ABC):
    """Injectable Firebase Auth ID token (JWT) verifier interface."""

    @abstractmethod
    def verify_firebase_token(
        self, token: str, *, project_id: str
    ) -> VerifiedGoogleIdentity:
        """Verify Firebase ID token signature, issuer, audience, and expiry."""


def _peek_jwt_issuer(token: str) -> str | None:
    """Read the unverified ``iss`` claim strictly as a verifier routing hint.

    Never trust any claim returned here; cryptographic verification always runs
    afterward inside the selected verifier.
    """
    parts = token.split(".")
    if len(parts) != 3 or not parts[1]:
        return None
    try:
        padded = parts[1] + "=" * (-len(parts[1]) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    iss = payload.get("iss")
    return iss if isinstance(iss, str) else None


class GoogleIDTokenVerifier(TokenVerifier):
    """Verifies Google OAuth ID tokens using ``google-auth``."""

    def verify_id_token(self, token: str, *, client_id: str) -> VerifiedGoogleIdentity:
        try:
            from google.auth.exceptions import GoogleAuthError  # type: ignore[import-untyped]
            from google.auth.transport import requests as google_requests  # type: ignore[import-untyped]
            from google.oauth2 import id_token  # type: ignore[import-untyped]
        except ImportError as exc:
            raise ServiceUnavailableError(
                code="auth_unavailable",
                message="Authentication library (google-auth) is not installed.",
                details={},
            ) from exc

        try:
            claims = id_token.verify_oauth2_token(
                token,
                google_requests.Request(),
                audience=client_id,
            )
        except ValueError as exc:
            msg = str(exc).lower()
            if "expired" in msg:
                raise UnauthorizedError(
                    code="token_expired",
                    message="Google ID token has expired.",
                    details={},
                ) from exc
            if "audience" in msg:
                raise UnauthorizedError(
                    code="invalid_token_audience",
                    message="Google ID token audience does not match GOOGLE_CLIENT_ID.",
                    details={},
                ) from exc
            raise UnauthorizedError(
                code="invalid_token",
                message="Google ID token verification failed.",
                details={},
            ) from exc
        except GoogleAuthError as exc:
            raise UnauthorizedError(
                code="invalid_token",
                message="Google ID token verification failed.",
                details={},
            ) from exc

        issuer = claims.get("iss")
        if issuer not in _VALID_GOOGLE_ISSUERS:
            raise UnauthorizedError(
                code="invalid_token_issuer",
                message="Google ID token issuer is invalid.",
                details={},
            )

        audience = claims.get("aud")
        if audience != client_id:
            raise UnauthorizedError(
                code="invalid_token_audience",
                message="Google ID token audience does not match GOOGLE_CLIENT_ID.",
                details={},
            )

        sub = claims.get("sub")
        if not isinstance(sub, str) or not sub.strip():
            raise UnauthorizedError(
                code="invalid_token",
                message="Google ID token is missing required 'sub' claim.",
                details={},
            )

        email = claims.get("email") if isinstance(claims.get("email"), str) else None
        name = claims.get("name") if isinstance(claims.get("name"), str) else None
        picture = (
            claims.get("picture") if isinstance(claims.get("picture"), str) else None
        )
        email_verified = bool(claims.get("email_verified", False))

        return VerifiedGoogleIdentity(
            google_sub=sub.strip(),
            email=email,
            name=name,
            avatar_url=picture,
            auth_provider="google",
            email_verified=email_verified,
            sign_in_provider="google.com",
        )


class FirebaseIDTokenVerifier(FirebaseTokenVerifier):
    """Verifies Firebase Auth ID tokens (JWTs) using ``google-auth``."""

    def verify_firebase_token(
        self, token: str, *, project_id: str
    ) -> VerifiedGoogleIdentity:
        try:
            from google.auth.exceptions import GoogleAuthError  # type: ignore[import-untyped]
            from google.auth.transport import requests as google_requests  # type: ignore[import-untyped]
            from google.oauth2 import id_token  # type: ignore[import-untyped]
        except ImportError as exc:
            raise ServiceUnavailableError(
                code="auth_unavailable",
                message="Authentication library (google-auth) is not installed.",
                details={},
            ) from exc

        try:
            claims = id_token.verify_firebase_token(
                token,
                google_requests.Request(),
                audience=project_id,
            )
        except ValueError as exc:
            msg = str(exc).lower()
            if "expired" in msg:
                raise UnauthorizedError(
                    code="token_expired",
                    message="Firebase ID token has expired.",
                    details={},
                ) from exc
            if "audience" in msg:
                raise UnauthorizedError(
                    code="invalid_token_audience",
                    message="Firebase ID token audience does not match FIREBASE_PROJECT_ID.",
                    details={},
                ) from exc
            if "issuer" in msg:
                raise UnauthorizedError(
                    code="invalid_token_issuer",
                    message="Firebase ID token issuer is invalid.",
                    details={},
                ) from exc
            raise UnauthorizedError(
                code="invalid_token",
                message="Firebase ID token verification failed.",
                details={},
            ) from exc
        except GoogleAuthError as exc:
            msg = str(exc).lower()
            if "issuer" in msg:
                raise UnauthorizedError(
                    code="invalid_token_issuer",
                    message="Firebase ID token issuer is invalid.",
                    details={},
                ) from exc
            if "audience" in msg:
                raise UnauthorizedError(
                    code="invalid_token_audience",
                    message="Firebase ID token audience does not match FIREBASE_PROJECT_ID.",
                    details={},
                ) from exc
            raise UnauthorizedError(
                code="invalid_token",
                message="Firebase ID token verification failed.",
                details={},
            ) from exc

        expected_issuer = f"{_FIREBASE_ISSUER_PREFIX}{project_id}"
        if claims.get("iss") != expected_issuer:
            raise UnauthorizedError(
                code="invalid_token_issuer",
                message="Firebase ID token issuer is invalid.",
                details={},
            )

        if claims.get("aud") != project_id:
            raise UnauthorizedError(
                code="invalid_token_audience",
                message="Firebase ID token audience does not match FIREBASE_PROJECT_ID.",
                details={},
            )

        sub = claims.get("sub")
        if not isinstance(sub, str) or not sub.strip():
            raise UnauthorizedError(
                code="invalid_token",
                message="Firebase ID token is missing required 'sub' claim.",
                details={},
            )

        uid = sub.strip()
        email = claims.get("email") if isinstance(claims.get("email"), str) else None
        name = claims.get("name") if isinstance(claims.get("name"), str) else None
        picture = (
            claims.get("picture") if isinstance(claims.get("picture"), str) else None
        )
        email_verified = bool(claims.get("email_verified", False))
        fb_claim = claims.get("firebase")
        sign_in_provider = (
            fb_claim.get("sign_in_provider")
            if isinstance(fb_claim, dict)
            and isinstance(fb_claim.get("sign_in_provider"), str)
            else None
        )

        return VerifiedGoogleIdentity(
            google_sub=f"firebase:{uid}",
            email=email,
            name=name,
            avatar_url=picture,
            auth_provider="firebase",
            firebase_uid=uid,
            email_verified=email_verified,
            sign_in_provider=sign_in_provider,
        )


def get_token_verifier() -> TokenVerifier:
    """FastAPI dependency returning the active Google OAuth TokenVerifier."""
    return GoogleIDTokenVerifier()


def get_firebase_token_verifier() -> FirebaseTokenVerifier:
    """FastAPI dependency returning the active FirebaseTokenVerifier."""
    return FirebaseIDTokenVerifier()


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise UnauthorizedError(
            code="authentication_required",
            message="Missing Authorization header. Provide 'Authorization: Bearer <token>'.",
            details={},
        )
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise UnauthorizedError(
            code="invalid_authorization_header",
            message="Authorization header must use the format 'Bearer <token>'.",
            details={},
        )
    return parts[1].strip()


def get_current_identity(
    authorization: str | None = Header(default=None, alias="Authorization"),
    settings: Settings = Depends(get_settings),
    verifier: TokenVerifier = Depends(get_token_verifier),
    firebase_verifier: FirebaseTokenVerifier = Depends(get_firebase_token_verifier),
) -> VerifiedGoogleIdentity:
    """Verify a Bearer Firebase ID token (JWT) or Google OAuth ID token."""
    if not settings.google_client_id and not settings.firebase_project_id:
        raise ServiceUnavailableError(
            code="auth_not_configured",
            message=(
                "Authentication is not configured on this server. "
                "Set FIREBASE_PROJECT_ID and/or GOOGLE_CLIENT_ID in the server environment."
            ),
            details={},
        )

    token = _extract_bearer_token(authorization)
    issuer_hint = _peek_jwt_issuer(token)

    if isinstance(issuer_hint, str) and issuer_hint.startswith(_FIREBASE_ISSUER_PREFIX):
        if not settings.firebase_project_id:
            raise UnauthorizedError(
                code="invalid_token_issuer",
                message=(
                    "Firebase ID tokens are not enabled on this server. "
                    "Set FIREBASE_PROJECT_ID to accept Firebase JWTs."
                ),
                details={},
            )
        return firebase_verifier.verify_firebase_token(
            token, project_id=settings.firebase_project_id
        )

    if not settings.google_client_id:
        if issuer_hint is None:
            raise UnauthorizedError(
                code="invalid_token",
                message="Invalid bearer token. Provide a valid Firebase ID token.",
                details={},
            )
        raise UnauthorizedError(
            code="invalid_token_issuer",
            message=(
                "Google OAuth ID tokens are not enabled on this server. "
                "Set GOOGLE_CLIENT_ID or sign in with Firebase Auth."
            ),
            details={},
        )

    return verifier.verify_id_token(token, client_id=settings.google_client_id)


def get_current_user(
    identity: VerifiedGoogleIdentity = Depends(get_current_identity),
    repo: UserDataRepository = Depends(get_user_data_repository),
) -> UserProfile:
    """Resolve the verified token identity to an internal user record."""
    return repo.get_or_create_user(
        google_sub=identity.google_sub,
        name=identity.name,
        email=identity.email,
        avatar_url=identity.avatar_url,
    )


def require_admin_identity(
    authorization: str | None = Header(default=None, alias="Authorization"),
    settings: Settings = Depends(get_settings),
    verifier: TokenVerifier = Depends(get_token_verifier),
    firebase_verifier: FirebaseTokenVerifier = Depends(get_firebase_token_verifier),
) -> VerifiedGoogleIdentity:
    """Enforce admin auth via signed admin session token OR verified Firebase/Google allowlist.

    Never trusts ``is_admin``, ``role``, ``email``, or ``user_id`` from request bodies.
    Requires ``email_verified=True`` before honoring ``ADMIN_EMAILS``.
    """
    token = _extract_bearer_token(authorization)
    if token.startswith(_ADMIN_TOKEN_PREFIX):
        if not is_admin_password_login_configured(settings):
            raise ServiceUnavailableError(
                code="admin_auth_not_configured",
                message="Admin password login is not configured on this server.",
                details={},
            )
        return verify_admin_session_token(token, settings)

    identity = get_current_identity(
        authorization=authorization,
        settings=settings,
        verifier=verifier,
        firebase_verifier=firebase_verifier,
    )

    if (
        not settings.admin_google_subs
        and not settings.admin_firebase_uids
        and not settings.admin_emails
    ):
        raise ServiceUnavailableError(
            code="admin_auth_not_configured",
            message=(
                "Admin authorization is not configured on this server. "
                "Set ADMIN_LOGIN_ID + ADMIN_PASSWORD_HASH or ADMIN_FIREBASE_UIDS / "
                "ADMIN_GOOGLE_SUBS / ADMIN_EMAILS in the server environment."
            ),
            details={},
        )

    sub_allowed = identity.google_sub in settings.admin_google_subs
    firebase_uid_allowed = bool(
        identity.firebase_uid and identity.firebase_uid in settings.admin_firebase_uids
    )
    email_allowed = bool(
        identity.email
        and identity.email_verified
        and identity.email.strip().lower() in settings.admin_emails
    )
    if not (sub_allowed or firebase_uid_allowed or email_allowed):
        raise ForbiddenError(
            code="admin_forbidden",
            message="Authenticated user is not authorized for admin operations.",
            details={},
        )
    return identity
