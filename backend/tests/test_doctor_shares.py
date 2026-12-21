"""Tests for temporary QR-based doctor record sharing (/api/shares)."""

from __future__ import annotations

import hashlib
import io
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.repositories.records_demo_repository import InMemoryDemoHealthRecordRepository
from app.repositories.records_provider import get_health_record_repository
from app.repositories.shares_demo_repository import InMemoryDemoShareRepository
from app.repositories.shares_provider import get_share_repository
from app.repositories.user_data_demo_repository import InMemoryDemoUserDataRepository
from app.repositories.user_data_provider import get_user_data_repository
from app.services.auth import TokenVerifier, VerifiedGoogleIdentity, get_token_verifier
from app.services.rate_limiter import reset_rate_limiter


class _MultiUserFakeVerifier(TokenVerifier):
    def verify_id_token(self, token: str, *, client_id: str) -> VerifiedGoogleIdentity:
        if token == "token-a":
            return VerifiedGoogleIdentity(
                google_sub="sub-share-a",
                email="alice@example.test",
                name="Alice Sharma",
            )
        if token == "token-b":
            return VerifiedGoogleIdentity(
                google_sub="sub-share-b",
                email="bob@example.test",
                name="Bob Verma",
            )
        raise ValueError("Invalid token")


def _make_client(*, rate_limit_enabled: bool = False):
    reset_rate_limiter()
    user_repo = InMemoryDemoUserDataRepository()
    share_repo = InMemoryDemoShareRepository()
    record_repo = InMemoryDemoHealthRecordRepository(user_repo)
    settings = Settings(
        app_env="test",
        repository_backend="demo",
        google_client_id="test-client-id",
        firebase_project_id=None,
        prewarm_ai=False,
        rate_limit_enabled=rate_limit_enabled,
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_user_data_repository] = lambda: user_repo
    app.dependency_overrides[get_share_repository] = lambda: share_repo
    app.dependency_overrides[get_health_record_repository] = lambda: record_repo
    app.dependency_overrides[get_token_verifier] = lambda: _MultiUserFakeVerifier()
    return TestClient(app), user_repo, share_repo


def _auth(tok: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {tok}"}


def _seed_user_and_member(client: TestClient, token: str = "token-a", *, consent: bool = True) -> str:
    if consent:
        pref = client.patch(
            "/api/family/me/preferences",
            headers=_auth(token),
            json={"privacy_consent_accepted": True},
        )
        assert pref.status_code == 200
    mem = client.post(
        "/api/family/members",
        headers=_auth(token),
        json={
            "name": "Alice Sharma",
            "relation": "Self",
            "age": 34,
            "blood_group": "B+",
            "known_conditions": "Mild asthma",
        },
    )
    assert mem.status_code == 201
    return mem.json()["data"]["member_id"]


def test_create_open_log_and_revoke_share_end_to_end() -> None:
    client, _, share_repo = _make_client()
    member_id = _seed_user_and_member(client)

    create_res = client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": member_id,
            "label": "Dr. Mehta – Ortho",
            "patient_display_name": "Alice",
            "expires_in_minutes": 60,
            "include_basic_profile": False,
            "records": [
                {
                    "id": "rep_1",
                    "title": "CBC Report",
                    "date": "2026-12-10",
                    "type": "lab_report",
                    "summary": "Hemoglobin 13.1 g/dL, normal range.",
                    "source": "rapidocr_local",
                    "raw_text": "Hemoglobin 13.1 g/dL\nWBC 6500 /uL",
                }
            ],
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()["data"]
    raw_token = created["share_token"]
    share_id = created["share_id"]
    assert len(raw_token) >= 40
    assert created["share_path"] == f"#share/{raw_token}"
    assert created["status"] == "active"

    # Only SHA-256 hash stored — plaintext token is never persisted.
    stored = share_repo.get_share_by_id(
        list(share_repo._shares.values())[0]["user_id"], share_id
    )
    assert stored is not None
    assert stored["token_hash"] == hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    assert raw_token not in str(stored)

    # Owner listing never leaks plaintext token or hash.
    listed = client.get("/api/shares", headers=_auth("token-a"), params={"member_id": member_id})
    assert listed.status_code == 200
    items = listed.json()["data"]
    assert len(items) == 1
    assert "share_token" not in items[0]
    assert "token_hash" not in items[0]

    # Doctor opens link without auth.
    pub = client.get(
        f"/api/shares/public/{raw_token}",
        headers={
            "User-Agent": (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
                "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
            )
        },
    )
    assert pub.status_code == 200
    assert "no-store" in pub.headers.get("cache-control", "")
    assert pub.headers.get("referrer-policy") == "no-referrer"
    assert "noindex" in pub.headers.get("x-robots-tag", "")
    assert pub.headers.get("x-content-type-options") == "nosniff"
    assert pub.headers.get("x-frame-options") == "DENY"

    doc_data = pub.json()["data"]
    assert doc_data["patient_display_name"] == "Alice"
    assert doc_data.get("basic_profile") is None
    assert len(doc_data["records"]) == 1
    assert doc_data["records"][0]["title"] == "CBC Report"
    # Full account details must never appear in the doctor response.
    for forbidden in ("user_id", "member_id", "email", "policies", "plans", "reminders", "share_id", "token_hash"):
        assert forbidden not in doc_data

    # Access history records coarse device/browser summary.
    logs_res = client.get(f"/api/shares/{share_id}/access-logs", headers=_auth("token-a"))
    assert logs_res.status_code == 200
    logs = logs_res.json()["data"]
    assert len(logs) == 1
    assert logs[0]["viewer_agent"] == "Mobile · Safari"
    assert len(logs[0]["ip_hash"]) == 16

    # Instant revocation immediately blocks subsequent opens with 410 and no record payload.
    rev = client.post(f"/api/shares/{share_id}/revoke", headers=_auth("token-a"))
    assert rev.status_code == 200
    assert rev.json()["data"]["status"] == "revoked"

    after_rev = client.get(f"/api/shares/public/{raw_token}")
    assert after_rev.status_code == 410
    assert after_rev.json()["error"]["code"] == "share_revoked"
    assert after_rev.json()["data"] is None
    assert "no-store" in after_rev.headers.get("cache-control", "")

    # Access count did not increment on revoked attempt.
    logs_after = client.get(f"/api/shares/{share_id}/access-logs", headers=_auth("token-a")).json()["data"]
    assert len(logs_after) == 1


def test_opt_in_basic_profile_and_expiry_enforcement() -> None:
    client, _, share_repo = _make_client()
    member_id = _seed_user_and_member(client)

    res = client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": member_id,
            "expires_in_minutes": 15,
            "include_basic_profile": True,
            "records": [{"id": "rep_x", "title": "X-Ray", "type": "lab_report"}],
        },
    )
    assert res.status_code == 201
    token = res.json()["data"]["share_token"]
    share_id = res.json()["data"]["share_id"]

    ok = client.get(f"/api/shares/public/{token}")
    assert ok.status_code == 200
    assert ok.json()["data"]["basic_profile"] == {
        "age": 34,
        "blood_group": "B+",
        "known_conditions": "Mild asthma",
    }

    # Force expiry in repository.
    share_repo._shares[share_id]["expires_at"] = datetime.now(timezone.utc) - timedelta(seconds=5)
    exp = client.get(f"/api/shares/public/{token}")
    assert exp.status_code == 410
    assert exp.json()["error"]["code"] == "share_expired"
    assert exp.json()["data"] is None


def test_consent_required_idor_isolation_and_revoke_all() -> None:
    client, _, _ = _make_client()

    # Consent required before creating share.
    mem_no_consent = _seed_user_and_member(client, "token-a", consent=False)
    blocked = client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": mem_no_consent,
            "expires_in_minutes": 60,
            "records": [{"id": "r1", "title": "Lab", "type": "lab_report"}],
        },
    )
    assert blocked.status_code == 422
    assert blocked.json()["error"]["code"] == "privacy_consent_required"

    # Enable consent for both users.
    client.patch("/api/family/me/preferences", headers=_auth("token-a"), json={"privacy_consent_accepted": True})
    mem_b = _seed_user_and_member(client, "token-b", consent=True)

    # User A creates a share.
    created_a = client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": mem_no_consent,
            "expires_in_minutes": 60,
            "records": [{"id": "r1", "title": "Alice Lab", "type": "lab_report"}],
        },
    ).json()["data"]

    # User B cannot create share for User A's member, view logs, or revoke User A's share.
    assert client.post(
        "/api/shares",
        headers=_auth("token-b"),
        json={
            "member_id": mem_no_consent,
            "expires_in_minutes": 60,
            "records": [{"id": "r1", "title": "Stolen", "type": "lab_report"}],
        },
    ).status_code == 404
    assert client.get(f"/api/shares/{created_a['share_id']}/access-logs", headers=_auth("token-b")).status_code == 404
    assert client.post(f"/api/shares/{created_a['share_id']}/revoke", headers=_auth("token-b")).status_code == 404
    assert client.get("/api/shares", headers=_auth("token-b")).json()["data"] == []

    # User B creates their own share; revoke-all by User A leaves User B's share active.
    created_b = client.post(
        "/api/shares",
        headers=_auth("token-b"),
        json={
            "member_id": mem_b,
            "expires_in_minutes": 60,
            "records": [{"id": "rb1", "title": "Bob Lab", "type": "lab_report"}],
        },
    ).json()["data"]

    rev_all = client.post("/api/shares/revoke-all", headers=_auth("token-a"))
    assert rev_all.status_code == 200
    assert rev_all.json()["data"]["revoked_count"] == 1
    assert client.get(f"/api/shares/public/{created_a['share_token']}").status_code == 410
    assert client.get(f"/api/shares/public/{created_b['share_token']}").status_code == 200


def test_validation_invalid_token_and_rate_limit() -> None:
    client, _, _ = _make_client(rate_limit_enabled=True)
    member_id = _seed_user_and_member(client)

    # Disallowed expiry duration & empty records rejected.
    assert client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": member_id,
            "expires_in_minutes": 30,
            "records": [{"id": "r1", "title": "T", "type": "lab_report"}],
        },
    ).status_code == 422
    assert client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={"member_id": member_id, "expires_in_minutes": 60, "records": []},
    ).status_code == 422

    # Short / malformed tokens return 404 (not 500 or leak).
    assert client.get("/api/shares/public/short").status_code == 404

    # 30 req/min limit on public share endpoint returns 429 on 31st request.
    bad_tok = "a" * 43
    for _ in range(29):
        assert client.get(f"/api/shares/public/{bad_tok}").status_code == 404
    limited = client.get(f"/api/shares/public/{bad_tok}")
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "rate_limited"


def _make_png_bytes() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    img = Image.new("RGB", (8, 8), color=(4, 59, 39))
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_pdf_bytes() -> bytes:
    return (
        b"%PDF-1.4\n"
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n"
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n"
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n"
        b"xref\n0 4\n0000000000 65535 f \n"
        b"0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n"
        b"trailer << /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%EOF\n"
    )


def test_share_serves_exact_original_files_with_security_and_isolation() -> None:
    client, _, share_repo = _make_client()
    mem_a = _seed_user_and_member(client, "token-a", consent=True)
    mem_b = _seed_user_and_member(client, "token-b", consent=True)
    mem_a2 = client.post(
        "/api/family/members",
        headers=_auth("token-a"),
        json={"name": "Second Member", "relation": "Spouse"},
    ).json()["data"]["member_id"]

    png_bytes = _make_png_bytes()
    pdf_bytes = _make_pdf_bytes()

    # Upload an exact PNG image and PDF document to User A's vault.
    up_png = client.post(
        "/api/records",
        headers=_auth("token-a"),
        data={"member_id": mem_a, "record_type": "prescription", "title": "16.png"},
        files={"file": ("16.png", png_bytes, "image/png")},
    )
    assert up_png.status_code == 201
    png_rec = up_png.json()["data"]
    assert png_rec["has_file"] is True

    up_pdf = client.post(
        "/api/records",
        headers=_auth("token-a"),
        data={"member_id": mem_a, "record_type": "lab_report", "title": "Blood Panel"},
        files={"file": ("blood_panel.pdf", pdf_bytes, "application/pdf")},
    )
    assert up_pdf.status_code == 201
    pdf_rec = up_pdf.json()["data"]

    # Unselected record in same member's vault must never be accessible via this share.
    up_unselected = client.post(
        "/api/records",
        headers=_auth("token-a"),
        data={"member_id": mem_a, "record_type": "bill", "title": "Private Bill"},
        files={"file": ("private_bill.png", png_bytes, "image/png")},
    )
    assert up_unselected.status_code == 201
    unselected_rec = up_unselected.json()["data"]

    # IDOR: User B cannot attach User A's vault record, nor can User A mix members.
    assert client.post(
        "/api/shares",
        headers=_auth("token-b"),
        json={
            "member_id": mem_b,
            "expires_in_minutes": 60,
            "records": [
                {
                    "id": png_rec["record_id"],
                    "title": "Stolen",
                    "type": "prescription",
                    "vault_record_id": png_rec["record_id"],
                }
            ],
        },
    ).status_code == 404
    assert client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": mem_a2,
            "expires_in_minutes": 60,
            "records": [
                {
                    "id": png_rec["record_id"],
                    "title": "Wrong Member",
                    "type": "prescription",
                    "vault_record_id": png_rec["record_id"],
                }
            ],
        },
    ).status_code == 404

    # Create share referencing both exact vaulted files.
    created_res = client.post(
        "/api/shares",
        headers=_auth("token-a"),
        json={
            "member_id": mem_a,
            "expires_in_minutes": 60,
            "records": [
                {
                    "id": png_rec["record_id"],
                    "title": "16.png",
                    "type": "prescription",
                    "vault_record_id": png_rec["record_id"],
                },
                {
                    "id": pdf_rec["record_id"],
                    "title": "Blood Panel",
                    "type": "lab_report",
                    "vault_record_id": pdf_rec["record_id"],
                },
            ],
        },
    )
    assert created_res.status_code == 201
    created = created_res.json()["data"]
    assert created["file_count"] == 2
    token = created["share_token"]
    share_id = created["share_id"]

    # Doctor opens metadata once.
    pub = client.get(f"/api/shares/public/{token}")
    assert pub.status_code == 200
    recs = pub.json()["data"]["records"]
    assert len(recs) == 2
    assert recs[0]["has_file"] is True
    assert recs[0]["original_filename"] == "16.png"
    assert recs[0]["mime_type"] == "image/png"
    assert recs[0]["file_size_bytes"] == len(png_bytes)
    assert recs[0]["file_sha256"] == hashlib.sha256(png_bytes).hexdigest()
    assert recs[0]["file_url"] == f"/api/shares/public/{token}/records/{png_rec['record_id']}/file"
    assert recs[1]["file_url"] == f"/api/shares/public/{token}/records/{pdf_rec['record_id']}/file"

    # Inline PNG preview returns exact original bytes & safe same-origin framing header.
    img_res = client.get(recs[0]["file_url"])
    assert img_res.status_code == 200
    assert img_res.content == png_bytes
    assert img_res.headers.get("content-type") == "image/png"
    assert 'inline; filename="16.png"' in img_res.headers.get("content-disposition", "")
    assert img_res.headers.get("x-frame-options") == "SAMEORIGIN"
    assert "frame-ancestors 'self'" in img_res.headers.get("content-security-policy", "")
    assert "no-store" in img_res.headers.get("cache-control", "")
    assert img_res.headers.get("referrer-policy") == "no-referrer"
    assert img_res.headers.get("x-content-type-options") == "nosniff"

    # Download PDF sets attachment + X-Frame-Options: DENY and streams exact PDF bytes.
    pdf_dl = client.get(f"{recs[1]['file_url']}?download=true")
    assert pdf_dl.status_code == 200
    assert pdf_dl.content == pdf_bytes
    assert pdf_dl.headers.get("content-type") == "application/pdf"
    assert 'attachment; filename="blood_panel.pdf"' in pdf_dl.headers.get("content-disposition", "")
    assert pdf_dl.headers.get("x-frame-options") == "DENY"

    # Loading files must not inflate the patient's view count (still 1 visit).
    logs = client.get(f"/api/shares/{share_id}/access-logs", headers=_auth("token-a")).json()["data"]
    assert len(logs) == 1

    # Unselected record ID is rejected even with valid share token.
    assert client.get(
        f"/api/shares/public/{token}/records/{unselected_rec['record_id']}/file"
    ).status_code == 404

    # Deleting the original file from the vault immediately stops doctor downloads.
    assert client.delete(
        f"/api/records/{pdf_rec['record_id']}", headers=_auth("token-a")
    ).status_code == 200
    assert client.get(recs[1]["file_url"]).status_code == 404

    # Expiry blocks remaining file immediately with 410.
    share_repo._shares[share_id]["expires_at"] = datetime.now(timezone.utc) - timedelta(seconds=5)
    assert client.get(recs[0]["file_url"]).status_code == 410

    # Revoking blocks remaining file with 410 share_revoked.
    client.post(f"/api/shares/{share_id}/revoke", headers=_auth("token-a"))
    rev_res = client.get(recs[0]["file_url"])
    assert rev_res.status_code == 410
    assert rev_res.json()["error"]["code"] == "share_revoked"
