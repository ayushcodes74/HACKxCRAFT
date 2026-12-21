import React, { useState } from "react";

const TABS = [
  { id: "hospitals", label: "1. Hospitals" },
  { id: "labs", label: "2. Diagnostic Labs" },
  { id: "plans", label: "3. Family & Plans" },
  { id: "costs", label: "4. Cost & Coverage" },
  { id: "ocr", label: "5. Upload & Meds" },
  { id: "guard", label: "6. Safety & Bill Guard" },
  { id: "emergency", label: "7. Emergency" },
];

export default function Layout({
  activeTab,
  onSelectTab,
  healthStatus,
  aiHealthStatus,
  coords,
  onCoordsChange,
  members,
  selectedMember,
  onSelectMember,
  auth,
  isRealAuth,
  onOpenAuth,
  children,
}) {
  const [locMsg, setLocMsg] = useState("");

  const handleUseLocation = () => {
    setLocMsg("");
    if (!navigator.geolocation) {
      onCoordsChange({ enabled: true, lat: "23.2338", lng: "77.4195" });
      setLocMsg("Using Bhopal demo location.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onCoordsChange({
          enabled: true,
          lat: pos.coords.latitude.toFixed(4),
          lng: pos.coords.longitude.toFixed(4),
        });
        setLocMsg("GPS updated.");
      },
      () => {
        onCoordsChange({ enabled: true, lat: "23.2338", lng: "77.4195" });
        setLocMsg("Using Bhopal demo location.");
      }
    );
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">A</div>
          <div>
            <h1>Arogya</h1>
            <p>Healthcare Cost, Coverage, Diagnostics &amp; Care Navigator</p>
          </div>
        </div>
        <div className="topbar-right">
          {Array.isArray(members) && members.length > 0 && selectedMember && (
            <label className="member-switcher" htmlFor="topbar-member-select">
              <span className="muted" style={{ fontSize: "0.75rem", fontWeight: 700 }}>
                Profile:
              </span>
              <select
                id="topbar-member-select"
                name="active_member"
                value={selectedMember.id}
                onChange={(e) => onSelectMember(e.target.value)}
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.relation})
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className={`pill ${healthStatus.ok ? "ok" : "err"}`}>
            {healthStatus.label}
          </span>
          <span className={`pill ${aiHealthStatus.ok ? "ok" : "err"}`}>
            {aiHealthStatus.label}
          </span>
          <button
            type="button"
            className={`btn btn-sm ${isRealAuth ? "btn-secondary" : "btn-lime"}`}
            onClick={onOpenAuth}
          >
            {isRealAuth ? (
              <>
                {auth.avatarUrl ? (
                  <img
                    src={auth.avatarUrl}
                    alt=""
                    className="topbar-avatar"
                    referrerPolicy="no-referrer"
                  />
                ) : null}
                <span>
                  {(auth.name || "Account").split(" ")[0]} (
                  {auth.mode === "google" || auth.provider === "google.com"
                    ? "Google"
                    : "JWT"}
                  )
                </span>
              </>
            ) : (
              "Sign In"
            )}
          </button>
        </div>
      </header>

      <div className="nav-wrap">
        <nav className="nav-bar" aria-label="Primary navigation">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`nav-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="nav-fade" aria-hidden="true" />
      </div>

      <div className="location-bar">
        <span>
          Straight-line distance (km) is calculated from your active location.
          {locMsg ? ` ${locMsg}` : ""}
        </span>
        <div className="location-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleUseLocation}
          >
            Use My GPS
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              onCoordsChange({ enabled: true, lat: "23.2338", lng: "77.4195" });
              setLocMsg("Using Bhopal demo location.");
            }}
          >
            Use Bhopal Demo Location
          </button>
        </div>
      </div>

      <main className="main-content">{children}</main>

      <footer className="app-footer">
        Arogya — Indicative healthcare navigation using synthetic demo &amp; curated public records. Always verify coverage, stock, and clinical advice with providers.
      </footer>
    </div>
  );
}
