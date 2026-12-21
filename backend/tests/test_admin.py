"""Focused tests for Backend Module 5: Admin CRUD, allowlist auth, and analytics."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import Settings
from app.exceptions import UnauthorizedError
from app.main import create_app
from app.repositories.cost_coverage_demo_repository import DemoCostCoverageRepository
from app.repositories.cost_coverage_provider import get_cost_coverage_repository
from app.repositories.demo_repository import DemoFacilityRepository
from app.repositories.provider import get_facility_repository
from app.services.auth import (
    FirebaseTokenVerifier,
    TokenVerifier,
    VerifiedGoogleIdentity,
    get_firebase_token_verifier,
    get_token_verifier,
)

TEST_CLIENT_ID = "test-admin-client.apps.googleusercontent.com"
TEST_FIREBASE_PROJECT_ID = "arogyanav-admin-test"


class _FakeAdminVerifier(TokenVerifier):
    def __init__(self) -> None:
        self._map = {
            "admin-sub-token": VerifiedGoogleIdentity(
                google_sub="admin-sub-001",
                email="ops@example.test",
                name="Admin By Sub",
            ),
            "admin-email-token": VerifiedGoogleIdentity(
                google_sub="other-sub-002",
                email="admin.lead@example.test",
                name="Admin By Email",
            ),
            "regular-user-token": VerifiedGoogleIdentity(
                google_sub="user-sub-999",
                email="regular@example.test",
                name="Regular User",
            ),
        }

    def verify_id_token(self, token: str, *, client_id: str) -> VerifiedGoogleIdentity:
        assert client_id == TEST_CLIENT_ID
        ident = self._map.get(token)
        if ident is None:
            raise UnauthorizedError(code="invalid_token", message="Invalid token.", details={})
        return ident


def _make_admin_client(
    *,
    admin_google_subs: tuple[str, ...] = ("admin-sub-001",),
    admin_emails: tuple[str, ...] = ("admin.lead@example.test",),
) -> tuple[TestClient, DemoFacilityRepository, DemoCostCoverageRepository]:
    fac_repo = DemoFacilityRepository()
    cost_repo = DemoCostCoverageRepository()
    settings = Settings(
        app_env="test",
        repository_backend="demo",
        google_client_id=TEST_CLIENT_ID,
        admin_google_subs=admin_google_subs,
        admin_emails=admin_emails,
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_token_verifier] = lambda: _FakeAdminVerifier()
    app.dependency_overrides[get_facility_repository] = lambda: fac_repo
    app.dependency_overrides[get_cost_coverage_repository] = lambda: cost_repo
    return TestClient(app), fac_repo, cost_repo


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_admin_missing_allowlist_returns_503() -> None:
    local_client, _, _ = _make_admin_client(admin_google_subs=(), admin_emails=())
    resp = local_client.get("/api/admin/analytics", headers=_auth("admin-sub-token"))
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "admin_auth_not_configured"


def test_admin_forbidden_for_non_allowlisted_user() -> None:
    local_client, _, _ = _make_admin_client()
    resp = local_client.get("/api/admin/analytics", headers=_auth("regular-user-token"))
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "admin_forbidden"

    # Supplying is_admin / role in body must be rejected (422) and never grant access
    spoof = local_client.post(
        "/api/admin/hospitals",
        headers=_auth("regular-user-token"),
        json={
            "hospital_id": "hosp_spoof",
            "name": "Spoof",
            "category": "private",
            "is_admin": True,
        },
    )
    assert spoof.status_code in (403, 422)


def test_admin_catalog_reads_require_allowlist() -> None:
    local_client, _, _ = _make_admin_client()

    for path in ("/api/admin/hospitals", "/api/admin/labs", "/api/admin/costs"):
        forbidden = local_client.get(path, headers=_auth("regular-user-token"))
        assert forbidden.status_code == 403

        allowed = local_client.get(path, headers=_auth("admin-sub-token"))
        assert allowed.status_code == 200
        assert isinstance(allowed.json()["data"], list)


def test_admin_create_and_update_hospital_with_demo_provenance() -> None:
    local_client, _, _ = _make_admin_client()

    create_resp = local_client.post(
        "/api/admin/hospitals",
        headers=_auth("admin-sub-token"),
        json={
            "hospital_id": "hosp_admin_demo_099",
            "name": "Demo Admin Created Hospital (Synthetic)",
            "category": "corporate",
            "phone": "+91-0000-999999",
            "latitude": 23.24,
            "longitude": 77.41,
            "emergency_available": True,
            "source": "provider_supplied",
            "data_status": "verified",  # Downgraded to synthetic in demo mode
        },
    )
    assert create_resp.status_code == 201
    body = create_resp.json()
    assert body["error"] is None
    assert body["data"]["hospital_id"] == "hosp_admin_demo_099"
    assert body["data"]["source"] == "synthetic_demo"
    assert body["data"]["data_status"] == "synthetic"
    assert body["data"]["last_verified"] is None
    assert any("not persistent" in n.lower() for n in body["meta"]["notes"])

    # Duplicate ID rejected with 409
    dup = local_client.post(
        "/api/admin/hospitals",
        headers=_auth("admin-sub-token"),
        json={
            "hospital_id": "hosp_admin_demo_099",
            "name": "Duplicate",
            "category": "private",
        },
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "hospital_already_exists"

    # PUT update allowed via admin email allowlist
    upd = local_client.put(
        "/api/admin/hospitals/hosp_admin_demo_099",
        headers=_auth("admin-email-token"),
        json={
            "name": "Demo Admin Updated Hospital (Synthetic)",
            "category": "trust",
            "emergency_available": False,
        },
    )
    assert upd.status_code == 200
    assert upd.json()["data"]["name"] == "Demo Admin Updated Hospital (Synthetic)"
    assert upd.json()["data"]["category"] == "trust"

    # Missing hospital returns 404
    missing = local_client.put(
        "/api/admin/hospitals/does_not_exist",
        headers=_auth("admin-sub-token"),
        json={"name": "X", "category": "private"},
    )
    assert missing.status_code == 404


def test_admin_update_cost_validation_and_provenance() -> None:
    local_client, _, _ = _make_admin_client()

    # Invalid range rejected
    bad = local_client.put(
        "/api/admin/costs/cost_demo_001",
        headers=_auth("admin-sub-token"),
        json={
            "treatment_name": "Cataract Surgery (Phaco)",
            "cost_min_inr": 30000,
            "cost_expected_inr": 25000,
            "cost_max_inr": 40000,
            "confidence_level": "medium",
            "data_source": "admin_demo_update",
        },
    )
    assert bad.status_code == 422

    ok = local_client.put(
        "/api/admin/costs/cost_demo_001",
        headers=_auth("admin-sub-token"),
        json={
            "hospital_id": "hosp_demo_001",
            "treatment_name": "Cataract Surgery (Phaco)",
            "cost_min_inr": 24000,
            "cost_expected_inr": 32000,
            "cost_max_inr": 45000,
            "confidence_level": "medium",
            "data_source": "admin_demo_update",
        },
    )
    assert ok.status_code == 200
    body = ok.json()
    assert body["data"]["cost_id"] == "cost_demo_001"
    assert body["data"]["cost_expected_inr"] == 32000.0
    assert body["data"]["source"] == "synthetic_demo"
    assert body["data"]["data_status"] == "synthetic"

    assert local_client.put(
        "/api/admin/costs/nonexistent_cost",
        headers=_auth("admin-sub-token"),
        json={
            "treatment_name": "Test",
            "cost_min_inr": 100,
            "cost_expected_inr": 200,
            "cost_max_inr": 300,
            "confidence_level": "low",
            "data_source": "admin_demo_update",
        },
    ).status_code == 404


def test_admin_analytics_aggregates_only_no_pii() -> None:
    local_client, _, _ = _make_admin_client()
    resp = local_client.get("/api/admin/analytics", headers=_auth("admin-sub-token"))
    assert resp.status_code == 200
    body = resp.json()
    assert body["error"] is None
    data = body["data"]
    assert data["usage_events_status"] == "unavailable"
    assert data["catalog_counts"]["total_hospitals"] == 4
    assert data["catalog_counts"]["total_ambulances"] == 3
    assert data["catalog_counts"]["total_blood_banks"] == 2
    assert all(isinstance(v, int) for v in data["catalog_counts"].values())
    assert isinstance(data["distributions"]["hospital_category"], dict)

    # Ensure zero personal/patient fields leak into analytics payload
    serialized = str(data).lower()
    for forbidden in ("@example", "patient_name", "known_conditions", "google_sub", "policy_number"):
        assert forbidden not in serialized


def test_admin_openapi_documented() -> None:
    local_client, _, _ = _make_admin_client()
    paths = local_client.get("/openapi.json").json()["paths"]
    assert "/api/admin/hospitals" in paths and "post" in paths["/api/admin/hospitals"]
    assert "/api/admin/hospitals/{hospital_id}" in paths and "put" in paths["/api/admin/hospitals/{hospital_id}"]
    assert "/api/admin/costs/{cost_id}" in paths and "put" in paths["/api/admin/costs/{cost_id}"]
    assert "/api/admin/analytics" in paths and "get" in paths["/api/admin/analytics"]


def test_admin_firebase_uid_allowed_and_unverified_email_blocked() -> None:
    import base64
    import json

    def _jwt_for(iss: str, sub: str) -> str:
        def _b64(obj: dict[str, str]) -> str:
            return base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")

        return f"{_b64({'alg': 'RS256'})}.{_b64({'iss': iss, 'sub': sub})}.sig"

    fb_admin_jwt = _jwt_for(f"https://securetoken.google.com/{TEST_FIREBASE_PROJECT_ID}", "fb-admin-001")
    fb_spoof_jwt = _jwt_for(f"https://securetoken.google.com/{TEST_FIREBASE_PROJECT_ID}", "attacker-999")

    class _FakeAdminFirebaseVerifier(FirebaseTokenVerifier):
        def verify_firebase_token(
            self, token: str, *, project_id: str
        ) -> VerifiedGoogleIdentity:
            assert project_id == TEST_FIREBASE_PROJECT_ID
            if token == fb_admin_jwt:
                return VerifiedGoogleIdentity(
                    google_sub="firebase:fb-admin-001",
                    firebase_uid="fb-admin-001",
                    email="ops@example.test",
                    auth_provider="firebase",
                    email_verified=False,
                )
            if token == fb_spoof_jwt:
                return VerifiedGoogleIdentity(
                    google_sub="firebase:attacker-999",
                    firebase_uid="attacker-999",
                    email="admin.lead@example.test",
                    auth_provider="firebase",
                    email_verified=False,
                )
            raise UnauthorizedError(code="invalid_token", message="Invalid.", details={})

    settings = Settings(
        app_env="test",
        repository_backend="demo",
        firebase_project_id=TEST_FIREBASE_PROJECT_ID,
        admin_firebase_uids=("fb-admin-001",),
        admin_emails=("admin.lead@example.test",),
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_firebase_token_verifier] = lambda: _FakeAdminFirebaseVerifier()
    app.dependency_overrides[get_facility_repository] = lambda: DemoFacilityRepository()
    app.dependency_overrides[get_cost_coverage_repository] = lambda: DemoCostCoverageRepository()
    client = TestClient(app)

    # Allowed strictly by ADMIN_FIREBASE_UIDS
    assert client.get("/api/admin/analytics", headers=_auth(fb_admin_jwt)).status_code == 200
    # Unverified Firebase email/password account matching ADMIN_EMAILS MUST be blocked (403)
    spoof = client.get("/api/admin/analytics", headers=_auth(fb_spoof_jwt))
    assert spoof.status_code == 403
    assert spoof.json()["error"]["code"] == "admin_forbidden"
