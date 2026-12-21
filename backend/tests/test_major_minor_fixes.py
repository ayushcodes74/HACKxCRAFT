"""Comprehensive regression tests for all Major and Minor audit fixes."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.repositories.user_data_demo_repository import InMemoryDemoUserDataRepository
from app.repositories.user_data_provider import get_user_data_repository
from app.services.auth import TokenVerifier, VerifiedGoogleIdentity, get_token_verifier

REPO_ROOT = Path(__file__).resolve().parents[2]
DEMO_DOCS = REPO_ROOT / "data" / "demo_docs"


class _FakeVerifier(TokenVerifier):
    def verify_id_token(self, token: str, *, client_id: str) -> VerifiedGoogleIdentity:
        return VerifiedGoogleIdentity(google_sub="sub-mm-1", email="mm@example.test", name="MM User")


def test_clean_demo_docs_do_not_false_trigger_low_quality(client) -> None:
    for fname, rtype in [
        ("rx_ortho_printed.png", "prescription"),
        ("rx_general_printed.png", "prescription"),
        ("lab_report_cbc_lipid.png", "lab_report"),
        ("bill_inflated_sample.png", "bill"),
    ]:
        p = DEMO_DOCS / fname
        with p.open("rb") as f:
            resp = client.post(
                "/api/ai/records/analyze",
                data={"record_type": rtype, "allow_cloud_vision": "false"},
                files={"file": (fname, f, "image/png")},
            )
        assert resp.status_code == 200
        d = resp.json()["data"]
        assert d["low_quality_warning"] is False, f"Unexpected low_quality_warning on {fname}: {d['warnings']}"


def test_ocr_glued_625_strip_and_report_guard_lakhs_units() -> None:
    import sys

    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    from ai.ocr_pipeline import _match_medicines
    from ai.report_guard import audit_bill_items, detect_health_myths, parse_lab_markers

    meds = _match_medicines("Augmentin 625Strip Rs. 520")
    assert "MED_003" in {m["med_id"] for m in meds["matches"]}

    markers = parse_lab_markers("Platelets 2.1 lakhs\nWBC 7.2 x10^3/uL")
    by_name = {m["marker"]: m for m in markers}
    assert by_name["Platelets"]["value"] == 210000.0
    assert by_name["Platelets"]["status"] == "normal"

    # Negation guard: "never stop insulin" must NOT flag
    neg = detect_health_myths("Doctors say never stop insulin suddenly.", lang="en")
    assert neg["flagged"] is False
    # "stop my bp tablet" MUST flag
    pos = detect_health_myths("Should I stop my BP tablet today?", lang="en")
    assert pos["flagged"] is True
    # Flexible phrasing with adjectives/articles (matches SafetyGuardPage quick sample)
    burn = detect_health_myths("Put toothpaste on a minor burn", lang="en")
    assert burn["flagged"] is True
    assert "unsafe_home_remedy" in {f["rule_id"] for f in burn["flags"]}
    assert "reference ranges" not in burn["disclaimer"].lower()
    # Negated unsafe remedy must NOT flag
    burn_neg = detect_health_myths("Don't put toothpaste on a minor burn", lang="en")
    assert burn_neg["flagged"] is False

    # Strip quantity scaling in bill audit
    audit = audit_bill_items(line_items=[{"item_name": "Pan 40 2 strips", "billed_inr": 230}])
    assert audit["all_items"][0]["severity"] == "within_range"

    # Missing-strength "Dolo" must not blindly match Dolo 650
    ambig = audit_bill_items(line_items=[{"item_name": "Dolo", "billed_inr": 35}])
    assert ambig["all_items"][0]["status"] == "no_benchmark"


def test_policy_calculator_icu_emergency_and_nonlinear_net_range() -> None:
    import sys

    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))
    from ai.policy_calculator import calculate_multi_policy_oop, compare_hospitals_with_policies

    wf_icu = calculate_multi_policy_oop(
        gross_expected_inr=200000,
        gross_low_inr=160000,
        gross_high_inr=240000,
        selected_plan_ids=["pmjay_demo"],
        specialty="Cardiology",
        treatment_type="ipd",
        room_category="icu",
        hospital_cashless_schemes=["PM-JAY"],
    )
    assert len(wf_icu["room_warnings"]) == 1

    # Non-linear upper bound above ₹5L annual cap (must exceed linear ratio!)
    wf_cap = calculate_multi_policy_oop(
        gross_expected_inr=400000,
        gross_low_inr=300000,
        gross_high_inr=700000,
        selected_plan_ids=["pmjay_demo"],
        specialty="Cardiology",
        treatment_type="surgery",
        room_category="general_ward",
        hospital_cashless_schemes=["PM-JAY"],
    )
    assert wf_cap["net_expected_inr"] == 0
    assert wf_cap["net_high_inr"] == 200000

    # Emergency Medicine matches all 10 emergency hospitals, not just 1
    cmp_em = compare_hospitals_with_policies(
        specialty="Emergency Medicine",
        treatment_type="ipd",
        room_category="icu",
        limit=15,
    )
    assert cmp_em["comparison_count"] == 10


def test_hindi_ayushman_sar_dard_and_journey_steps(client) -> None:
    r_hi = client.post("/api/chat", json={"message": "क्या आयुष्मान भारत से बिल भर जाएगा?"})
    assert r_hi.status_code == 200
    d_hi = r_hi.json()["data"]
    assert d_hi["coverage_summary"] is not None
    assert len(d_hi["coverage_summary"]["checks"]) >= 1

    r_cov = client.post("/api/chat", json={"message": "am I covered for knee replacement surgery?"})
    assert r_cov.status_code == 200
    assert r_cov.json()["data"]["coverage_summary"] is not None
    assert len(r_cov.json()["data"]["journey_steps"]) == 5

    r_sd = client.post("/api/ai/symptoms/route", json={"message": "mera sar dard ho raha hai"})
    assert r_sd.status_code == 200
    assert r_sd.json()["data"]["matched_id"] == "headache"


def test_hospitals_new_filters_and_doctors_endpoint(client) -> None:
    r1 = client.get("/api/hospitals?cashless_scheme=PM-JAY&facility=ICU&max_fee_inr=1000")
    assert r1.status_code == 200
    assert len(r1.json()["data"]) >= 1

    r2 = client.get("/api/hospitals/doctors?specialty=Cardiology")
    assert r2.status_code == 200
    assert len(r2.json()["data"]) >= 1

    # Partial lat/lng on /api/ai/compare must now return 422
    r3 = client.post("/api/ai/compare", json={"specialty": "Orthopedics", "lat": 23.23})
    assert r3.status_code == 422


def test_delete_plan_and_reminder_endpoints() -> None:
    repo = InMemoryDemoUserDataRepository()
    settings = Settings(
        app_env="test",
        repository_backend="demo",
        google_client_id="test-client",
        firebase_project_id=None,
    )
    app = create_app(settings=settings)
    app.dependency_overrides[get_user_data_repository] = lambda: repo
    app.dependency_overrides[get_token_verifier] = lambda: _FakeVerifier()
    client = TestClient(app)
    hdrs = {"Authorization": "Bearer valid"}

    m_id = client.post("/api/family/members", headers=hdrs, json={"name": "Alice", "relation": "Self"}).json()["data"]["member_id"]
    p_id = client.post("/api/plans", headers=hdrs, json={"member_id": m_id, "treatment_name": "Checkup"}).json()["data"]["plan_instance_id"]
    r_id = client.post(
        "/api/reminders",
        headers=hdrs,
        json={
            "member_id": m_id,
            "plan_instance_id": p_id,
            "title": "Follow-up",
            "reminder_type": "appointment",
            "due_datetime": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
        },
    ).json()["data"]["reminder_id"]

    assert client.delete(f"/api/reminders/{r_id}", headers=hdrs).status_code == 200
    assert client.delete(f"/api/plans/{p_id}", headers=hdrs).status_code == 200
    assert client.delete(f"/api/plans/{p_id}", headers=hdrs).status_code == 404
    assert client.delete(f"/api/family/members/{m_id}", headers=hdrs).status_code == 200
