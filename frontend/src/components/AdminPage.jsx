import React, { useEffect, useMemo, useState } from "react";
import { apiFetch, formatInr, humanizeLabel } from "../api/client";
import "./AdminPortal.css";

const NAV_ITEMS = [
  ["overview", "Overview"],
  ["providers", "Healthcare Providers"],
  ["pricing", "Pricing Management"],
  ["enquiries", "Patient Enquiries"],
  ["accounts", "Provider Accounts"],
  ["partnerships", "Organisation Partnerships"],
  ["pharmacy", "Pharmacy Partners"],
  ["analytics", "Analytics"],
  ["settings", "Settings"],
];

const EMPTY_PROVIDER = {
  hospital_id: "",
  name: "",
  category: "private",
  address: "",
  latitude: "",
  longitude: "",
  phone: "",
  specialties: "",
  facilities: "",
  room_tiers: "",
  emergency_available: false,
  cashless_schemes: "",
  abdm_enabled: false,
  rating: "",
  operating_hours: "",
  source: "synthetic_demo",
  data_status: "synthetic",
  last_verified: "",
};

const EMPTY_COST = {
  cost_id: "",
  hospital_id: "",
  hospital_category: "private",
  city_tier: "tier_2",
  specialty: "",
  treatment_name: "",
  treatment_type: "surgery",
  room_category: "semi_private",
  cost_min_inr: "",
  cost_expected_inr: "",
  cost_max_inr: "",
  est_diagnostics_inr: "",
  est_medicines_inr: "",
  est_followup_inr: "",
  confidence_level: "medium",
  data_source: "admin_portal_update",
};

function splitCsv(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function MetricCard({ label, value, detail, tone = "green" }) {
  return (
    <article className={`ap-metric ap-metric-${tone}`}>
      <span className="ap-metric-label">{label}</span>
      <strong>{value ?? "—"}</strong>
      {detail ? <small>{detail}</small> : null}
    </article>
  );
}

function EmptyState({ title, description, endpoint }) {
  return (
    <div className="ap-empty">
      <span className="ap-empty-mark">i</span>
      <div>
        <h3>{title}</h3>
        <p>{description}</p>
        {endpoint ? <code>{endpoint}</code> : null}
      </div>
    </div>
  );
}

export default function AdminPage({ onBack }) {
  const [activeSection, setActiveSection] = useState("overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem("arogya_admin_token") || "");
  const [analytics, setAnalytics] = useState(null);
  const [hospitals, setHospitals] = useState([]);
  const [labs, setLabs] = useState([]);
  const [costs, setCosts] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [providerSearch, setProviderSearch] = useState("");
  const [providerCategory, setProviderCategory] = useState("");
  const [providerCity, setProviderCity] = useState("");
  const [providerType, setProviderType] = useState("all");
  const [providerModal, setProviderModal] = useState(false);
  const [providerForm, setProviderForm] = useState(EMPTY_PROVIDER);
  const [editingProviderId, setEditingProviderId] = useState("");
  const [costSearch, setCostSearch] = useState("");
  const [costModal, setCostModal] = useState(false);
  const [costForm, setCostForm] = useState(EMPTY_COST);

  const authHeaders = () => {
    const headers = { "Content-Type": "application/json" };
    if (adminToken.trim()) headers.Authorization = `Bearer ${adminToken.trim()}`;
    return headers;
  };

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const [analyticsRes, hospitalsRes, labsRes, costsRes, storesRes] =
        await Promise.all([
          apiFetch("/api/admin/analytics", { headers: authHeaders() }),
          apiFetch("/api/admin/hospitals", { headers: authHeaders() }),
          apiFetch("/api/admin/labs", { headers: authHeaders() }),
          apiFetch("/api/admin/costs", { headers: authHeaders() }),
          apiFetch("/api/medicines/jan-aushadhi/stores?limit=100"),
        ]);
      setAnalytics(analyticsRes.data);
      setHospitals(hospitalsRes.data || []);
      setLabs(labsRes.data || []);
      setCosts(costsRes.data || []);
      setStores(storesRes.data || []);
    } catch (err) {
      setError(err.message || "Unable to load portal data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const saveToken = (event) => {
    event.preventDefault();
    if (adminToken.trim()) {
      sessionStorage.setItem("arogya_admin_token", adminToken.trim());
    } else {
      sessionStorage.removeItem("arogya_admin_token");
    }
    loadData();
  };

  const providerRows = useMemo(() => {
    const hospitalsRows = hospitals.map((item) => ({
      ...item,
      provider_type: "Hospital",
      city: item.address || "City unavailable",
      verification: item.data_status === "verified" ? "Verified" : item.data_status === "unverified" ? "Unverified" : "Synthetic",
      active: "Data unavailable",
    }));
    const labRows = labs.map((item) => ({
      ...item,
      provider_type: "Diagnostic Laboratory",
      city: item.address || "City unavailable",
      verification: item.data_status === "verified" ? "Verified" : item.data_status === "unverified" ? "Unverified" : "Synthetic",
      active: "Data unavailable",
    }));
    return [...hospitalsRows, ...labRows].filter((item) => {
      const matchesSearch =
        `${item.name || ""} ${item.address || ""}`.toLowerCase().includes(providerSearch.toLowerCase());
      const matchesType =
        providerType === "all" ||
        (providerType === "hospitals" && item.provider_type === "Hospital") ||
        (providerType === "labs" && item.provider_type === "Diagnostic Laboratory");
      const matchesCategory =
        !providerCategory ||
        (item.category || "").toLowerCase() === providerCategory.toLowerCase();
      const matchesCity =
        !providerCity ||
        (item.address || "").toLowerCase().includes(providerCity.toLowerCase());
      return matchesSearch && matchesType && matchesCategory && matchesCity;
    });
  }, [hospitals, labs, providerSearch, providerType, providerCategory, providerCity]);

  const filteredCosts = useMemo(() => {
    const query = costSearch.toLowerCase();
    return costs.filter((item) =>
      `${item.treatment_name || ""} ${item.hospital_id || ""} ${item.specialty || ""}`
        .toLowerCase()
        .includes(query)
    );
  }, [costs, costSearch]);

  const openNewProvider = () => {
    setEditingProviderId("");
    setProviderForm({ ...EMPTY_PROVIDER, hospital_id: `HOSP_${Date.now().toString().slice(-6)}` });
    setProviderModal(true);
  };

  const openEditProvider = (provider) => {
    if (provider.provider_type !== "Hospital") return;
    setEditingProviderId(provider.hospital_id);
    setProviderForm({
      ...EMPTY_PROVIDER,
      hospital_id: provider.hospital_id,
      name: provider.name || "",
      category: provider.category || "private",
      address: provider.address || "",
      latitude: provider.latitude ?? "",
      longitude: provider.longitude ?? "",
      phone: provider.phone || "",
      specialties: (provider.specialties || []).join(", "),
      facilities: (provider.facilities || []).join(", "),
      room_tiers: (provider.room_tiers || []).join(", "),
      emergency_available: Boolean(provider.emergency_available),
      cashless_schemes: (provider.cashless_schemes || []).join(", "),
      abdm_enabled: Boolean(provider.abdm_enabled),
      rating: provider.rating ?? "",
      operating_hours: provider.operating_hours || "",
      source: provider.source || "synthetic_demo",
      data_status: provider.data_status || "synthetic",
      last_verified: provider.last_verified || "",
    });
    setProviderModal(true);
  };

  const saveProvider = async (event) => {
    event.preventDefault();
    setError("");
    setToast("");
    if (!providerForm.name.trim() || !providerForm.address.trim()) {
      setError("Provider name and address are required.");
      return;
    }
    if (!providerForm.hospital_id.trim()) {
      setError("Hospital ID is required.");
      return;
    }
    const latitude = providerForm.latitude === "" ? null : Number(providerForm.latitude);
    const longitude = providerForm.longitude === "" ? null : Number(providerForm.longitude);
    if ((latitude === null) !== (longitude === null)) {
      setError("Latitude and longitude must be supplied together.");
      return;
    }
    if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
      setError("Latitude must be between -90 and 90.");
      return;
    }
    if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
      setError("Longitude must be between -180 and 180.");
      return;
    }
    if (!window.confirm(editingProviderId ? "Save this hospital listing change?" : "Create this hospital listing?")) {
      return;
    }
    const payload = {
      name: providerForm.name.trim(),
      category: providerForm.category,
      address: providerForm.address.trim(),
      latitude,
      longitude,
      phone: providerForm.phone.trim() || null,
      specialties: splitCsv(providerForm.specialties),
      facilities: splitCsv(providerForm.facilities),
      room_tiers: splitCsv(providerForm.room_tiers),
      emergency_available: providerForm.emergency_available,
      cashless_schemes: splitCsv(providerForm.cashless_schemes),
      abdm_enabled: providerForm.abdm_enabled,
      source: providerForm.source,
      data_status: providerForm.data_status,
      last_verified: providerForm.last_verified || null,
    };
    try {
      if (editingProviderId) {
        await apiFetch(`/api/admin/hospitals/${encodeURIComponent(editingProviderId)}`, {
          method: "PUT",
          headers: authHeaders(),
          body: JSON.stringify(payload),
        });
        setToast("Hospital listing updated.");
      } else {
        await apiFetch("/api/admin/hospitals", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ hospital_id: providerForm.hospital_id.trim(), ...payload }),
        });
        setToast("Hospital listing created.");
      }
      setProviderModal(false);
      await loadData();
    } catch (err) {
      setError(err.message || "Unable to save provider.");
    }
  };

  const openCostEditor = (cost) => {
    setCostForm({
      ...EMPTY_COST,
      cost_id: cost.cost_id,
      hospital_id: cost.hospital_id || "",
      hospital_category: cost.hospital_category || "private",
      city_tier: cost.city_tier || "tier_2",
      specialty: cost.specialty || "",
      treatment_name: cost.treatment_name || "",
      treatment_type: cost.treatment_type || "surgery",
      room_category: cost.room_category || "semi_private",
      cost_min_inr: cost.cost_min_inr ?? "",
      cost_expected_inr: cost.cost_expected_inr ?? "",
      cost_max_inr: cost.cost_max_inr ?? "",
      est_diagnostics_inr: cost.est_diagnostics_inr ?? "",
      est_medicines_inr: cost.est_medicines_inr ?? "",
      est_followup_inr: cost.est_followup_inr ?? "",
      confidence_level: cost.confidence_level || "medium",
      data_source: cost.data_source || "admin_portal_update",
    });
    setCostModal(true);
  };

  const saveCost = async (event) => {
    event.preventDefault();
    setError("");
    setToast("");
    const min = Number(costForm.cost_min_inr);
    const expected = Number(costForm.cost_expected_inr);
    const max = Number(costForm.cost_max_inr);
    if (![min, expected, max].every((value) => Number.isFinite(value) && value >= 0)) {
      setError("Cost values must be non-negative numbers.");
      return;
    }
    if (!(min <= expected && expected <= max)) {
      setError("Cost range must satisfy minimum <= expected <= maximum.");
      return;
    }
    if (!window.confirm("Save this change to the indicative treatment-cost record?")) return;
    const optionalNumber = (value) => (value === "" ? null : Number(value));
    try {
      await apiFetch(`/api/admin/costs/${encodeURIComponent(costForm.cost_id)}`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          hospital_id: costForm.hospital_id.trim() || null,
          hospital_category: costForm.hospital_category,
          city_tier: costForm.city_tier.trim() || null,
          specialty: costForm.specialty.trim() || null,
          treatment_name: costForm.treatment_name.trim(),
          treatment_type: costForm.treatment_type,
          room_category: costForm.room_category,
          cost_min_inr: min,
          cost_expected_inr: expected,
          cost_max_inr: max,
          est_diagnostics_inr: optionalNumber(costForm.est_diagnostics_inr),
          est_medicines_inr: optionalNumber(costForm.est_medicines_inr),
          est_followup_inr: optionalNumber(costForm.est_followup_inr),
          confidence_level: costForm.confidence_level,
          data_source: costForm.data_source.trim(),
        }),
      });
      setToast("Indicative treatment cost updated.");
      setCostModal(false);
      await loadData();
    } catch (err) {
      setError(err.message || "Unable to update treatment cost.");
    }
  };

  const counts = analytics?.catalog_counts || {};
  const distributions = analytics?.distributions || {};
  const categoryDistribution = distributions.hospital_category || {};
  const labDistribution = distributions.lab_type || {};

  const selectSection = (section) => {
    setActiveSection(section);
    setMobileNavOpen(false);
  };

  return (
    <div className="ap-shell">
      <aside className={`ap-sidebar ${mobileNavOpen ? "open" : ""}`}>
        <div className="ap-brand">
          <div className="ap-brand-mark">AN</div>
          <div>
            <h1>Arogya Admin Portal</h1>
            <p>Server-side Firebase/Google ID Token &amp; Allowlist Protected Catalog Management</p>
          </div>
        </div>
        <nav className="ap-nav" aria-label="Admin portal navigation">
          {NAV_ITEMS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={activeSection === id ? "active" : ""}
              onClick={() => selectSection(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <button type="button" className="ap-back" onClick={onBack}>
          Back to patient workspace
        </button>
      </aside>

      <main className="ap-main">
        <header className="ap-header">
          <button
            type="button"
            className="ap-menu"
            onClick={() => setMobileNavOpen((open) => !open)}
            aria-label="Toggle navigation"
          >
            Menu
          </button>
          <div>
            <p>Administration</p>
            <h1>{NAV_ITEMS.find(([id]) => id === activeSection)?.[1]}</h1>
          </div>
          <button type="button" className="ap-refresh" onClick={loadData} disabled={loading}>
            {loading ? "Loading…" : "Refresh data"}
          </button>
        </header>

        {toast ? <div className="ap-alert ap-alert-success" role="status">{toast}</div> : null}
        {error ? <div className="ap-alert ap-alert-error" role="alert">{error}</div> : null}

        {activeSection === "overview" && (
          <div className="ap-content">
            <div className="ap-metrics">
              <MetricCard label="Hospitals" value={counts.total_hospitals} detail="Real catalog records" />
              <MetricCard label="Diagnostic labs" value={counts.total_labs} detail="Real catalog records" tone="blue" />
              <MetricCard label="Treatment cost records" value={counts.total_cost_records} detail="Indicative benchmark records" tone="gold" />
              <MetricCard label="Jan Aushadhi stores" value={counts.total_jan_aushadhi_stores} detail="Listed records" tone="violet" />
            </div>

            <div className="ap-grid ap-grid-2">
              <section className="ap-card">
                <div className="ap-card-heading">
                  <div>
                    <h2>Provider distribution</h2>
                    <p>Hospital ownership categories</p>
                  </div>
                </div>
                {Object.keys(categoryDistribution).length ? (
                  <div className="ap-bars">
                    {Object.entries(categoryDistribution).map(([label, value]) => (
                      <div className="ap-bar-row" key={label}>
                        <span>{humanizeLabel(label)}</span>
                        <div className="ap-bar-track"><div style={{ width: `${counts.total_hospitals ? (value / counts.total_hospitals) * 100 : 0}%` }} /></div>
                        <strong>{value}</strong>
                      </div>
                    ))}
                  </div>
                ) : <EmptyState title="No provider distribution" description="No hospital category data is available." />}
              </section>

              <section className="ap-card">
                <div className="ap-card-heading">
                  <div>
                    <h2>Data readiness</h2>
                    <p>Available catalog and analytics status</p>
                  </div>
                </div>
                <div className="ap-status-list">
                  <div><span>Provider catalog</span><b className="ap-status-ready">Available</b></div>
                  <div><span>Patient enquiries</span><b className="ap-status-unavailable">Backend unavailable</b></div>
                  <div><span>Usage and patient trends</span><b className="ap-status-unavailable">Data unavailable</b></div>
                  <div><span>Subscription revenue</span><b className="ap-status-unavailable">Not implemented</b></div>
                </div>
              </section>
            </div>

            {analytics?.notes?.length ? (
              <section className="ap-card ap-notes">
                <h2>Analytics notices</h2>
                <ul>{analytics.notes.map((note) => <li key={note}>{note}</li>)}</ul>
              </section>
            ) : null}
          </div>
        )}

        {activeSection === "providers" && (
          <div className="ap-content">
            <section className="ap-card">
              <div className="ap-toolbar">
                <div>
                  <h2>Healthcare provider management</h2>
                  <p>{providerRows.length} matching listings</p>
                </div>
                <button type="button" className="ap-button ap-button-primary" onClick={openNewProvider}>
                  Add hospital
                </button>
              </div>
              <div className="ap-filters">
                <input aria-label="Search providers" placeholder="Search name or address" value={providerSearch} onChange={(e) => setProviderSearch(e.target.value)} />
                <select aria-label="Provider type" value={providerType} onChange={(e) => setProviderType(e.target.value)}>
                  <option value="all">All provider types</option>
                  <option value="hospitals">Hospitals</option>
                  <option value="labs">Diagnostic laboratories</option>
                </select>
                <select aria-label="Provider category" value={providerCategory} onChange={(e) => setProviderCategory(e.target.value)}>
                  <option value="">All categories</option>
                  <option value="govt">Government</option>
                  <option value="trust">Trust</option>
                  <option value="private">Private</option>
                  <option value="corporate">Corporate</option>
                </select>
                <input aria-label="City" placeholder="Address/city filter" value={providerCity} onChange={(e) => setProviderCity(e.target.value)} />
              </div>
              <div className="ap-table-wrap">
                <table className="ap-table">
                  <thead><tr><th>Provider</th><th>Type</th><th>Address / city</th><th>Verification</th><th>Active status</th><th>Source</th><th>Action</th></tr></thead>
                  <tbody>
                    {providerRows.map((provider) => (
                      <tr key={`${provider.provider_type}-${provider.hospital_id || provider.lab_id}`}>
                        <td><strong>{provider.name}</strong><small>{provider.hospital_id || provider.lab_id}</small></td>
                        <td>{provider.provider_type}</td>
                        <td>{provider.address || "Data unavailable"}</td>
                        <td><span className={`ap-badge ${provider.data_status === "verified" ? "verified" : "neutral"}`}>{provider.verification}</span></td>
                        <td>{provider.active}</td>
                        <td><span>{provider.source || "Data unavailable"}</span><small>{provider.last_verified || "Last verified unavailable"}</small></td>
                        <td>
                          {provider.provider_type === "Hospital" ? (
                            <button type="button" className="ap-button ap-button-secondary" onClick={() => openEditProvider(provider)}>Edit</button>
                          ) : <span className="ap-muted">Read-only catalog</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!providerRows.length ? <EmptyState title="No matching providers" description="Try clearing one or more provider filters." /> : null}
              </div>
            </section>
          </div>
        )}

        {activeSection === "pricing" && (
          <div className="ap-content">
            <section className="ap-card">
              <div className="ap-toolbar">
                <div><h2>Indicative treatment pricing</h2><p>{filteredCosts.length} matching records</p></div>
                <input className="ap-search" aria-label="Search treatment costs" placeholder="Search treatment, specialty or hospital" value={costSearch} onChange={(e) => setCostSearch(e.target.value)} />
              </div>
              <div className="ap-table-wrap">
                <table className="ap-table">
                  <thead><tr><th>Treatment</th><th>Hospital / tier</th><th>Indicative range</th><th>Confidence</th><th>Source</th><th>Last verified</th><th>Action</th></tr></thead>
                  <tbody>
                    {filteredCosts.map((cost) => (
                      <tr key={cost.cost_id}>
                        <td><strong>{cost.treatment_name}</strong><small>{cost.specialty || "Specialty unavailable"} · {cost.treatment_type || "Type unavailable"}</small></td>
                        <td>{cost.hospital_id || "Benchmark"}<small>{cost.city_tier || "Tier unavailable"}</small></td>
                        <td><strong>{formatInr(cost.cost_min_inr)}–{formatInr(cost.cost_max_inr)}</strong><small>Expected {formatInr(cost.cost_expected_inr)}</small></td>
                        <td>{humanizeLabel(cost.confidence_level)}</td>
                        <td>{cost.data_source || "Data unavailable"}<small>{cost.source}</small></td>
                        <td>{cost.last_verified || "Data unavailable"}</td>
                        <td><button type="button" className="ap-button ap-button-secondary" onClick={() => openCostEditor(cost)}>Edit</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredCosts.length ? <EmptyState title="No treatment-cost records" description="No matching records are available in the configured repository." /> : null}
              </div>
            </section>
          </div>
        )}

        {activeSection === "enquiries" && (
          <div className="ap-content">
            <EmptyState
              title="Patient enquiry management is unavailable"
              description="The backend does not currently persist provider enquiries or expose a status workflow. Do not report enquiries as received or resolved until enquiry storage and authorised endpoints are implemented."
              endpoint="Required: POST /api/provider-enquiries and protected provider/admin GET/PATCH routes"
            />
          </div>
        )}

        {activeSection === "accounts" && (
          <div className="ap-content">
            <EmptyState
              title="Provider account onboarding is unavailable"
              description="The existing authentication system verifies Firebase/Google users, but there is no provider-role model or provider-ownership workflow. Administrator allowlisting is separate from provider accounts."
              endpoint="Required: provider role, organisation profile, listing ownership and provider JWT verification"
            />
          </div>
        )}

        {activeSection === "partnerships" && (
          <div className="ap-content">
            <EmptyState
              title="Organisation partnership management is not yet backed by data"
              description="This section is reserved for employer, college and NGO partnership records. No subscriptions, sponsors or paid ranking effects exist."
              endpoint="Required: organisation and partnership database models plus CRUD endpoints"
            />
          </div>
        )}

        {activeSection === "pharmacy" && (
          <div className="ap-content">
            <section className="ap-card">
              <div className="ap-toolbar">
                <div><h2>Pharmacy partners</h2><p>{stores.length} Jan Aushadhi listings</p></div>
              </div>
              <div className="ap-table-wrap">
                <table className="ap-table">
                  <thead><tr><th>Store</th><th>Address</th><th>Phone</th><th>Listing status</th><th>Partnership status</th><th>Source</th></tr></thead>
                  <tbody>
                    {stores.map((store) => (
                      <tr key={store.store_id}>
                        <td><strong>{store.name}</strong><small>{store.store_id}</small></td>
                        <td>{store.address || "Data unavailable"}</td>
                        <td>{store.phone || "Data unavailable"}</td>
                        <td><span className="ap-badge neutral">Listed</span></td>
                        <td>Not verified as partner</td>
                        <td>{store.source}<small>{store.last_verified || "Last verified unavailable"}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!stores.length ? <EmptyState title="No pharmacy listings" description="No Jan Aushadhi stores are available from the configured repository." /> : null}
              </div>
            </section>
          </div>
        )}

        {activeSection === "analytics" && (
          <div className="ap-content">
            <div className="ap-metrics">
              <MetricCard label="Active listings" value="Data unavailable" detail="No active/status field in the backend" />
              <MetricCard label="Enquiry volume" value="Data unavailable" detail="No enquiry event store" tone="blue" />
              <MetricCard label="Cost records" value={counts.total_cost_records} detail="Available catalog count" tone="gold" />
              <MetricCard label="Registration trends" value="Data unavailable" detail="No timestamp/provider registration dataset" tone="violet" />
            </div>
            <div className="ap-grid ap-grid-2">
              <section className="ap-card">
                <h2>Lab category distribution</h2>
                {Object.keys(labDistribution).length ? (
                  <div className="ap-status-list">
                    {Object.entries(labDistribution).map(([label, value]) => (
                      <div key={label}><span>{humanizeLabel(label)}</span><b>{value}</b></div>
                    ))}
                  </div>
                ) : <EmptyState title="No lab distribution" description="No laboratory category data is available." />}
              </section>
              <section className="ap-card">
                <h2>Cost city-tier distribution</h2>
                {distributions.cost_city_tier && Object.keys(distributions.cost_city_tier).length ? (
                  <div className="ap-status-list">
                    {Object.entries(distributions.cost_city_tier).map(([label, value]) => (
                      <div key={label}><span>{humanizeLabel(label)}</span><b>{value}</b></div>
                    ))}
                  </div>
                ) : <EmptyState title="No cost tier distribution" description="No city-tier data is available." />}
              </section>
            </div>
          </div>
        )}

        {activeSection === "settings" && (
          <div className="ap-content">
            <section className="ap-card ap-settings">
              <h2>Administrator authentication</h2>
              <p>Server-side access is enforced with Firebase or Google ID tokens and the configured allowlist.</p>
              <form onSubmit={saveToken}>
                <label>
                  Bearer token override
                  <input type="password" value={adminToken} onChange={(e) => setAdminToken(e.target.value)} placeholder="Paste Firebase or Google ID token" />
                </label>
                <div className="ap-actions">
                  <button type="submit" className="ap-button ap-button-primary">Authenticate and refresh</button>
                  {adminToken ? (
                    <button type="button" className="ap-button ap-button-secondary" onClick={() => { sessionStorage.removeItem("arogya_admin_token"); setAdminToken(""); }}>Clear override</button>
                  ) : null}
                </div>
              </form>
              <div className="ap-note">
                Configured server allowlist variables: <code>ADMIN_GOOGLE_SUBS</code>, <code>ADMIN_FIREBASE_UIDS</code>, <code>ADMIN_EMAILS</code>.
              </div>
            </section>
          </div>
        )}
      </main>

      {providerModal ? (
        <div className="ap-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProviderModal(false); }}>
          <section className="ap-modal" role="dialog" aria-modal="true" aria-label="Hospital provider form">
            <div className="ap-modal-heading"><div><h2>{editingProviderId ? "Edit hospital" : "Add hospital"}</h2><p>Supported by the existing hospital admin API.</p></div><button type="button" onClick={() => setProviderModal(false)}>Close</button></div>
            <form onSubmit={saveProvider} className="ap-form">
              <label>Hospital ID<input value={providerForm.hospital_id} disabled={Boolean(editingProviderId)} onChange={(e) => setProviderForm({ ...providerForm, hospital_id: e.target.value })} required /></label>
              <label>Hospital name<input value={providerForm.name} onChange={(e) => setProviderForm({ ...providerForm, name: e.target.value })} required /></label>
              <label>Category<select value={providerForm.category} onChange={(e) => setProviderForm({ ...providerForm, category: e.target.value })}><option value="govt">Government</option><option value="trust">Trust</option><option value="private">Private</option><option value="corporate">Corporate</option></select></label>
              <label>Address<input value={providerForm.address} onChange={(e) => setProviderForm({ ...providerForm, address: e.target.value })} required /></label>
              <label>Latitude<input type="number" step="any" value={providerForm.latitude} onChange={(e) => setProviderForm({ ...providerForm, latitude: e.target.value })} /></label>
              <label>Longitude<input type="number" step="any" value={providerForm.longitude} onChange={(e) => setProviderForm({ ...providerForm, longitude: e.target.value })} /></label>
              <label>Phone<input value={providerForm.phone} onChange={(e) => setProviderForm({ ...providerForm, phone: e.target.value })} /></label>
              <label className="ap-span-2">Specialties<input value={providerForm.specialties} onChange={(e) => setProviderForm({ ...providerForm, specialties: e.target.value })} placeholder="General Medicine, Cardiology" /></label>
              <label className="ap-span-2">Facilities<input value={providerForm.facilities} onChange={(e) => setProviderForm({ ...providerForm, facilities: e.target.value })} placeholder="ICU, Pharmacy, Laboratory" /></label>
              <label className="ap-span-2">Room tiers<input value={providerForm.room_tiers} onChange={(e) => setProviderForm({ ...providerForm, room_tiers: e.target.value })} placeholder="General, Semi-Private, Private" /></label>
              <label className="ap-span-2">Cashless schemes<input value={providerForm.cashless_schemes} onChange={(e) => setProviderForm({ ...providerForm, cashless_schemes: e.target.value })} placeholder="PM-JAY, Private Insurance" /></label>
              <label>Provenance<select value={providerForm.source} onChange={(e) => setProviderForm({ ...providerForm, source: e.target.value })}><option value="synthetic_demo">Synthetic demo</option><option value="curated_public">Curated public</option><option value="provider_supplied">Provider supplied</option></select></label>
              <label>Data status<select value={providerForm.data_status} onChange={(e) => setProviderForm({ ...providerForm, data_status: e.target.value })}><option value="synthetic">Synthetic</option><option value="unverified">Unverified</option><option value="verified">Verified</option></select></label>
              <label><span>Emergency available</span><input type="checkbox" checked={providerForm.emergency_available} onChange={(e) => setProviderForm({ ...providerForm, emergency_available: e.target.checked })} /></label>
              <label><span>ABDM flag (stored only)</span><input type="checkbox" checked={providerForm.abdm_enabled} onChange={(e) => setProviderForm({ ...providerForm, abdm_enabled: e.target.checked })} /></label>
              <div className="ap-modal-actions ap-span-2"><button type="button" className="ap-button ap-button-secondary" onClick={() => setProviderModal(false)}>Cancel</button><button type="submit" className="ap-button ap-button-primary">{editingProviderId ? "Save changes" : "Create provider"}</button></div>
            </form>
          </section>
        </div>
      ) : null}

      {costModal ? (
        <div className="ap-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCostModal(false); }}>
          <section className="ap-modal" role="dialog" aria-modal="true" aria-label="Treatment cost form">
            <div className="ap-modal-heading"><div><h2>Edit indicative cost</h2><p>This is not a guaranteed final bill.</p></div><button type="button" onClick={() => setCostModal(false)}>Close</button></div>
            <form onSubmit={saveCost} className="ap-form">
              <label>Treatment name<input value={costForm.treatment_name} onChange={(e) => setCostForm({ ...costForm, treatment_name: e.target.value })} required /></label>
              <label>Specialty<input value={costForm.specialty} onChange={(e) => setCostForm({ ...costForm, specialty: e.target.value })} /></label>
              <label>Hospital ID<input value={costForm.hospital_id} onChange={(e) => setCostForm({ ...costForm, hospital_id: e.target.value })} /></label>
              <label>City tier<select value={costForm.city_tier} onChange={(e) => setCostForm({ ...costForm, city_tier: e.target.value })}><option value="tier_1">Tier 1</option><option value="tier_2">Tier 2</option><option value="tier_3">Tier 3</option></select></label>
              <label>Minimum INR<input type="number" min="0" step="1" value={costForm.cost_min_inr} onChange={(e) => setCostForm({ ...costForm, cost_min_inr: e.target.value })} required /></label>
              <label>Expected INR<input type="number" min="0" step="1" value={costForm.cost_expected_inr} onChange={(e) => setCostForm({ ...costForm, cost_expected_inr: e.target.value })} required /></label>
              <label>Maximum INR<input type="number" min="0" step="1" value={costForm.cost_max_inr} onChange={(e) => setCostForm({ ...costForm, cost_max_inr: e.target.value })} required /></label>
              <label>Confidence<select value={costForm.confidence_level} onChange={(e) => setCostForm({ ...costForm, confidence_level: e.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
              <label>Diagnostics add-on<input type="number" min="0" value={costForm.est_diagnostics_inr} onChange={(e) => setCostForm({ ...costForm, est_diagnostics_inr: e.target.value })} /></label>
              <label>Medicines add-on<input type="number" min="0" value={costForm.est_medicines_inr} onChange={(e) => setCostForm({ ...costForm, est_medicines_inr: e.target.value })} /></label>
              <label>Follow-up add-on<input type="number" min="0" value={costForm.est_followup_inr} onChange={(e) => setCostForm({ ...costForm, est_followup_inr: e.target.value })} /></label>
              <label>Data source<input value={costForm.data_source} onChange={(e) => setCostForm({ ...costForm, data_source: e.target.value })} required /></label>
              <div className="ap-modal-actions ap-span-2"><button type="button" className="ap-button ap-button-secondary" onClick={() => setCostModal(false)}>Cancel</button><button type="submit" className="ap-button ap-button-primary">Save indicative cost</button></div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
