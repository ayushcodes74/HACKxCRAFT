import React, { useEffect, useState } from "react";
import { apiFetch, buildMapsUrl, formatInr, humanizeLabel, humanizeReasonText, resolveApiUrl, sanitizeTelHref } from "../api/client";
import { getHospitalImage } from "../state/healthStore";

const CMP_SORT_LABELS = {
  lowest_net_cost: "Lowest Out-of-Pocket",
  lowest_gross_cost: "Lowest Gross Cost",
  best_facilities: "Most Features & Rating",
  nearest: "Nearest Distance",
};

const SPECIALTIES = [
  "Orthopedics",
  "Cardiology",
  "General Medicine",
  "General Surgery",
  "Ophthalmology",
  "Gynecology",
  "Pediatrics",
  "Gastroenterology",
  "Pulmonology",
  "ENT",
  "Neurology",
  "Nephrology",
  "Oncology",
  "Urology",
  "Dermatology",
  "Dentistry",
  "Psychiatry",
  "Emergency Medicine",
];

const FALLBACK_POLICIES = [
  { plan_id: "pmjay_demo", plan_name: "Ayushman Bharat (PM-JAY)", is_insurance: true, copay_percent: 0 },
  { plan_id: "cghs_demo", plan_name: "CGHS", is_insurance: true, copay_percent: 0 },
  { plan_id: "bhel_demo", plan_name: "BHEL Employee Health Scheme", is_insurance: true, copay_percent: 0 },
  { plan_id: "lic_health_demo", plan_name: "LIC Health Plan", is_insurance: true, copay_percent: 10 },
  { plan_id: "private_floater_demo", plan_name: "Private / Policybazaar Floater", is_insurance: true, copay_percent: 0 },
];

export default function CostCoveragePage({ coords, selectedMember, onAddCostPlan, onNavigateTab }) {
  const [hospitals, setHospitals] = useState([]);
  const [rules, setRules] = useState([]);
  const [savedNotice, setSavedNotice] = useState(false);
  const [savedCompareId, setSavedCompareId] = useState(null);

  // Side-by-side hospital comparison with single/multiple policies
  const [cmpSpecialty, setCmpSpecialty] = useState("Orthopedics");
  const [cmpTxType, setCmpTxType] = useState("opd");
  const [cmpRoom, setCmpRoom] = useState("semi_private");
  const [cmpPref, setCmpPref] = useState("lowest_net_cost");
  const [cmpPolicies, setCmpPolicies] = useState(["pmjay_demo"]);
  const [cmpLoading, setCmpLoading] = useState(false);
  const [cmpError, setCmpError] = useState("");
  const [cmpResult, setCmpResult] = useState(null);

  // Cost estimator state
  const [treatmentName, setTreatmentName] = useState("Total Knee Replacement (Unilateral)");
  const [treatmentType, setTreatmentType] = useState("surgery");
  const [specialty, setSpecialty] = useState("Orthopedics");
  const [hospitalId, setHospitalId] = useState("");
  const [hospitalCategory, setHospitalCategory] = useState("private");
  const [roomCategory, setRoomCategory] = useState("semi_private");
  const [includeAddons, setIncludeAddons] = useState(true);
  const [costLoading, setCostLoading] = useState(false);
  const [costError, setCostError] = useState("");
  const [ruleCostResult, setRuleCostResult] = useState(null);
  const [mlCostResult, setMlCostResult] = useState(null);

  // Coverage checker state
  const [planId, setPlanId] = useState("pmjay_demo");
  const [covType, setCovType] = useState("ipd");
  const [covCategory, setCovCategory] = useState("orthopedics");
  const [covTreatment, setCovTreatment] = useState("Total Knee Replacement");
  const [covHospitalId, setCovHospitalId] = useState("HOSP_001");
  const [covRoom, setCovRoom] = useState("semi_private");
  const [covLoading, setCovLoading] = useState(false);
  const [covError, setCovError] = useState("");
  const [covResult, setCovResult] = useState(null);

  useEffect(() => {
    apiFetch("/api/hospitals?limit=50")
      .then((res) => setHospitals(res.data || []))
      .catch((err) => setCostError(`Could not load hospital list: ${err.message}`));
    fetch(resolveApiUrl("/data/insurance_rules.json"))
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setRules(data);
      })
      .catch(() => {
        // Fallback demo policy list remains active when static /data mount is unavailable
      });
  }, []);

  const policyOptions = (rules.length > 0 ? rules : FALLBACK_POLICIES).filter(
    (r) => r.is_insurance !== false
  );

  const toggleCmpPolicy = (pid) => {
    setCmpPolicies((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  };

  useEffect(() => {
    let cancelled = false;
    setCmpLoading(true);
    setCmpError("");
    const effectiveRoom = cmpTxType === "opd" || cmpTxType === "consultation" ? "opd" : cmpRoom;
    const payload = {
      specialty: cmpSpecialty,
      treatment_type: cmpTxType,
      room_category: effectiveRoom,
      plan_ids: cmpPolicies,
      preference: cmpPref,
      include_addons: true,
      limit: 8,
    };
    if (coords?.enabled && coords.lat !== "" && coords.lng !== "") {
      payload.lat = Number(coords.lat);
      payload.lng = Number(coords.lng);
    }
    apiFetch("/api/ai/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!cancelled) setCmpResult(res.data);
      })
      .catch((err) => {
        if (!cancelled) setCmpError(err.message);
      })
      .finally(() => {
        if (!cancelled) setCmpLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cmpSpecialty, cmpTxType, cmpRoom, cmpPref, cmpPolicies, coords?.enabled, coords?.lat, coords?.lng]);

  const handleEstimateBoth = async (e) => {
    e.preventDefault();
    setCostLoading(true);
    setCostError("");
    try {
      const rulePayload = {
        treatment_name: treatmentName.trim(),
        include_addons: includeAddons,
      };
      if (treatmentType) rulePayload.treatment_type = treatmentType;
      if (specialty.trim()) rulePayload.specialty = specialty.trim();
      if (hospitalId) rulePayload.hospital_id = hospitalId;
      if (hospitalCategory) rulePayload.hospital_category = hospitalCategory;
      if (roomCategory) rulePayload.room_category = roomCategory;

      const mlPayload = {
        city_tier: "tier_2",
        hospital_category: hospitalCategory || "private",
        specialty: specialty.trim() || "General Medicine",
        treatment_type: treatmentType || "consultation",
        room_category: roomCategory || "opd",
        include_addons: includeAddons,
      };

      const [ruleRes, mlRes] = await Promise.all([
        apiFetch("/api/cost/estimate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(rulePayload),
        }),
        apiFetch("/api/ai/cost/predict", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(mlPayload),
        }),
      ]);
      setRuleCostResult(ruleRes.data);
      setMlCostResult(mlRes.data);
    } catch (err) {
      setCostError(err.message);
    } finally {
      setCostLoading(false);
    }
  };

  const handleCoverageCheck = async (e) => {
    e.preventDefault();
    setCovLoading(true);
    setCovError("");
    try {
      const payload = {
        plan_id: planId,
        treatment_type: covType,
      };
      if (covCategory.trim()) payload.treatment_category = covCategory.trim();
      if (covTreatment.trim()) payload.treatment_name = covTreatment.trim();
      if (covHospitalId) payload.hospital_id = covHospitalId;
      if (covRoom) payload.requested_room_category = covRoom;

      const res = await apiFetch("/api/coverage/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setCovResult(res.data);
    } catch (err) {
      setCovError(err.message);
    } finally {
      setCovLoading(false);
    }
  };

  return (
    <div>
      {/* FULL-WIDTH HOSPITAL COST vs FEATURES COMPARISON WITH MULTI-POLICY STACKING */}
      <section className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div>
            <h2>Compare Hospitals: Cost Plan vs. Features (1 or Multiple Policies)</h2>
            <p className="muted">
              Select <strong>none, one, or multiple policies</strong> to see each Bhopal hospital&apos;s features, gross ML cost plan, policy-by-policy deduction waterfall, and estimated out-of-pocket cost.
            </p>
          </div>
        </div>

        <div className="form-grid">
          <label className="field" htmlFor="cmp-specialty">
            Specialty
            <select
              id="cmp-specialty"
              name="cmp_specialty"
              value={cmpSpecialty}
              onChange={(e) => setCmpSpecialty(e.target.value)}
            >
              {SPECIALTIES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="field" htmlFor="cmp-tx-type">
            Treatment Type
            <select
              id="cmp-tx-type"
              name="cmp_tx_type"
              value={cmpTxType}
              onChange={(e) => {
                const next = e.target.value;
                setCmpTxType(next);
                if (next === "opd" || next === "consultation") setCmpRoom("opd");
                else if (cmpRoom === "opd") setCmpRoom("semi_private");
              }}
            >
              <option value="surgery">Surgery</option>
              <option value="ipd">IPD (Inpatient)</option>
              <option value="opd">OPD (Outpatient)</option>
              <option value="consultation">Consultation</option>
              <option value="day_care">Day Care</option>
              <option value="diagnostic">Diagnostic</option>
            </select>
          </label>
          <label className="field" htmlFor="cmp-room">
            Room Tier
            <select
              id="cmp-room"
              name="cmp_room"
              value={cmpTxType === "opd" || cmpTxType === "consultation" ? "opd" : cmpRoom}
              disabled={cmpTxType === "opd" || cmpTxType === "consultation"}
              onChange={(e) => setCmpRoom(e.target.value)}
            >
              <option value="general_ward">General Ward</option>
              <option value="semi_private">Semi-Private</option>
              <option value="private">Private</option>
              <option value="deluxe">Deluxe</option>
              <option value="opd">OPD</option>
            </select>
          </label>
          <label className="field" htmlFor="cmp-pref">
            Sort By
            <select
              id="cmp-pref"
              name="cmp_pref"
              value={cmpPref}
              onChange={(e) => setCmpPref(e.target.value)}
            >
              <option value="lowest_net_cost">Lowest Out-of-Pocket</option>
              <option value="lowest_gross_cost">Lowest Gross Cost</option>
              <option value="best_facilities">Most Features &amp; Rating</option>
              <option value="nearest">Nearest Distance</option>
            </select>
          </label>
        </div>

        <div style={{ marginTop: 12 }}>
          <div className="hosp-group-label" style={{ marginBottom: 6 }}>
            Apply Policies (Select 1 or Multiple — Government/Employer claims apply first, Private top-ups next)
          </div>
          <div className="policy-pill-strip" role="group" aria-label="Select policies to apply">
            {policyOptions.map((r) => {
              const active = cmpPolicies.includes(r.plan_id);
              const isIdOnly = r.is_insurance === false;
              return (
                <button
                  key={r.plan_id}
                  type="button"
                  aria-pressed={active}
                  className={`policy-pill ${active ? "active" : ""} ${isIdOnly ? "id-only" : ""}`}
                  onClick={() => toggleCmpPolicy(r.plan_id)}
                >
                  <span>{active ? "✓ " : "+ "}</span>
                  <span>{r.plan_name.replace(" (Demo)", "")}</span>
                  {isIdOnly && <span className="pill-subtag">ID only</span>}
                  {r.is_insurance && r.copay_percent > 0 && (
                    <span className="pill-subtag">{r.copay_percent}% co-pay</span>
                  )}
                </button>
              );
            })}
            {cmpPolicies.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setCmpPolicies([])}
              >
                Clear All
              </button>
            )}
            {selectedMember && (selectedMember.policies || []).length > 0 && (
              <button
                type="button"
                className="btn btn-lime btn-sm"
                onClick={() =>
                  setCmpPolicies(
                    Array.from(
                      new Set(
                        selectedMember.policies
                          .map((p) => p.planId)
                          .filter(Boolean)
                      )
                    )
                  )
                }
              >
                Use {selectedMember.name.split(" ")[0]}&apos;s Policies
              </button>
            )}
          </div>
        </div>

        {cmpError && <div className="alert alert-err" style={{ marginTop: 12 }}>{cmpError}</div>}

        {cmpLoading ? (
          <p className="muted" style={{ marginTop: 14 }}>Comparing hospitals &amp; recalculating policies…</p>
        ) : cmpResult?.hospitals?.length > 0 ? (
          <>
            <div className="cmp-results-bar">
              <span>
                <strong>{cmpResult.hospitals.length}</strong>{" "}
                {cmpResult.hospitals.length === 1 ? "hospital" : "hospitals"} compared
                {cmpPolicies.length > 0
                  ? ` · ${cmpPolicies.length} ${cmpPolicies.length === 1 ? "policy" : "policies"} applied`
                  : " · no policy applied"}
              </span>
              <span className="muted">
                Sorted by {CMP_SORT_LABELS[cmpPref] || humanizeLabel(cmpPref)}
              </span>
            </div>

            <div className="cmp-cards-list">
              {cmpResult.hospitals.map((h, idx) => {
                const tel = sanitizeTelHref(h.phone);
                const maps = h.maps_url || buildMapsUrl(h.latitude, h.longitude);
                const facilities = Array.isArray(h.facilities) ? h.facilities : [];
                const visibleFacilities = facilities.slice(0, 4);
                const extraFacilities = facilities.length - visibleFacilities.length;
                const appliedPolicies = Array.isArray(h.applied_policies) ? h.applied_policies : [];
                const isTopPick = idx === 0;
                const isAdded = savedCompareId === h.hospital_id;

                return (
                  <article
                    key={h.hospital_id}
                    className={`cmp-card ${isTopPick ? "cmp-card-top" : ""}`}
                  >
                    <div className="cmp-card-media">
                      <img
                        src={getHospitalImage(h)}
                        alt={`${h.name} illustrative facility photo`}
                        loading="lazy"
                      />
                      <div className="cmp-media-top">
                        <span className="badge badge-solid">{humanizeLabel(h.category)}</span>
                        {h.rating != null && (
                          <span className="rating-pill cmp-media-rating" title="Illustrative rating">
                            ★ {Number(h.rating).toFixed(1)}
                          </span>
                        )}
                      </div>
                      <div className="cmp-media-bottom">
                        {isTopPick && (
                          <span className="cmp-rank-pill">
                            {cmpPref === "lowest_net_cost"
                              ? "#1 Lowest OOP"
                              : cmpPref === "lowest_gross_cost"
                              ? "#1 Lowest Gross"
                              : cmpPref === "nearest"
                              ? "#1 Nearest"
                              : "#1 Top Rated"}
                          </span>
                        )}
                        {h.distance_km != null && (
                          <span className="hosp-distance-pill cmp-media-dist">
                            {h.distance_km} km
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="cmp-card-body">
                      <div className="cmp-card-header">
                        <div className="cmp-card-heading">
                          <h3 className="cmp-card-title">{h.name}</h3>
                          <div className="cmp-status-badges">
                            {h.emergency_available && (
                              <span className="badge badge-err">24×7 ER</span>
                            )}
                            {h.abdm_enabled && (
                              <span className="badge badge-ok">ABDM</span>
                            )}
                          </div>
                        </div>

                        <div className="cmp-card-actions">
                          <button
                            type="button"
                            className={`btn btn-sm ${isAdded ? "btn-lime" : "btn-primary"}`}
                            onClick={() => {
                              const ok = onAddCostPlan({
                                hospitalId: h.hospital_id,
                                hospitalName: h.name,
                                treatmentName: `${cmpSpecialty} (${humanizeLabel(cmpTxType)})`,
                                specialty: cmpSpecialty,
                                roomCategory: cmpTxType === "opd" || cmpTxType === "consultation" ? "opd" : cmpRoom,
                                baseCostInr: h.breakdown?.base_treatment_inr || h.net_expected_inr,
                                diagnosticsCostInr: h.breakdown?.diagnostics_inr || 0,
                                medicinesCostInr: h.breakdown?.medicines_inr || 0,
                                followupCostInr: h.breakdown?.followup_inr || 0,
                                savingsInr: h.total_covered_inr || 0,
                              });
                              if (ok === false) return;
                              setSavedCompareId(h.hospital_id);
                              setTimeout(() => setSavedCompareId(null), 2200);
                            }}
                          >
                            {isAdded ? "✓ Added" : "+ Add to Plan"}
                          </button>
                          {maps && (
                            <a
                              className="btn btn-secondary btn-sm cmp-action-link"
                              href={maps}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Map ↗
                            </a>
                          )}
                          {tel && (
                            <a className="btn btn-secondary btn-sm cmp-action-link" href={tel}>
                              Call
                            </a>
                          )}
                        </div>
                      </div>

                      {(facilities.length > 0 || (h.room_tiers || []).length > 0 || (h.cashless_schemes || []).length > 0) && (
                        <div className="cmp-card-meta">
                          {visibleFacilities.length > 0 && (
                            <div className="cmp-facility-chips">
                              {visibleFacilities.map((f) => (
                                <span className="badge badge-soft" key={f}>{f}</span>
                              ))}
                              {extraFacilities > 0 && (
                                <span className="badge" title={facilities.slice(4).join(", ")}>
                                  +{extraFacilities}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="cmp-meta-lines">
                            {(h.room_tiers || []).length > 0 && (
                              <span>
                                <strong>Rooms:</strong> {h.room_tiers.join(", ")}
                              </span>
                            )}
                            {(h.cashless_schemes || []).length > 0 && (
                              <span>
                                <strong>Cashless:</strong> {h.cashless_schemes.join(", ")}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="cmp-cost-grid">
                        <div className="cmp-cost-box">
                          <span className="cmp-cost-label">Gross Cost Plan</span>
                          <div className="cmp-cost-value">{formatInr(h.gross_expected_inr)}</div>
                          <div className="cmp-cost-range">
                            Range {formatInr(h.gross_low_inr)} – {formatInr(h.gross_high_inr)}
                          </div>
                          {h.breakdown && (
                            <div className="cmp-breakdown-grid">
                              <div><span>Base</span><strong>{formatInr(h.breakdown.base_treatment_inr)}</strong></div>
                              <div><span>Diag</span><strong>{formatInr(h.breakdown.diagnostics_inr)}</strong></div>
                              <div><span>Meds</span><strong>{formatInr(h.breakdown.medicines_inr)}</strong></div>
                              <div><span>F/U</span><strong>{formatInr(h.breakdown.followup_inr)}</strong></div>
                            </div>
                          )}
                        </div>

                        <div className="cmp-cost-box cmp-cost-policies">
                          <span className="cmp-cost-label">
                            Applied Policies ({cmpPolicies.length})
                          </span>
                          {appliedPolicies.length === 0 ? (
                            <p className="cmp-empty-policy">
                              No policy selected — full estimated gross bill applies.
                            </p>
                          ) : (
                            <div className="cmp-wf-list">
                              {appliedPolicies.map((ap) => (
                                <div className="cmp-wf-item" key={ap.plan_id}>
                                  <div className="cmp-wf-top">
                                    <strong>{ap.plan_name.replace(" (Demo)", "")}</strong>
                                    <span
                                      className={`badge ${
                                        ap.deducted_inr > 0
                                          ? "badge-ok"
                                          : ap.status === "not_insurance"
                                          ? "badge-warn"
                                          : ""
                                      }`}
                                    >
                                      {ap.deducted_inr > 0
                                        ? `−${formatInr(ap.deducted_inr)}`
                                        : ap.status === "not_insurance"
                                        ? "ID only (₹0)"
                                        : "₹0"}
                                    </span>
                                  </div>
                                  <p className="cmp-wf-reason">{humanizeReasonText(ap.reason)}</p>
                                  {ap.room_warning && (
                                    <div className="cmp-room-warn">
                                      ⚠ {humanizeReasonText(ap.room_warning)}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="cmp-cost-box cmp-cost-oop">
                          <span className="cmp-cost-label">Est. Out-of-Pocket</span>
                          <div className="cmp-oop-hero">{formatInr(h.net_expected_inr)}</div>
                          {h.total_covered_inr > 0 ? (
                            <span className="badge badge-ok cmp-oop-badge">
                              Covers {formatInr(h.total_covered_inr)} ({h.coverage_percent}%)
                            </span>
                          ) : (
                            <span className="muted" style={{ fontSize: "0.76rem" }}>
                              No deduction applied
                            </span>
                          )}
                          <div className="cmp-cost-range" style={{ marginTop: 6 }}>
                            Range {formatInr(h.net_low_inr)} – {formatInr(h.net_high_inr)}
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            <p className="disclaimer">{cmpResult.disclaimer}</p>
          </>
        ) : (
          <p className="muted" style={{ marginTop: 12 }}>No hospitals found for comparison.</p>
        )}
      </section>

      <div className="grid-2">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Treatment Cost Estimator</h2>
            <p className="muted">
              Compares stored hospital/benchmark records with the ML itemized cost model.
            </p>
          </div>
        </div>

        <form onSubmit={handleEstimateBoth}>
          <div className="form-grid-2">
            <label className="field span-all" htmlFor="cost-treatment">
              Treatment / Procedure Name
              <input
                id="cost-treatment"
                name="treatment_name"
                type="text"
                value={treatmentName}
                onChange={(e) => setTreatmentName(e.target.value)}
                required
              />
            </label>
            <label className="field" htmlFor="cost-type">
              Treatment Type
              <select
                id="cost-type"
                name="treatment_type"
                value={treatmentType}
                onChange={(e) => setTreatmentType(e.target.value)}
              >
                <option value="surgery">Surgery</option>
                <option value="ipd">IPD (Inpatient)</option>
                <option value="opd">OPD (Outpatient)</option>
                <option value="consultation">Consultation</option>
                <option value="day_care">Day Care</option>
                <option value="diagnostic">Diagnostic</option>
              </select>
            </label>
            <label className="field" htmlFor="cost-specialty">
              Specialty
              <input
                id="cost-specialty"
                name="specialty"
                type="text"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
              />
            </label>
            <label className="field span-all" htmlFor="cost-hospital">
              Specific Hospital
              <select
                id="cost-hospital"
                name="hospital_id"
                value={hospitalId}
                onChange={(e) => setHospitalId(e.target.value)}
              >
                <option value="">Any / Benchmark</option>
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id}>
                    {h.hospital_id} — {h.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" htmlFor="cost-hcat">
              Hospital Category
              <select
                id="cost-hcat"
                name="hospital_category"
                value={hospitalCategory}
                onChange={(e) => setHospitalCategory(e.target.value)}
              >
                <option value="govt">Government</option>
                <option value="trust">Trust</option>
                <option value="private">Private</option>
                <option value="corporate">Corporate</option>
              </select>
            </label>
            <label className="field" htmlFor="cost-room">
              Room Category
              <select
                id="cost-room"
                name="room_category"
                value={roomCategory}
                onChange={(e) => setRoomCategory(e.target.value)}
              >
                <option value="general_ward">General Ward</option>
                <option value="semi_private">Semi-Private</option>
                <option value="private">Private</option>
                <option value="opd">OPD</option>
              </select>
            </label>
            <label className="check-row span-all" htmlFor="cost-addons">
              <input
                id="cost-addons"
                name="include_addons"
                type="checkbox"
                checked={includeAddons}
                onChange={(e) => setIncludeAddons(e.target.checked)}
              />
              <span>Include Diagnostics, Medicines &amp; Follow-up</span>
            </label>
          </div>

          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={costLoading}>
              {costLoading ? "Estimating..." : "Estimate Cost"}
            </button>
          </div>
        </form>

        {costError && <div className="alert alert-err" style={{ marginTop: 14 }}>{costError}</div>}

        {ruleCostResult && (
          <div style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: "0.94rem", marginBottom: 6 }}>
              1. Stored Benchmark / Hospital Record
            </h3>
            {ruleCostResult.estimate_status === "estimate_available" ? (
              <>
                <div className="stat-row-3">
                  <div className="stat-box">
                    <div className="label">Low</div>
                    <div className="value">{formatInr(ruleCostResult.low_inr)}</div>
                  </div>
                  <div className="stat-box">
                    <div className="label">Expected</div>
                    <div className="value">{formatInr(ruleCostResult.expected_inr)}</div>
                  </div>
                  <div className="stat-box">
                    <div className="label">High</div>
                    <div className="value">{formatInr(ruleCostResult.high_inr)}</div>
                  </div>
                </div>
                <div className="inline-meta muted">
                  <span>
                    Matched <strong>{ruleCostResult.matched_context?.treatment_name}</strong>
                  </span>
                  <span className="badge">
                    {humanizeLabel(ruleCostResult.matched_context?.match_type)}
                  </span>
                  <span className="badge badge-info">
                    Confidence: {humanizeLabel(ruleCostResult.confidence_level)}
                  </span>
                </div>
              </>
            ) : (
              <div className="alert alert-warn">
                {ruleCostResult.message || "No exact stored benchmark record matched."}
              </div>
            )}
          </div>
        )}

        {mlCostResult && (
          <div style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: "0.94rem", marginBottom: 6 }}>
              2. ML Itemized Cost Prediction (Gross Pre-Insurance)
            </h3>
            <div className="stat-row-2">
              <div className="stat-box">
                <div className="label">ML Range</div>
                <div className="value nowrap">
                  {formatInr(mlCostResult.low_inr)} – {formatInr(mlCostResult.high_inr)}
                </div>
              </div>
              <div className="stat-box">
                <div className="label">ML Expected</div>
                <div className="value">{formatInr(mlCostResult.expected_inr)}</div>
              </div>
            </div>
            <div className="inline-meta" style={{ marginBottom: 8 }}>
              <span className="badge badge-info">
                Confidence: {humanizeLabel(mlCostResult.confidence_level)}
                {mlCostResult.confidence_score != null
                  ? ` (${Math.round(Number(mlCostResult.confidence_score) * 100)}%)`
                  : ""}
              </span>
              <span className="badge">
                Source: {mlCostResult.data_source || mlCostResult.source || "synthetic_demo"}
              </span>
              <span className="badge badge-warn">
                Status: {humanizeLabel(mlCostResult.data_status || "synthetic")}
              </span>
            </div>
            {mlCostResult.confidence_basis && (
              <p className="muted" style={{ fontSize: "0.78rem", marginBottom: 8 }}>
                {mlCostResult.confidence_basis}
              </p>
            )}
            {Array.isArray(mlCostResult.assumptions) && mlCostResult.assumptions.length > 0 && (
              <p className="muted" style={{ fontSize: "0.76rem", marginBottom: 8 }}>
                <strong>Assumptions:</strong> {mlCostResult.assumptions.join(" · ")}
              </p>
            )}
            {mlCostResult.breakdown && (
              <div className="table-wrap">
                <table>
                  <tbody>
                    <tr><td>Base Treatment</td><td className="nowrap"><strong>{formatInr(mlCostResult.breakdown.base_treatment_inr)}</strong></td></tr>
                    <tr><td>Diagnostics</td><td className="nowrap"><strong>{formatInr(mlCostResult.breakdown.diagnostics_inr)}</strong></td></tr>
                    <tr><td>Medicines</td><td className="nowrap"><strong>{formatInr(mlCostResult.breakdown.medicines_inr)}</strong></td></tr>
                    <tr><td>Follow-up</td><td className="nowrap"><strong>{formatInr(mlCostResult.breakdown.followup_inr)}</strong></td></tr>
                  </tbody>
                </table>
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const matchedHosp = hospitals.find((h) => h.hospital_id === hospitalId);
                  const ok = onAddCostPlan({
                    hospitalId: hospitalId || null,
                    hospitalName: matchedHosp?.name || `${humanizeLabel(hospitalCategory)} benchmark`,
                    treatmentName: treatmentName.trim(),
                    specialty: specialty.trim() || "General Medicine",
                    roomCategory,
                    baseCostInr: mlCostResult.breakdown?.base_treatment_inr || mlCostResult.expected_inr || 0,
                    diagnosticsCostInr: mlCostResult.breakdown?.diagnostics_inr || 0,
                    medicinesCostInr: mlCostResult.breakdown?.medicines_inr || 0,
                    followupCostInr: mlCostResult.breakdown?.followup_inr || 0,
                    savingsInr: 0,
                  });
                  if (ok === false) {
                    return;
                  }
                  setSavedNotice(true);
                  setTimeout(() => setSavedNotice(false), 2500);
                }}
              >
                {savedNotice
                  ? "✓ Saved to Plan"
                  : selectedMember
                  ? `+ Save to ${selectedMember.name.split(" ")[0]}'s Plan`
                  : "+ Save to Expense Plan"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigateTab("plans")}
              >
                Open Family &amp; Plans →
              </button>
            </div>
            <p className="disclaimer">{mlCostResult.disclaimer}</p>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2>Insurance &amp; Scheme Coverage Check</h2>
            <p className="muted">
              Deterministic rule lookup for PM-JAY, CGHS, BHEL, LIC, and Private Floaters.
            </p>
          </div>
        </div>

        <form onSubmit={handleCoverageCheck}>
          <div className="form-grid-2">
            <label className="field span-all" htmlFor="cov-plan">
              Plan / Scheme
              <select
                id="cov-plan"
                name="plan_id"
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
              >
                {policyOptions.map((r) => (
                  <option key={r.plan_id} value={r.plan_id}>
                    {r.plan_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" htmlFor="cov-type">
              Treatment Type
              <select
                id="cov-type"
                name="cov_type"
                value={covType}
                onChange={(e) => setCovType(e.target.value)}
              >
                <option value="ipd">IPD (Inpatient)</option>
                <option value="surgery">Surgery</option>
                <option value="opd">OPD (Outpatient)</option>
                <option value="day_care">Day Care</option>
                <option value="diagnostic">Diagnostic</option>
              </select>
            </label>
            <label className="field" htmlFor="cov-category">
              Specialty / Category
              <input
                id="cov-category"
                name="treatment_category"
                type="text"
                value={covCategory}
                onChange={(e) => setCovCategory(e.target.value)}
                placeholder="e.g. cardiology, dermatology"
              />
            </label>
            <label className="field span-all" htmlFor="cov-treatment">
              Treatment Name
              <input
                id="cov-treatment"
                name="cov_treatment"
                type="text"
                value={covTreatment}
                onChange={(e) => setCovTreatment(e.target.value)}
              />
            </label>
            <label className="field span-all" htmlFor="cov-hospital">
              Hospital
              <select
                id="cov-hospital"
                name="cov_hospital_id"
                value={covHospitalId}
                onChange={(e) => setCovHospitalId(e.target.value)}
              >
                <option value="">Not specified</option>
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id}>
                    {h.hospital_id} — {h.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" htmlFor="cov-room">
              Requested Room
              <select
                id="cov-room"
                name="requested_room_category"
                value={covRoom}
                onChange={(e) => setCovRoom(e.target.value)}
              >
                <option value="">Not specified</option>
                <option value="general_ward">General Ward</option>
                <option value="semi_private">Semi-Private</option>
                <option value="private">Private</option>
                <option value="deluxe">Deluxe</option>
                <option value="suite">Suite</option>
              </select>
            </label>
            <div className="actions actions-end">
              <button type="submit" className="btn btn-primary" disabled={covLoading} style={{ width: "100%" }}>
                {covLoading ? "Checking..." : "Check Coverage"}
              </button>
            </div>
          </div>
        </form>

        {covError && <div className="alert alert-err" style={{ marginTop: 14 }}>{covError}</div>}

        {covResult && (
          <div style={{ marginTop: 16 }}>
            <div
              className={`alert ${
                covResult.coverage_status === "likely_covered"
                  ? "alert-ok"
                  : covResult.coverage_status === "likely_not_covered"
                  ? "alert-err"
                  : "alert-warn"
              }`}
            >
              <strong>
                {covResult.coverage_status === "likely_covered"
                  ? "Eligible according to available rules"
                  : covResult.coverage_status === "likely_not_covered"
                  ? "Not eligible according to available rules"
                  : covResult.coverage_status === "conditional" || covResult.coverage_status === "requires_verification"
                  ? "Conditional — additional verification required"
                  : "Unknown / insufficient information"}
                {" "}({humanizeLabel(covResult.coverage_status)})
              </strong>
              <div style={{ marginTop: 4 }}>{humanizeReasonText(covResult.reason)}</div>
            </div>

            <div className="stat-row-3" style={{ marginBottom: 12 }}>
                <div className="stat-box">
                <div className="label">Family Member</div>
                <div className="value" style={{ fontSize: "0.95rem" }}>
                  {selectedMember?.name || "Sign in to link"}
                </div>
              </div>
              <div className="stat-box">
                <div className="label">Linked Policy</div>
                <div className="value" style={{ fontSize: "0.9rem" }}>
                  {(() => {
                    const linked = (selectedMember?.policies || []).find((p) => p.planId === planId);
                    return linked ? (linked.policyNumber || "Linked (Masked)") : "Not linked";
                  })()}
                </div>
              </div>
              <div className="stat-box">
                <div className="label">Evaluation Source</div>
                <div className="value" style={{ fontSize: "0.9rem" }}>
                  Rule-based (Synthetic Demo)
                </div>
              </div>
            </div>

            <div style={{ fontSize: "0.84rem", color: "var(--muted)", marginBottom: 8 }}>
              Evaluated <strong>{covResult.matched_rule?.plan_name || covResult.plan_name || planId}</strong> for{" "}
              <strong>{covTreatment || covType}</strong>
              {covHospitalId ? ` at ${covHospitalId}` : ""}.
            </div>

            {Array.isArray(covResult.exclusions_or_conditions) &&
              covResult.exclusions_or_conditions.length > 0 && (
                <div>
                  <h3 style={{ fontSize: "0.9rem", marginBottom: 6 }}>
                    Conditions, Missing Info &amp; Exclusions
                  </h3>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.86rem" }}>
                    {covResult.exclusions_or_conditions.map((item, i) => (
                      <li key={i}>{humanizeReasonText(item)}</li>
                    ))}
                  </ul>
                </div>
              )}

            <p className="disclaimer">
              {covResult.disclaimer} Final eligibility and claim approval depend on the applicable scheme/insurer and authorized provider.
            </p>
          </div>
        )}
      </section>
    </div>
    </div>
  );
}
