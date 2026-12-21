"""Focused tests for Backend Module 4: Google ID token auth, family profiles, plans, and reminders."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.exceptions import UnauthorizedError
from app.main import create_app
from app.repositories.user_data_demo_repository import InMemoryDemoUserDataRepository
from app.repositories.user_data_provider import get_user_data_repository
from app.services.auth import (
    FirebaseIDTokenVerifier,
    FirebaseTokenVerifier,
    GoogleIDTokenVerifier,
    TokenVerifier,
    VerifiedGoogleIdentity,
    get_firebase_token_verifier,
    get_token_verifier,
)

TEST_CLIENT_ID = "test-arogya-client.apps.googleusercontent.com"
TEST_FIREBASE_PROJECT_ID = "arogya-test-project"


def _make_unsigned_jwt(payload: dict[str, Any]) -> str:
    """Build a syntactically valid fake JWT for routing unit tests only."""
    import base64
    import json

    def _b64(obj: dict[str, Any]) -> str:
        raw = json.dumps(obj).encode("utf-8")
        return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

    return f"{_b64({'alg': 'RS256', 'typ': 'JWT'})}.{_b64(payload)}.sig"


class _FakeFirebaseTokenVerifier(FirebaseTokenVerifier):
    def __init__(self, tokens: dict[str, VerifiedGoogleIdentity | Exception]) -> None:
        self._tokens = tokens

    def verify_firebase_token(
        self, token: str, *, project_id: str
    ) -> VerifiedGoogleIdentity:
        assert project_id == TEST_FIREBASE_PROJECT_ID
        outcome = self._tokens.get(token)
        if outcome is None:
            raise UnauthorizedError(
                code="invalid_token",
                message="Invalid test Firebase token.",
                details={},
            )
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


class _FakeTokenVerifier(TokenVerifier):
    """Controlled fake verifier for tests (never disables auth middleware)."""

    def __init__(self, tokens: dict[str, VerifiedGoogleIdentity | Exception]) -> None:
        self._tokens = tokens

    def verify_id_token(self, token: str, *, client_id: str) -> VerifiedGoogleIdentity:
        assert client_id == TEST_CLIENT_ID
        outcome = self._tokens.get(token)
        if outcome is None:
            raise UnauthorizedError(
                code="invalid_token",
                message="Invalid test token.",
                details={},
            )
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def _make_auth_client(
    *,
    google_client_id: str | None = TEST_CLIENT_ID,
    app_env: str = "test",
) -> tuple[TestClient, InMemoryDemoUserDataRepository]:
    repo = InMemoryDemoUserDataRepository()
    verifier = _FakeTokenVerifier(
        {
            "token-user-a": VerifiedGoogleIdentity(
                google_sub="google-sub-alice-001",
                email="alice@example.test",
                name="Alice Test",
                avatar_url="https://example.test/alice.png",
            ),
            "token-user-b": VerifiedGoogleIdentity(
                google_sub="google-sub-bob-002",
                email="bob@example.test",
                name="Bob Test",
                avatar_url=None,
            ),
            "token-expired": UnauthorizedError(
                code="token_expired",
                message="Google ID token has expired.",
                details={},
            ),
            "token-wrong-aud": UnauthorizedError(
                code="invalid_token_audience",
                message="Google ID token audience does not match GOOGLE_CLIENT_ID.",
                details={},
            ),
        }
    )
    settings = Settings(
        app_env=app_env,
        repository_backend="demo",
        google_client_id=google_client_id,
        firebase_project_id=None,
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_user_data_repository] = lambda: repo
    app.dependency_overrides[get_token_verifier] = lambda: verifier
    return TestClient(app), repo


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# Auth configuration & token validation tests
# ---------------------------------------------------------------------------


def test_unconfigured_google_client_id_returns_503() -> None:
    local_client, _ = _make_auth_client(google_client_id=None)
    resp = local_client.get("/api/family/me", headers=_auth("token-user-a"))
    assert resp.status_code == 503
    body = resp.json()
    assert body["data"] is None
    assert body["meta"] is None
    assert body["error"]["code"] == "auth_not_configured"


def test_in_memory_demo_store_blocked_in_production() -> None:
    settings = Settings(
        app_env="production",
        repository_backend="demo",
        google_client_id=TEST_CLIENT_ID,
    )
    app = create_app(settings=settings)
    verifier = _FakeTokenVerifier(
        {"token-user-a": VerifiedGoogleIdentity(google_sub="sub-prod-check")}
    )
    app.dependency_overrides[get_token_verifier] = lambda: verifier
    prod_client = TestClient(app)

    resp = prod_client.get("/api/family/me", headers=_auth("token-user-a"))
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "persistent_repository_required"


@pytest.mark.parametrize(
    "headers,expected_code",
    [
        ({}, "authentication_required"),
        ({"Authorization": "Basic abc123"}, "invalid_authorization_header"),
        ({"Authorization": "Bearer "}, "invalid_authorization_header"),
        ({"Authorization": "Bearer bogus-token"}, "invalid_token"),
        ({"Authorization": "Bearer token-expired"}, "token_expired"),
        ({"Authorization": "Bearer token-wrong-aud"}, "invalid_token_audience"),
    ],
)
def test_missing_invalid_expired_and_wrong_audience_tokens(
    headers: dict[str, str], expected_code: str
) -> None:
    local_client, _ = _make_auth_client()
    resp = local_client.get("/api/family/me", headers=headers)
    assert resp.status_code == 401
    body = resp.json()
    assert body["data"] is None
    assert body["meta"] is None
    assert body["error"]["code"] == expected_code


def test_google_id_token_verifier_checks_issuer_and_audience(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from google.oauth2 import id_token

    verifier = GoogleIDTokenVerifier()

    def _fake_verify_bad_iss(_token: str, _req: Any, audience: str) -> dict[str, Any]:
        return {"iss": "https://evil.example.com", "aud": audience, "sub": "123"}

    monkeypatch.setattr(id_token, "verify_oauth2_token", _fake_verify_bad_iss)
    with pytest.raises(UnauthorizedError) as exc_iss:
        verifier.verify_id_token("t", client_id=TEST_CLIENT_ID)
    assert exc_iss.value.code == "invalid_token_issuer"

    def _fake_verify_bad_aud(_token: str, _req: Any, audience: str) -> dict[str, Any]:
        return {"iss": "https://accounts.google.com", "aud": "other-app", "sub": "123"}

    monkeypatch.setattr(id_token, "verify_oauth2_token", _fake_verify_bad_aud)
    with pytest.raises(UnauthorizedError) as exc_aud:
        verifier.verify_id_token("t", client_id=TEST_CLIENT_ID)
    assert exc_aud.value.code == "invalid_token_audience"

    def _fake_verify_ok(_token: str, _req: Any, audience: str) -> dict[str, Any]:
        return {
            "iss": "https://accounts.google.com",
            "aud": audience,
            "sub": "verified-sub-999",
            "email": "user@example.test",
            "name": "Verified User",
        }

    monkeypatch.setattr(id_token, "verify_oauth2_token", _fake_verify_ok)
    identity = verifier.verify_id_token("t", client_id=TEST_CLIENT_ID)
    assert identity.google_sub == "verified-sub-999"
    assert identity.email == "user@example.test"


# ---------------------------------------------------------------------------
# Identity derivation & consent timestamp behavior
# ---------------------------------------------------------------------------


def test_identity_derived_from_token_and_body_spoofing_rejected() -> None:
    local_client, _ = _make_auth_client()

    me = local_client.get("/api/family/me", headers=_auth("token-user-a")).json()["data"]
    assert me["google_sub"] == "google-sub-alice-001"
    assert me["privacy_consent_accepted"] is False
    assert me["consent_timestamp"] is None

    # Attempt to spoof user_id/email in member creation body -> rejected (extra="forbid")
    spoof = local_client.post(
        "/api/family/members",
        headers=_auth("token-user-a"),
        json={"name": "Fake", "relation": "Self", "user_id": "attacker-id"},
    )
    assert spoof.status_code == 422

    # Valid member is owned strictly by authenticated token's user_id
    created = local_client.post(
        "/api/family/members",
        headers=_auth("token-user-a"),
        json={"name": "Alice Self", "relation": "Self", "age": 30},
    )
    assert created.status_code == 201
    assert created.json()["data"]["user_id"] == me["user_id"]


def test_consent_timestamp_set_only_when_accepted() -> None:
    local_client, _ = _make_auth_client()

    # Updating language alone must NOT set consent_timestamp
    r1 = local_client.patch(
        "/api/family/me/preferences",
        headers=_auth("token-user-a"),
        json={"preferred_lang": "hi"},
    )
    assert r1.status_code == 200
    assert r1.json()["data"]["preferred_lang"] == "hi"
    assert r1.json()["data"]["privacy_consent_accepted"] is False
    assert r1.json()["data"]["consent_timestamp"] is None

    # Accepting consent sets timezone-aware consent_timestamp
    r2 = local_client.patch(
        "/api/family/me/preferences",
        headers=_auth("token-user-a"),
        json={"privacy_consent_accepted": True},
    )
    assert r2.status_code == 200
    ts1 = r2.json()["data"]["consent_timestamp"]
    assert ts1 is not None
    assert datetime.fromisoformat(ts1).tzinfo is not None

    # Re-sending true preserves original consent_timestamp
    r3 = local_client.patch(
        "/api/family/me/preferences",
        headers=_auth("token-user-a"),
        json={"privacy_consent_accepted": True},
    )
    assert r3.json()["data"]["consent_timestamp"] == ts1

    # Revoking consent clears consent_timestamp
    r4 = local_client.patch(
        "/api/family/me/preferences",
        headers=_auth("token-user-a"),
        json={"privacy_consent_accepted": False},
    )
    assert r4.json()["data"]["privacy_consent_accepted"] is False
    assert r4.json()["data"]["consent_timestamp"] is None


# ---------------------------------------------------------------------------
# Strict IDOR / ownership isolation across members, plans, and reminders
# ---------------------------------------------------------------------------


def test_cross_user_isolation_idor_protection() -> None:
    local_client, _ = _make_auth_client()

    # User A creates member, plan, and reminder
    member_a = local_client.post(
        "/api/family/members",
        headers=_auth("token-user-a"),
        json={"name": "Alice Father", "relation": "Father", "age": 62},
    ).json()["data"]
    member_a_id = member_a["member_id"]

    plan_a = local_client.post(
        "/api/plans",
        headers=_auth("token-user-a"),
        json={
            "member_id": member_a_id,
            "treatment_name": "Cataract Surgery",
            "budget_min_inr": 20000,
            "budget_expected_inr": 28000,
            "budget_max_inr": 40000,
            "itemized_breakdown_json": {"base": 20000, "diagnostics": 2500},
        },
    ).json()["data"]
    plan_a_id = plan_a["plan_instance_id"]

    future_due = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    reminder_a = local_client.post(
        "/api/reminders",
        headers=_auth("token-user-a"),
        json={
            "member_id": member_a_id,
            "plan_instance_id": plan_a_id,
            "title": "Pre-op eye test",
            "reminder_type": "test",
            "due_datetime": future_due,
        },
    ).json()["data"]
    reminder_a_id = reminder_a["reminder_id"]

    # User B MUST see empty lists and generic 404 on every single resource of User A
    assert local_client.get("/api/family/members", headers=_auth("token-user-b")).json()["data"] == []
    assert local_client.get(f"/api/family/members/{member_a_id}", headers=_auth("token-user-b")).status_code == 404
    assert local_client.patch(
        f"/api/family/members/{member_a_id}",
        headers=_auth("token-user-b"),
        json={"name": "Hijacked"},
    ).status_code == 404
    assert local_client.delete(
        f"/api/family/members/{member_a_id}", headers=_auth("token-user-b")
    ).status_code == 404

    # User B cannot attach a plan or reminder to User A's member
    assert local_client.post(
        "/api/plans",
        headers=_auth("token-user-b"),
        json={"member_id": member_a_id, "treatment_name": "Sneaky Plan"},
    ).status_code == 404
    assert local_client.post(
        "/api/reminders",
        headers=_auth("token-user-b"),
        json={
            "member_id": member_a_id,
            "title": "Sneaky Reminder",
            "reminder_type": "other",
            "due_datetime": future_due,
        },
    ).status_code == 404

    # User B cannot read or update User A's plans or reminders
    assert local_client.get("/api/plans", headers=_auth("token-user-b")).json()["data"] == []
    assert local_client.get(
        f"/api/plans?member_id={member_a_id}", headers=_auth("token-user-b")
    ).json()["data"] == []
    assert local_client.get(f"/api/plans/{plan_a_id}", headers=_auth("token-user-b")).status_code == 404
    assert local_client.patch(
        f"/api/plans/{plan_a_id}",
        headers=_auth("token-user-b"),
        json={"status": "cancelled"},
    ).status_code == 404

    assert local_client.get("/api/reminders", headers=_auth("token-user-b")).json()["data"] == []
    assert local_client.patch(
        f"/api/reminders/{reminder_a_id}",
        headers=_auth("token-user-b"),
        json={"is_completed": True},
    ).status_code == 404

    # User A cannot delete member while related plan/reminder exists -> 409 Conflict
    del_conflict = local_client.delete(
        f"/api/family/members/{member_a_id}", headers=_auth("token-user-a")
    )
    assert del_conflict.status_code == 409
    assert del_conflict.json()["error"]["code"] == "member_has_related_records"

    # Reminder creation rejects plan belonging to a DIFFERENT member of the same user
    member_a2 = local_client.post(
        "/api/family/members",
        headers=_auth("token-user-a"),
        json={"name": "Alice Child", "relation": "Child", "age": 8},
    ).json()["data"]
    cross_member_plan = local_client.post(
        "/api/reminders",
        headers=_auth("token-user-a"),
        json={
            "member_id": member_a2["member_id"],
            "plan_instance_id": plan_a_id,
            "title": "Wrong plan link",
            "reminder_type": "followup",
            "due_datetime": future_due,
        },
    )
    assert cross_member_plan.status_code == 404

    # Deleting member with no related records succeeds
    del_ok = local_client.delete(
        f"/api/family/members/{member_a2['member_id']}", headers=_auth("token-user-a")
    )
    assert del_ok.status_code == 200
    assert del_ok.json()["data"]["deleted"] is True


# ---------------------------------------------------------------------------
# Budget, datetime, pagination, and OpenAPI checks
# ---------------------------------------------------------------------------


def test_plan_budget_ordering_and_negative_validation() -> None:
    local_client, _ = _make_auth_client()
    member = local_client.post(
        "/api/family/members",
        headers=_auth("token-user-a"),
        json={"name": "Alice", "relation": "Self"},
    ).json()["data"]

    # Negative amount
    assert local_client.post(
        "/api/plans",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "treatment_name": "MRI",
            "budget_min_inr": -10,
        },
    ).status_code == 422

    # Invalid ordering on create (min > expected)
    assert local_client.post(
        "/api/plans",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "treatment_name": "MRI",
            "budget_min_inr": 5000,
            "budget_expected_inr": 3000,
            "budget_max_inr": 7000,
        },
    ).status_code == 422

    # Valid create then invalid ordering on PATCH across merged values
    created = local_client.post(
        "/api/plans",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "treatment_name": "MRI",
            "budget_min_inr": 3000,
            "budget_expected_inr": 5000,
            "budget_max_inr": 7000,
        },
    ).json()["data"]
    bad_patch = local_client.patch(
        f"/api/plans/{created['plan_instance_id']}",
        headers=_auth("token-user-a"),
        json={"budget_max_inr": 4000},
    )
    assert bad_patch.status_code == 422
    assert bad_patch.json()["error"]["code"] == "validation_error"

    ok_patch = local_client.patch(
        f"/api/plans/{created['plan_instance_id']}",
        headers=_auth("token-user-a"),
        json={"status": "completed", "budget_max_inr": 8000},
    )
    assert ok_patch.status_code == 200
    assert ok_patch.json()["data"]["status"] == "completed"


def test_reminder_naive_and_malformed_datetime_and_filters() -> None:
    local_client, _ = _make_auth_client()
    member = local_client.post(
        "/api/family/members",
        headers=_auth("token-user-a"),
        json={"name": "Alice", "relation": "Self"},
    ).json()["data"]

    # Naive datetime rejected
    naive = local_client.post(
        "/api/reminders",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "title": "Checkup",
            "reminder_type": "appointment",
            "due_datetime": "2027-01-15T10:30:00",
        },
    )
    assert naive.status_code == 422

    # Malformed datetime rejected
    bad_dt = local_client.post(
        "/api/reminders",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "title": "Checkup",
            "reminder_type": "appointment",
            "due_datetime": "not-a-date",
        },
    )
    assert bad_dt.status_code == 422

    past_due = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    future_due = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    local_client.post(
        "/api/reminders",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "title": "Past Dose",
            "reminder_type": "medication",
            "due_datetime": past_due,
        },
    )
    future_rem = local_client.post(
        "/api/reminders",
        headers=_auth("token-user-a"),
        json={
            "member_id": member["member_id"],
            "title": "Future Followup",
            "reminder_type": "followup",
            "due_datetime": future_due,
        },
    ).json()["data"]

    upcoming = local_client.get(
        "/api/reminders?upcoming_only=true&limit=1&offset=0",
        headers=_auth("token-user-a"),
    )
    assert upcoming.status_code == 200
    body = upcoming.json()
    assert body["meta"]["count"] == 1
    assert body["meta"]["total"] == 1
    assert body["data"][0]["reminder_id"] == future_rem["reminder_id"]
    assert body["data"][0]["is_completed"] is False

    # Bounded pagination rejects limit > 100
    assert local_client.get(
        "/api/reminders?limit=101", headers=_auth("token-user-a")
    ).status_code == 422
    assert local_client.get(
        "/api/plans?limit=101", headers=_auth("token-user-a")
    ).status_code == 422

    # Disallowed field on reminder PATCH rejected (strict allowlist)
    assert local_client.patch(
        f"/api/reminders/{future_rem['reminder_id']}",
        headers=_auth("token-user-a"),
        json={"reminder_type": "test"},
    ).status_code == 422

    done = local_client.patch(
        f"/api/reminders/{future_rem['reminder_id']}",
        headers=_auth("token-user-a"),
        json={"is_completed": True},
    )
    assert done.status_code == 200
    assert done.json()["data"]["is_completed"] is True


def test_module_4_openapi_documents_all_14_endpoints() -> None:
    local_client, _ = _make_auth_client()
    paths = local_client.get("/openapi.json").json()["paths"]
    assert "/api/family/me" in paths and "get" in paths["/api/family/me"]
    assert "/api/family/me/preferences" in paths and "patch" in paths["/api/family/me/preferences"]
    assert "/api/family/members" in paths
    assert "post" in paths["/api/family/members"] and "get" in paths["/api/family/members"]
    assert "/api/family/members/{member_id}" in paths
    assert all(m in paths["/api/family/members/{member_id}"] for m in ("get", "patch", "delete"))
    assert "/api/plans" in paths and "post" in paths["/api/plans"] and "get" in paths["/api/plans"]
    assert "/api/plans/{plan_instance_id}" in paths
    assert "get" in paths["/api/plans/{plan_instance_id}"] and "patch" in paths["/api/plans/{plan_instance_id}"]
    assert "/api/reminders" in paths and "post" in paths["/api/reminders"] and "get" in paths["/api/reminders"]
    assert "/api/reminders/{reminder_id}" in paths and "patch" in paths["/api/reminders/{reminder_id}"]


# ---------------------------------------------------------------------------
# Firebase Auth (JWT) & dual-provider routing tests
# ---------------------------------------------------------------------------


def test_firebase_id_token_verifier_checks_issuer_audience_and_namespace(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from google.oauth2 import id_token

    verifier = FirebaseIDTokenVerifier()

    def _fake_bad_iss(_token: str, _req: Any, audience: str) -> dict[str, Any]:
        return {
            "iss": "https://securetoken.google.com/wrong-project",
            "aud": audience,
            "sub": "uid-123",
        }

    monkeypatch.setattr(id_token, "verify_firebase_token", _fake_bad_iss)
    with pytest.raises(UnauthorizedError) as exc_iss:
        verifier.verify_firebase_token("t", project_id=TEST_FIREBASE_PROJECT_ID)
    assert exc_iss.value.code == "invalid_token_issuer"

    def _fake_bad_aud(_token: str, _req: Any, audience: str) -> dict[str, Any]:
        return {
            "iss": f"https://securetoken.google.com/{TEST_FIREBASE_PROJECT_ID}",
            "aud": "other-project",
            "sub": "uid-123",
        }

    monkeypatch.setattr(id_token, "verify_firebase_token", _fake_bad_aud)
    with pytest.raises(UnauthorizedError) as exc_aud:
        verifier.verify_firebase_token("t", project_id=TEST_FIREBASE_PROJECT_ID)
    assert exc_aud.value.code == "invalid_token_audience"

    def _fake_ok(_token: str, _req: Any, audience: str) -> dict[str, Any]:
        return {
            "iss": f"https://securetoken.google.com/{TEST_FIREBASE_PROJECT_ID}",
            "aud": audience,
            "sub": "fb-uid-999",
            "email": "patient@example.test",
            "email_verified": False,
            "name": "New Patient",
            "firebase": {"sign_in_provider": "password"},
        }

    monkeypatch.setattr(id_token, "verify_firebase_token", _fake_ok)
    identity = verifier.verify_firebase_token("t", project_id=TEST_FIREBASE_PROJECT_ID)
    assert identity.google_sub == "firebase:fb-uid-999"
    assert identity.firebase_uid == "fb-uid-999"
    assert identity.auth_provider == "firebase"
    assert identity.email_verified is False
    assert identity.sign_in_provider == "password"


def test_dual_auth_routes_firebase_jwt_and_google_oauth() -> None:
    repo = InMemoryDemoUserDataRepository()
    fb_jwt = _make_unsigned_jwt(
        {"iss": f"https://securetoken.google.com/{TEST_FIREBASE_PROJECT_ID}"}
    )
    google_jwt = _make_unsigned_jwt({"iss": "https://accounts.google.com"})

    fb_verifier = _FakeFirebaseTokenVerifier(
        {
            fb_jwt: VerifiedGoogleIdentity(
                google_sub="firebase:uid-alice",
                firebase_uid="uid-alice",
                email="alice.fb@example.test",
                name="Alice Firebase",
                auth_provider="firebase",
                email_verified=True,
                sign_in_provider="password",
            )
        }
    )
    g_verifier = _FakeTokenVerifier(
        {
            google_jwt: VerifiedGoogleIdentity(
                google_sub="google-sub-alice",
                email="alice.g@example.test",
                name="Alice Google",
                auth_provider="google",
                email_verified=True,
            )
        }
    )
    settings = Settings(
        app_env="test",
        repository_backend="demo",
        google_client_id=TEST_CLIENT_ID,
        firebase_project_id=TEST_FIREBASE_PROJECT_ID,
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_user_data_repository] = lambda: repo
    app.dependency_overrides[get_token_verifier] = lambda: g_verifier
    app.dependency_overrides[get_firebase_token_verifier] = lambda: fb_verifier
    client = TestClient(app)

    r_fb = client.get("/api/family/me", headers=_auth(fb_jwt))
    assert r_fb.status_code == 200
    assert r_fb.json()["data"]["google_sub"] == "firebase:uid-alice"

    r_g = client.get("/api/family/me", headers=_auth(google_jwt))
    assert r_g.status_code == 200
    assert r_g.json()["data"]["google_sub"] == "google-sub-alice"

    # Distinct users despite same first name
    assert r_fb.json()["data"]["user_id"] != r_g.json()["data"]["user_id"]


def test_firebase_only_mode_accepts_firebase_and_rejects_google_or_bogus() -> None:
    repo = InMemoryDemoUserDataRepository()
    fb_jwt = _make_unsigned_jwt(
        {"iss": f"https://securetoken.google.com/{TEST_FIREBASE_PROJECT_ID}"}
    )
    google_jwt = _make_unsigned_jwt({"iss": "https://accounts.google.com"})

    fb_verifier = _FakeFirebaseTokenVerifier(
        {
            fb_jwt: VerifiedGoogleIdentity(
                google_sub="firebase:uid-only",
                firebase_uid="uid-only",
                email="only@example.test",
                auth_provider="firebase",
                email_verified=False,
            )
        }
    )
    settings = Settings(
        app_env="test",
        repository_backend="demo",
        google_client_id=None,
        firebase_project_id=TEST_FIREBASE_PROJECT_ID,
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_user_data_repository] = lambda: repo
    app.dependency_overrides[get_firebase_token_verifier] = lambda: fb_verifier
    client = TestClient(app)

    assert client.get("/api/family/me", headers=_auth(fb_jwt)).status_code == 200
    assert client.get("/api/family/me", headers=_auth(google_jwt)).status_code == 401
    assert client.get("/api/family/me", headers=_auth("not-a-jwt")).status_code == 401
