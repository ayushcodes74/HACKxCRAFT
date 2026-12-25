"""Lightweight loader for Bhopal reference datasets in data/.

Handles PostgreSQL-style array strings (``{Item 1,Item 2}``), preserves blank
values as ``None``, computes straight-line Haversine distances, and provides
deterministic taxonomy normalization across hospitals, labs, medicines,
insurance rules, and symptom routing.
"""

from __future__ import annotations

import csv
import json
import math
from functools import lru_cache
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"

# Specialty synonym mapping between symptom_routing.json / ml_cost_training.csv
# and Bhopal hospitals.csv labels.
SPECIALTY_SYNONYMS: dict[str, set[str]] = {
    "general medicine": {"general medicine", "general", "general physician", "internal medicine"},
    "general": {"general", "general medicine"},
    "emergency medicine": {"emergency medicine", "emergency", "burn unit", "casualty"},
    "emergency": {"emergency", "emergency medicine"},
    "general surgery": {"general surgery", "general", "burn unit"},
    "dentistry": {"dentistry", "dental"},
    "dental": {"dentistry", "dental"},
    "pulmonology": {"pulmonology", "chest", "respiratory"},
    "ophthalmology": {"ophthalmology", "eye"},
    "dermatology": {"dermatology", "skin"},
    "psychiatry": {"psychiatry", "mental health"},
    "urology": {"urology"},
    "orthopedics": {"orthopedics", "ortho", "bone"},
    "cardiology": {"cardiology", "heart", "cardiac"},
    "ent": {"ent", "ear nose throat"},
    "gastroenterology": {"gastroenterology", "gastro"},
    "gynecology": {"gynecology", "obgyn", "obstetrics"},
    "neurology": {"neurology", "neuro"},
    "nephrology": {"nephrology", "kidney"},
    "oncology": {"oncology", "cancer"},
    "pediatrics": {"pediatrics", "child"},
}


def parse_pg_array(raw: str | None) -> list[str]:
    """Parse ``{A,B,C}`` or pipe/comma-separated strings into a clean list."""
    if raw is None:
        return []
    text = raw.strip()
    if not text:
        return []
    if text.startswith("{") and text.endswith("}"):
        text = text[1:-1]
    sep = "|" if "|" in text and "," not in text else ","
    return [item.strip().strip('"') for item in text.split(sep) if item.strip().strip('"')]


def _opt_float(raw: str | None) -> float | None:
    if raw is None or not raw.strip():
        return None
    try:
        return float(raw.strip())
    except ValueError:
        return None


def _opt_bool(raw: str | None) -> bool | None:
    if raw is None or not raw.strip():
        return None
    val = raw.strip().lower()
    if val in {"true", "1", "yes"}:
        return True
    if val in {"false", "0", "no"}:
        return False
    return None


def _opt_str(raw: str | None) -> str | None:
    if raw is None:
        return None
    val = raw.strip()
    return val or None


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Return approximate straight-line distance in kilometers."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 2)


def _read_csv(filename: str) -> list[dict[str, str]]:
    path = DATA_DIR / filename
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


@lru_cache(maxsize=1)
def load_hospitals() -> list[dict[str, Any]]:
    rows = _read_csv("hospitals.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        out.append(
            {
                "hospital_id": r["hospital_id"].strip(),
                "name": r["name"].strip(),
                "category": r["category"].strip().lower(),
                "address": r["address"].strip(),
                "latitude": _opt_float(r.get("latitude")),
                "longitude": _opt_float(r.get("longitude")),
                "phone": _opt_str(r.get("phone")),
                "specialties": parse_pg_array(r.get("specialties")),
                "facilities": parse_pg_array(r.get("facilities")),
                "room_tiers": parse_pg_array(r.get("room_tiers")),
                "emergency_available": _opt_bool(r.get("emergency_available")),
                "cashless_schemes": parse_pg_array(r.get("cashless_schemes")),
                "abdm_enabled": _opt_bool(r.get("abdm_enabled")),
                "rating": _opt_float(r.get("rating")),
                "operating_hours": _opt_str(r.get("operating_hours")),
                "source": "curated_public",
                "data_status": "unverified",
                "last_verified": None,
            }
        )
    return out


@lru_cache(maxsize=1)
def load_diagnostic_labs() -> list[dict[str, Any]]:
    rows = _read_csv("diagnostic_labs.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        out.append(
            {
                "lab_id": r["lab_id"].strip(),
                "name": r["name"].strip(),
                "lab_type": _opt_str(r.get("lab_type")),
                "address": r["address"].strip(),
                "latitude": _opt_float(r.get("latitude")),
                "longitude": _opt_float(r.get("longitude")),
                "phone": _opt_str(r.get("phone")),
                "home_collection": _opt_bool(r.get("home_collection")),
                "nabl_accredited": _opt_bool(r.get("nabl_accredited")),
                "report_turnaround_hrs": _opt_float(r.get("report_turnaround_hrs")),
                "operating_hours": _opt_str(r.get("operating_hours")),
                "source": "curated_public",
                "data_status": "unverified",
                "last_verified": None,
            }
        )
    return out


@lru_cache(maxsize=1)
def load_lab_test_prices() -> list[dict[str, Any]]:
    rows = _read_csv("lab_test_prices.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        lab_p = _opt_float(r.get("lab_price_inr"))
        hosp_p = _opt_float(r.get("avg_hospital_price_inr"))
        out.append(
            {
                "test_id": r["test_id"].strip(),
                "lab_id": r["lab_id"].strip(),
                "test_name": r["test_name"].strip(),
                "category": _opt_str(r.get("category")),
                "lab_price_inr": lab_p,
                "avg_hospital_price_inr": hosp_p,
                "savings_inr": round(hosp_p - lab_p, 2) if (lab_p is not None and hosp_p is not None) else None,
                "fasting_required": _opt_bool(r.get("fasting_required")),
                "source": _opt_str(r.get("source")) or "synthetic_demo",
                "data_status": _opt_str(r.get("data_status")) or "synthetic",
                "last_verified": _opt_str(r.get("last_verified")),
            }
        )
    return out


@lru_cache(maxsize=1)
def load_medicines() -> list[dict[str, Any]]:
    rows = _read_csv("medicines_jan_aushadhi.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        ja = _opt_float(r.get("jan_aushadhi_price_inr"))
        retail = _opt_float(r.get("avg_retail_brand_price_inr"))
        out.append(
            {
                "med_id": r["med_id"].strip(),
                "generic_salt": r["generic_salt"].strip(),
                "common_brands": parse_pg_array(r.get("common_brands")),
                "dosage_form": _opt_str(r.get("dosage_form")),
                "pack_size": _opt_str(r.get("pack_size")),
                "therapeutic_category": _opt_str(r.get("therapeutic_category")),
                "jan_aushadhi_price_inr": ja,
                "avg_retail_brand_price_inr": retail,
                "savings_inr": round(retail - ja, 2) if (ja is not None and retail is not None) else None,
                "savings_percent": round(100.0 * (retail - ja) / retail, 1)
                if (ja is not None and retail is not None and retail > 0)
                else None,
                "jan_aushadhi_code": _opt_str(r.get("jan_aushadhi_code")),
                "source": "curated_public",
                "data_status": "unverified",
                "last_verified": None,
            }
        )
    return out


@lru_cache(maxsize=1)
def load_jan_aushadhi_stores() -> list[dict[str, Any]]:
    rows = _read_csv("jan_aushadhi_stores.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        out.append(
            {
                "store_id": r["store_id"].strip(),
                "kendra_name": r["kendra_name"].strip(),
                "address": r["address"].strip(),
                "latitude": _opt_float(r.get("latitude")),
                "longitude": _opt_float(r.get("longitude")),
                "phone": _opt_str(r.get("phone")),
                "operating_hours": _opt_str(r.get("operating_hours")),
                "source": "curated_public",
                "data_status": "unverified",
                "last_verified": None,
            }
        )
    return out


@lru_cache(maxsize=1)
def load_treatment_costs() -> list[dict[str, Any]]:
    rows = _read_csv("treatment_costs.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        out.append(
            {
                "cost_id": r["cost_id"].strip(),
                "hospital_id": _opt_str(r.get("hospital_id")),
                "hospital_category": _opt_str(r.get("hospital_category")),
                "city_tier": _opt_str(r.get("city_tier")),
                "specialty": _opt_str(r.get("specialty")),
                "treatment_name": r["treatment_name"].strip(),
                "treatment_type": _opt_str(r.get("treatment_type")),
                "room_category": _opt_str(r.get("room_category")),
                "cost_min_inr": _opt_float(r.get("cost_min_inr")),
                "cost_expected_inr": _opt_float(r.get("cost_expected_inr")),
                "cost_max_inr": _opt_float(r.get("cost_max_inr")),
                "est_diagnostics_inr": _opt_float(r.get("est_diagnostics_inr")),
                "est_medicines_inr": _opt_float(r.get("est_medicines_inr")),
                "est_followup_inr": _opt_float(r.get("est_followup_inr")),
                "confidence_level": _opt_str(r.get("confidence_level")) or "low",
                "data_source": _opt_str(r.get("data_source")) or "synthetic_demo_treatment_costs_v1",
                "source": _opt_str(r.get("source")) or "synthetic_demo",
                "data_status": _opt_str(r.get("data_status")) or "synthetic",
                "last_verified": _opt_str(r.get("last_verified")),
            }
        )
    return out


@lru_cache(maxsize=1)
def load_insurance_rules() -> list[dict[str, Any]]:
    path = DATA_DIR / "insurance_rules.json"
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as f:
        return json.load(f)


@lru_cache(maxsize=1)
def load_symptom_routing() -> list[dict[str, Any]]:
    path = DATA_DIR / "symptom_routing.json"
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as f:
        return json.load(f)


@lru_cache(maxsize=1)
def load_ambulances() -> list[dict[str, Any]]:
    rows = _read_csv("ambulances.csv")
    return [
        {
            "ambulance_id": r["ambulance_id"].strip(),
            "service_name": r["service_name"].strip(),
            "driver_or_desk_name": _opt_str(r.get("driver_or_desk_name")),
            "phone": _opt_str(r.get("phone")),
            "vehicle_type": _opt_str(r.get("vehicle_type")),
            "service_area": _opt_str(r.get("service_area")),
            "latitude": _opt_float(r.get("latitude")),
            "longitude": _opt_float(r.get("longitude")),
            "available_24x7": _opt_bool(r.get("available_24x7")),
            "est_charge_per_km_inr": _opt_float(r.get("est_charge_per_km_inr")),
        }
        for r in rows
    ]


@lru_cache(maxsize=1)
def load_blood_banks() -> list[dict[str, Any]]:
    rows = _read_csv("blood_banks.csv")
    out: list[dict[str, Any]] = []
    for r in rows:
        out.append(
            {
                "blood_bank_id": r["blood_bank_id"].strip(),
                "name": r["name"].strip(),
                "address": _opt_str(r.get("address")),
                "latitude": _opt_float(r.get("latitude")),
                "longitude": _opt_float(r.get("longitude")),
                "phone": _opt_str(r.get("phone")),
                "is_govt": _opt_bool(r.get("is_govt")),
                "open_24x7": _opt_bool(r.get("open_24x7")),
                "stock_by_blood_group": {
                    "A+": _opt_str(r.get("stock_a_pos")),
                    "A-": _opt_str(r.get("stock_a_neg")),
                    "B+": _opt_str(r.get("stock_b_pos")),
                    "B-": _opt_str(r.get("stock_b_neg")),
                    "AB+": _opt_str(r.get("stock_ab_pos")),
                    "AB-": _opt_str(r.get("stock_ab_neg")),
                    "O+": _opt_str(r.get("stock_o_pos")),
                    "O-": _opt_str(r.get("stock_o_neg")),
                },
                "source": "curated_public",
                "data_status": "unverified",
            }
        )
    return out


def clear_caches() -> None:
    """Clear all cached dataset loaders so subsequent reads reload from disk."""
    for loader in (
        load_hospitals,
        load_diagnostic_labs,
        load_lab_test_prices,
        load_medicines,
        load_jan_aushadhi_stores,
        load_treatment_costs,
        load_insurance_rules,
        load_symptom_routing,
        load_ambulances,
        load_blood_banks,
    ):
        loader.cache_clear()


def hospital_matches_specialty(hospital: dict[str, Any], requested: str) -> bool:
    """Return True if a hospital lists the requested specialty (with synonyms)."""
    req_norm = requested.strip().lower()
    accepted = SPECIALTY_SYNONYMS.get(req_norm, {req_norm})
    hosp_specs = {s.strip().lower() for s in hospital.get("specialties", [])}
    return bool(hosp_specs & accepted)


def rank_hospitals(
    specialty: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    preference: str = "balanced",
    scheme: str | None = None,
    limit: int = 5,
    cost_estimator=None,
    required_specialties: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Rank Bhopal hospitals with explainable EN/HI 'why recommended' tags.

    When ``required_specialties`` has 2+ distinct specialties, strictly keeps only
    hospitals that list ALL required specialties (falling back to highest-coverage
    partial matches flagged with ``all_specialties_matched=False`` only when zero
    catalog hospitals cover every requested specialty).
    Uses ``best match for selected preferences`` terminology (never ``best hospital``).
    Omits ``distance_km`` when ``lat``/``lng`` are not provided.
    """
    hospitals = load_hospitals()
    req_specs: list[str] = []
    for sp in list(required_specialties or []) + ([specialty] if specialty else []):
        cleaned = str(sp or "").strip()
        if cleaned and cleaned.lower() not in {x.lower() for x in req_specs}:
            req_specs.append(cleaned)

    fallback_used = False
    all_specialties_matched = True
    if len(req_specs) >= 2:
        strict_matches = [
            h for h in hospitals if all(hospital_matches_specialty(h, sp) for sp in req_specs)
        ]
        if strict_matches:
            filtered = strict_matches
        else:
            all_specialties_matched = False
            scored_partial = [
                (
                    sum(1 for sp in req_specs if hospital_matches_specialty(h, sp)),
                    h,
                )
                for h in hospitals
            ]
            max_cov = max((cnt for cnt, _ in scored_partial), default=0)
            filtered = (
                [h for cnt, h in scored_partial if cnt == max_cov and cnt > 0]
                if max_cov > 0
                else ([h for h in hospitals if hospital_matches_specialty(h, "general medicine")] or list(hospitals))
            )
            fallback_used = True
    elif req_specs:
        filtered = [h for h in hospitals if hospital_matches_specialty(h, req_specs[0])]
        if not filtered:
            filtered = [h for h in hospitals if hospital_matches_specialty(h, "general medicine")] or list(hospitals)
            fallback_used = True
            all_specialties_matched = False
    else:
        filtered = list(hospitals)

    pref = (preference or "balanced").strip().lower()
    weights = {
        "balanced": {"cost": 0.35, "dist": 0.25, "rating": 0.20, "scheme": 0.20},
        "lowest_cost": {"cost": 0.65, "dist": 0.10, "rating": 0.10, "scheme": 0.15},
        "nearest": {"cost": 0.15, "dist": 0.60, "rating": 0.10, "scheme": 0.15},
        "best_facilities": {"cost": 0.15, "dist": 0.15, "rating": 0.50, "scheme": 0.20},
        "insurance_friendly": {"cost": 0.25, "dist": 0.15, "rating": 0.15, "scheme": 0.45},
    }.get(pref, {"cost": 0.35, "dist": 0.25, "rating": 0.20, "scheme": 0.20})

    enriched: list[dict[str, Any]] = []
    for h in filtered:
        dist: float | None = None
        if lat is not None and lng is not None and h["latitude"] is not None and h["longitude"] is not None:
            dist = haversine_km(lat, lng, h["latitude"], h["longitude"])

        matched_for_h = [sp for sp in req_specs if hospital_matches_specialty(h, sp)]
        missing_for_h = [sp for sp in req_specs if not hospital_matches_specialty(h, sp)]

        est_cost = None
        if cost_estimator is not None:
            if len(req_specs) >= 2:
                try:
                    est_cost = cost_estimator(
                        city_tier="tier_2",
                        hospital_category=h["category"],
                        specialty=req_specs[0],
                        specialties=req_specs,
                        treatment_type="consultation",
                        room_category="opd",
                        stay_days=0,
                        num_tests=1,
                    )
                except TypeError:
                    est_cost = cost_estimator(
                        city_tier="tier_2",
                        hospital_category=h["category"],
                        specialty=req_specs[0],
                        treatment_type="consultation",
                        room_category="opd",
                        stay_days=0,
                        num_tests=1,
                    )
            else:
                est_cost = cost_estimator(
                    city_tier="tier_2",
                    hospital_category=h["category"],
                    specialty=req_specs[0] if req_specs else "General Medicine",
                    treatment_type="consultation",
                    room_category="opd",
                    stay_days=0,
                    num_tests=1,
                )

        scheme_match = False
        if scheme:
            s_low = scheme.strip().lower()
            scheme_match = any(
                s_low in cs.lower() or cs.lower() in s_low for cs in h.get("cashless_schemes", [])
            )

        enriched.append(
            {
                **h,
                "distance_km": dist,
                "distance_method": "haversine_straight_line" if dist is not None else None,
                "estimated_opd_cost": est_cost,
                "expected_cost_inr": est_cost["expected_inr"] if est_cost else None,
                "scheme_matched": scheme_match,
                "specialty_fallback_used": fallback_used,
                "matched_specialties": matched_for_h,
                "missing_specialties": missing_for_h,
                "all_specialties_matched": not missing_for_h,
                "maps_url": (
                    f"https://www.google.com/maps/search/?api=1&query={h['latitude']},{h['longitude']}"
                    if h["latitude"] is not None and h["longitude"] is not None
                    else None
                ),
                "app_link": f"/hospitals/{h['hospital_id']}",
            }
        )

    costs = [e["expected_cost_inr"] for e in enriched if e["expected_cost_inr"] is not None]
    dists = [e["distance_km"] for e in enriched if e["distance_km"] is not None]
    min_c, max_c = (min(costs), max(costs)) if costs else (0, 1)
    min_d, max_d = (min(dists), max(dists)) if dists else (0, 1)

    for e in enriched:
        cost_score = (
            1.0 - ((e["expected_cost_inr"] - min_c) / (max_c - min_c))
            if (e["expected_cost_inr"] is not None and max_c > min_c)
            else 0.7
        )
        dist_score = (
            1.0 - ((e["distance_km"] - min_d) / (max_d - min_d))
            if (e["distance_km"] is not None and max_d > min_d)
            else 0.5
        )
        rating_score = ((e["rating"] or 3.5) / 5.0) * 0.7 + min(len(e["facilities"]) / 7.0, 1.0) * 0.3
        scheme_score = (
            1.0
            if e["scheme_matched"]
            else (0.6 if e.get("cashless_schemes") else 0.2)
        )
        # Re-normalize when distance is absent
        w_dist = weights["dist"] if e["distance_km"] is not None else 0.0
        w_total = weights["cost"] + w_dist + weights["rating"] + weights["scheme"]
        score = 100.0 * (
            weights["cost"] * cost_score
            + w_dist * dist_score
            + weights["rating"] * rating_score
            + weights["scheme"] * scheme_score
        ) / w_total
        e["match_score"] = round(score, 1)

        reasons_en: list[str] = []
        reasons_hi: list[str] = []
        if len(req_specs) >= 2:
            if not e["missing_specialties"]:
                joined = " + ".join(req_specs)
                reasons_en.append(f"Covers all requested departments: {joined}")
                reasons_hi.append(f"सभी आवश्यक विभाग उपलब्ध: {joined}")
            else:
                reasons_en.append(
                    f"Partial match ({len(e['matched_specialties'])}/{len(req_specs)}) — missing {', '.join(e['missing_specialties'])}"
                )
                reasons_hi.append(
                    f"आंशिक मिलान ({len(e['matched_specialties'])}/{len(req_specs)}) — उपलब्ध नहीं: {', '.join(e['missing_specialties'])}"
                )
        if e["expected_cost_inr"] is not None and e["expected_cost_inr"] == min_c and len(enriched) > 1:
            reasons_en.append("Lowest estimated cost among matched options")
            reasons_hi.append("विकल्पों में सबसे कम अनुमानित खर्च")
        if e["distance_km"] is not None and e["distance_km"] == min_d:
            reasons_en.append(f"Nearest straight-line option ({e['distance_km']} km)")
            reasons_hi.append(f"सबसे नज़दीकी विकल्प (लगभग {e['distance_km']} किमी)")
        if e["scheme_matched"] and scheme:
            reasons_en.append(f"Lists {scheme} acceptance (verify empanelment)")
            reasons_hi.append(f"{scheme} स्वीकार सूची में (सत्यापन आवश्यक)")
        elif "PM-JAY" in e.get("cashless_schemes", []):
            reasons_en.append("Lists PM-JAY acceptance")
            reasons_hi.append("PM-JAY सूचीबद्ध")
        if e.get("abdm_enabled"):
            reasons_en.append("ABDM Scan & Share flagged (unverified)")
            reasons_hi.append("ABDM स्कैन एंड शेयर फ्लैग (असत्यापित)")
        if fallback_used and len(req_specs) < 2:
            reasons_en.append("General Medicine fallback (exact specialty unavailable in demo seed)")
            reasons_hi.append("सामान्य चिकित्सा विकल्प (डेमो डेटा में सटीक विभाग उपलब्ध नहीं)")
        if not reasons_en:
            reasons_en.append(f"Matches selected specialty preferences ({e['category']} category)")
            reasons_hi.append(f"चयनित विभाग प्राथमिकता के अनुरूप ({e['category']})")

        e["why_recommended_en"] = reasons_en[:3]
        e["why_recommended_hi"] = reasons_hi[:3]

    enriched.sort(
        key=lambda x: (
            -len(x["matched_specialties"]),
            -x["match_score"],
            x["expected_cost_inr"] if x["expected_cost_inr"] is not None else 1e9,
        )
    )
    for i, e in enumerate(enriched[:limit]):
        e["match_label"] = "best match for selected preferences" if i == 0 else "alternative option"
    return enriched[:limit]
