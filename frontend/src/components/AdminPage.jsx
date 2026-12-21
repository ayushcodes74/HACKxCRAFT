import React, { useEffect, useState } from "react";
import { apiFetch, formatInr } from "../api/client";

export default function AdminPage({ onBack }) {
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem("arogya_admin_token") || "");
  const [analytics, setAnalytics] = useState(null);
  const [hospitals, setHospitals] = useState([]);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(false);

  // Create/Edit Hospital form
  const [editId, setEditId] = useState("");
  const [hospId, setHospId] = useState("HOSP_011");
  const [hospName, setHospName] = useState("");
  const [hospCategory, setHospCategory] = useState("private");
  const [hospAddress, setHospAddress] = useState("");
  const [hospLat, setHospLat] = useState("23.2338");
  const [hospLng, setHospLng] = useState("77.4195");
  const [hospPhone, setHospPhone] = useState("");
  const [hospSpecs, setHospSpecs] = useState("General, Orthopedics");
  const [hospFacilities, setHospFacilities] = useState("ICU, X-Ray, Pharmacy");
  const [hospRooms, setHospRooms] = useState("General, Semi-Private, Private");
  const [hospSchemes, setHospSchemes] = useState("PM-JAY, Private Insurance");
  const [hospEmergency, setHospEmergency] = useState(true);
  const [hospAbdm, setHospAbdm] = useState(false);

  // Edit Cost Record form
  const [costId, setCostId] = useState("COST_001");
  const [costHospitalId, setCostHospitalId] = useState("");
  const [costCityTier, setCostCityTier] = useState("tier_2");
  const [costTreatment, setCostTreatment] = useState("Total Knee Replacement (Unilateral)");
  const [costType, setCostType] = useState("surgery");
  const [costSpecialty, setCostSpecialty] = useState("Orthopedics");
  const [costCategory, setCostCategory] = useState("private");
  const [costRoom, setCostRoom] = useState("semi_private");
  const [costMin, setCostMin] = useState("145000");
  const [costExpected, setCostExpected] = useState("175000");
  const [costMax, setCostMax] = useState("215000");
  const [costDiag, setCostDiag] = useState("");
  const [costMeds, setCostMeds] = useState("");
  const [costFollowup, setCostFollowup] = useState("");
  const [costConfidence, setCostConfidence] = useState("medium");
  const [costDataSource, setCostDataSource] = useState("admin_portal_update");

  const authHeaders = () => {
    const headers = { "Content-Type": "application/json" };
    if (adminToken.trim()) {
      headers.Authorization = `Bearer ${adminToken.trim()}`;
    }
    return headers;
  };

  const loadCatalogAndAnalytics = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const hospRes = await apiFetch("/api/hospitals?limit=100");
      setHospitals(hospRes.data || []);
    } catch (err) {
      setErrorMsg(err.message);
    }
    try {
      const anRes = await apiFetch("/api/admin/analytics", { headers: authHeaders() });
      setAnalytics(anRes.data);
    } catch (err) {
      setErrorMsg(`Admin Analytics: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalogAndAnalytics();
  }, []);

  const handleSaveToken = (e) => {
    e.preventDefault();
    sessionStorage.setItem("arogya_admin_token", adminToken.trim());
    loadCatalogAndAnalytics();
  };

  const selectHospitalForEdit = (h) => {
    setEditId(h.hospital_id);
    setHospId(h.hospital_id);
    setHospName(h.name || "");
    setHospCategory(h.category || "private");
    setHospAddress(h.address || "");
    setHospLat(h.latitude != null ? String(h.latitude) : "23.2338");
    setHospLng(h.longitude != null ? String(h.longitude) : "77.4195");
    setHospPhone(h.phone || "");
    setHospSpecs((h.specialties || []).join(", "));
    setHospFacilities((h.facilities || []).join(", "));
    setHospRooms((h.room_tiers || []).join(", "));
    setHospSchemes((h.cashless_schemes || []).join(", "));
    setHospEmergency(Boolean(h.emergency_available));
    setHospAbdm(Boolean(h.abdm_enabled));
    setStatusMsg("");
    setErrorMsg("");
  };

  const handleHospitalSubmit = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    setErrorMsg("");
    if (!hospName.trim() || !hospAddress.trim()) {
      setErrorMsg("Hospital name and address are required.");
      return;
    }
    const splitCsv = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
    const payload = {
      name: hospName.trim(),
      category: hospCategory,
      address: hospAddress.trim(),
      latitude: hospLat ? Number(hospLat) : null,
      longitude: hospLng ? Number(hospLng) : null,
      phone: hospPhone.trim() || null,
      specialties: splitCsv(hospSpecs),
      facilities: splitCsv(hospFacilities),
      room_tiers: splitCsv(hospRooms),
      emergency_available: hospEmergency,
      cashless_schemes: splitCsv(hospSchemes),
      abdm_enabled: hospAbdm,
    };

    try {
      if (editId) {
        await apiFetch(`/api/admin/hospitals/${encodeURIComponent(editId)}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify(payload),
        });
        setStatusMsg(`Updated hospital ${editId}. Changes are live in user discovery.`);
      } else {
        await apiFetch("/api/admin/hospitals", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ hospital_id: hospId.trim(), ...payload }),
        });
        setStatusMsg(`Created hospital ${hospId.trim()}.`);
      }
      await loadCatalogAndAnalytics();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleCostSubmit = async (e) => {
    e.preventDefault();
    setStatusMsg("");
    setErrorMsg("");
    if (!costId.trim() || !costTreatment.trim()) {
      setErrorMsg("Cost ID and treatment name are required.");
      return;
    }
    const minV = Number(costMin);
    const expV = Number(costExpected);
    const maxV = Number(costMax);
    if (minV < 0 || expV < minV || maxV < expV) {
      setErrorMsg("Cost range must satisfy 0 <= Min <= Expected <= Max.");
      return;
    }
    try {
      await apiFetch(`/api/admin/costs/${encodeURIComponent(costId.trim())}`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          hospital_id: costHospitalId.trim() || null,
          city_tier: costCityTier.trim() || null,
          treatment_name: costTreatment.trim(),
          treatment_type: costType,
          specialty: costSpecialty.trim(),
          hospital_category: costCategory,
          room_category: costRoom,
          cost_min_inr: minV,
          cost_expected_inr: expV,
          cost_max_inr: maxV,
          est_diagnostics_inr: costDiag !== "" ? Number(costDiag) : null,
          est_medicines_inr: costMeds !== "" ? Number(costMeds) : null,
          est_followup_inr: costFollowup !== "" ? Number(costFollowup) : null,
          confidence_level: costConfidence,
          data_source: costDataSource.trim() || "admin_portal_update",
        }),
      });
      setStatusMsg(`Updated indicative cost record ${costId.trim()} (${formatInr(expV)} expected).`);
      await loadCatalogAndAnalytics();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  return (
    <div className="app-shell" style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 16px" }}>
      <header className="topbar" style={{ marginBottom: 16 }}>
        <div className="brand">
          <div className="brand-mark">AN</div>
          <div>
            <h1>Arogya Admin Portal</h1>
            <p>Server-side Firebase/Google ID Token &amp; Allowlist Protected Catalog Management</p>
          </div>
        </div>
        <div className="topbar-right">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            ← Back to Workspace
          </button>
        </div>
      </header>

      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div>
            <h2>Administrator Authorization</h2>
            <p className="muted">
              Every write and analytics request is verified server-side via <code>Authorization: Bearer &lt;Firebase or Google ID Token&gt;</code>.
              If signed in via the main app, your active session JWT is attached automatically; or paste one below.
              Unauthorized requests are rejected by FastAPI (401/403/503).
            </p>
          </div>
        </div>
        <form onSubmit={handleSaveToken} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="field" htmlFor="adm-bearer-token" style={{ flex: "1 1 320px" }}>
            Bearer Token Override (Optional if already signed in)
            <input
              id="adm-bearer-token"
              type="password"
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              placeholder="Paste Firebase or Google ID Token"
            />
          </label>
          <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
            {loading ? "Verifying..." : "Authenticate & Refresh"}
          </button>
          {adminToken && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                sessionStorage.removeItem("arogya_admin_token");
                setAdminToken("");
              }}
            >
              Clear Token
            </button>
          )}
        </form>
        {statusMsg && <div className="alert alert-ok" style={{ marginTop: 10 }}>{statusMsg}</div>}
        {errorMsg && <div className="alert alert-err" style={{ marginTop: 10 }}>{errorMsg}</div>}
      </section>

      {analytics && (
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-header">
            <h2>Anonymized Catalog Analytics</h2>
          </div>
          <div className="stat-row-3">
            <div className="stat-box">
              <div className="label">Hospitals</div>
              <div className="value">{analytics.catalog_counts?.total_hospitals ?? hospitals.length}</div>
            </div>
            <div className="stat-box">
              <div className="label">Diagnostic Labs</div>
              <div className="value">{analytics.catalog_counts?.total_labs ?? "—"}</div>
            </div>
            <div className="stat-box">
              <div className="label">Cost Benchmarks</div>
              <div className="value">{analytics.catalog_counts?.total_cost_records ?? "—"}</div>
            </div>
          </div>
        </section>
      )}

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2>{editId ? `Edit Hospital (${editId})` : "Add Hospital"}</h2>
              <p className="muted">Updates reflect immediately in user-facing Hospital Discovery.</p>
            </div>
            {editId && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setEditId("");
                  setHospName("");
                  setHospAddress("");
                }}
              >
                New Hospital
              </button>
            )}
          </div>
          <form onSubmit={handleHospitalSubmit}>
            <div className="form-grid-2">
              {!editId && (
                <label className="field" htmlFor="adm-hosp-id">
                  Hospital ID
                  <input id="adm-hosp-id" value={hospId} onChange={(e) => setHospId(e.target.value)} required />
                </label>
              )}
              <label className="field" htmlFor="adm-hosp-cat">
                Category
                <select id="adm-hosp-cat" value={hospCategory} onChange={(e) => setHospCategory(e.target.value)}>
                  <option value="govt">Govt</option>
                  <option value="trust">Trust</option>
                  <option value="private">Private</option>
                  <option value="corporate">Corporate</option>
                </select>
              </label>
              <label className="field span-all" htmlFor="adm-hosp-name">
                Hospital Name
                <input id="adm-hosp-name" value={hospName} onChange={(e) => setHospName(e.target.value)} required />
              </label>
              <label className="field span-all" htmlFor="adm-hosp-addr">
                Address
                <input id="adm-hosp-addr" value={hospAddress} onChange={(e) => setHospAddress(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-hosp-lat">
                Latitude
                <input id="adm-hosp-lat" value={hospLat} onChange={(e) => setHospLat(e.target.value)} />
              </label>
              <label className="field" htmlFor="adm-hosp-lng">
                Longitude
                <input id="adm-hosp-lng" value={hospLng} onChange={(e) => setHospLng(e.target.value)} />
              </label>
              <label className="field span-all" htmlFor="adm-hosp-phone">
                Phone (optional)
                <input id="adm-hosp-phone" value={hospPhone} onChange={(e) => setHospPhone(e.target.value)} placeholder="+91-755-..." />
              </label>
              <label className="field span-all" htmlFor="adm-hosp-specs">
                Specialties (comma-separated)
                <input id="adm-hosp-specs" value={hospSpecs} onChange={(e) => setHospSpecs(e.target.value)} />
              </label>
              <label className="field span-all" htmlFor="adm-hosp-fac">
                Facilities (comma-separated)
                <input id="adm-hosp-fac" value={hospFacilities} onChange={(e) => setHospFacilities(e.target.value)} />
              </label>
              <label className="field span-all" htmlFor="adm-hosp-rooms">
                Room Tiers (comma-separated)
                <input id="adm-hosp-rooms" value={hospRooms} onChange={(e) => setHospRooms(e.target.value)} />
              </label>
              <label className="field span-all" htmlFor="adm-hosp-schemes">
                Cashless Schemes (comma-separated)
                <input id="adm-hosp-schemes" value={hospSchemes} onChange={(e) => setHospSchemes(e.target.value)} />
              </label>
              <label className="check-row" htmlFor="adm-hosp-emerg">
                <input id="adm-hosp-emerg" type="checkbox" checked={hospEmergency} onChange={(e) => setHospEmergency(e.target.checked)} />
                <span>24×7 Emergency</span>
              </label>
              <label className="check-row" htmlFor="adm-hosp-abdm">
                <input id="adm-hosp-abdm" type="checkbox" checked={hospAbdm} onChange={(e) => setHospAbdm(e.target.checked)} />
                <span>ABDM Enabled (Stored)</span>
              </label>
            </div>
            <div className="actions">
              <button type="submit" className="btn btn-primary btn-sm">
                {editId ? "Save Hospital Changes" : "Create Hospital"}
              </button>
            </div>
          </form>

          <h3 style={{ fontSize: "0.9rem", marginTop: 18, marginBottom: 6 }}>
            Existing Hospitals ({hospitals.length})
          </h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {hospitals.map((h) => (
                  <tr key={h.hospital_id}>
                    <td><code>{h.hospital_id}</code></td>
                    <td>{h.name}</td>
                    <td>{h.category}</td>
                    <td>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => selectHospitalForEdit(h)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2>Update Indicative Treatment Cost</h2>
              <p className="muted">Updates are reflected immediately in the Cost Estimator.</p>
            </div>
          </div>
          <form onSubmit={handleCostSubmit}>
            <div className="form-grid-2">
              <label className="field" htmlFor="adm-cost-id">
                Cost Record ID
                <input id="adm-cost-id" value={costId} onChange={(e) => setCostId(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-cost-hosp">
                Hospital ID (Optional)
                <input id="adm-cost-hosp" value={costHospitalId} onChange={(e) => setCostHospitalId(e.target.value)} placeholder="e.g. HOSP_008" />
              </label>
              <label className="field" htmlFor="adm-cost-tier">
                City Tier
                <select id="adm-cost-tier" value={costCityTier} onChange={(e) => setCostCityTier(e.target.value)}>
                  <option value="tier_1">Tier 1</option>
                  <option value="tier_2">Tier 2</option>
                  <option value="tier_3">Tier 3</option>
                </select>
              </label>
              <label className="field" htmlFor="adm-cost-type">
                Treatment Type
                <select id="adm-cost-type" value={costType} onChange={(e) => setCostType(e.target.value)}>
                  <option value="surgery">Surgery</option>
                  <option value="consultation">Consultation</option>
                  <option value="ipd">IPD</option>
                  <option value="day_care">Day Care</option>
                  <option value="diagnostic">Diagnostic</option>
                </select>
              </label>
              <label className="field span-all" htmlFor="adm-cost-name">
                Treatment Name
                <input id="adm-cost-name" value={costTreatment} onChange={(e) => setCostTreatment(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-cost-spec">
                Specialty
                <input id="adm-cost-spec" value={costSpecialty} onChange={(e) => setCostSpecialty(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-cost-cat">
                Hospital Category
                <select id="adm-cost-cat" value={costCategory} onChange={(e) => setCostCategory(e.target.value)}>
                  <option value="govt">Govt</option>
                  <option value="trust">Trust</option>
                  <option value="private">Private</option>
                  <option value="corporate">Corporate</option>
                </select>
              </label>
              <label className="field" htmlFor="adm-cost-room">
                Room Category
                <select id="adm-cost-room" value={costRoom} onChange={(e) => setCostRoom(e.target.value)}>
                  <option value="opd">OPD</option>
                  <option value="general_ward">General Ward</option>
                  <option value="semi_private">Semi-Private</option>
                  <option value="private">Private</option>
                </select>
              </label>
              <label className="field" htmlFor="adm-cost-min">
                Min Cost (INR)
                <input id="adm-cost-min" type="number" min="0" value={costMin} onChange={(e) => setCostMin(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-cost-exp">
                Expected Cost (INR)
                <input id="adm-cost-exp" type="number" min="0" value={costExpected} onChange={(e) => setCostExpected(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-cost-max">
                Max Cost (INR)
                <input id="adm-cost-max" type="number" min="0" value={costMax} onChange={(e) => setCostMax(e.target.value)} required />
              </label>
              <label className="field" htmlFor="adm-cost-diag">
                Est. Diagnostics (INR)
                <input id="adm-cost-diag" type="number" min="0" value={costDiag} onChange={(e) => setCostDiag(e.target.value)} placeholder="Optional" />
              </label>
              <label className="field" htmlFor="adm-cost-meds">
                Est. Medicines (INR)
                <input id="adm-cost-meds" type="number" min="0" value={costMeds} onChange={(e) => setCostMeds(e.target.value)} placeholder="Optional" />
              </label>
              <label className="field" htmlFor="adm-cost-fup">
                Est. Follow-up (INR)
                <input id="adm-cost-fup" type="number" min="0" value={costFollowup} onChange={(e) => setCostFollowup(e.target.value)} placeholder="Optional" />
              </label>
              <label className="field" htmlFor="adm-cost-conf">
                Confidence Level
                <select id="adm-cost-conf" value={costConfidence} onChange={(e) => setCostConfidence(e.target.value)}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>
              <label className="field" htmlFor="adm-cost-src">
                Data Source Label
                <input id="adm-cost-src" value={costDataSource} onChange={(e) => setCostDataSource(e.target.value)} required />
              </label>
            </div>
            <div className="actions">
              <button type="submit" className="btn btn-primary btn-sm">
                Update Indicative Cost
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
