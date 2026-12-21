import React, { useState } from "react";
import { buildMapsUrl, formatInr, getAuthToken, humanizeLabel, resolveApiUrl } from "../api/client";
import {
  AVAILABLE_POLICIES,
  computeMemberTotals,
  computePlanTotals,
  fileTypeLabel,
  formatFileSize,
  formatReminderTime,
  getPolicyLabel,
  makeId,
  todayDateString,
} from "../state/healthStore";
import DoctorSharePanel from "./DoctorSharePanel";

export default function FamilyPlansPage({
  members,
  selectedMember,
  hospitalsById,
  isRealAuth = false,
  syncStatus = "",
  syncError = "",
  onRequireSignIn,
  privacyConsent = false,
  onGrantConsent,
  onRevokeAndClearConsent,
  onSelectMember,
  onAddMember,
  onUpdateMember,
  onRemoveMember,
  onAddPolicy,
  onRemovePolicy,
  onRemovePlan,
  onToggleReminder,
  onAddReminder,
  onDeleteReminder,
  onAddReport,
  onReplaceReport,
  onJumpToHospital,
  onNavigateTab,
}) {
  const [showAddMember, setShowAddMember] = useState(false);
  const [mName, setMName] = useState("");
  const [mRelation, setMRelation] = useState("Spouse");
  const [mAge, setMAge] = useState("34");
  const [mBlood, setMBlood] = useState("B+");
  const [mConditions, setMConditions] = useState("");

  const [polPlanId, setPolPlanId] = useState("pmjay_demo");
  const [polNumber, setPolNumber] = useState("");
  const [polDate, setPolDate] = useState(todayDateString());

  const [remTitle, setRemTitle] = useState("");
  const [remDate, setRemDate] = useState(todayDateString());
  const [remTime, setRemTime] = useState("09:00");
  const [remType, setRemType] = useState("appointment");
  const [notifMsg, setNotifMsg] = useState("");
  const [vaultFileError, setVaultFileError] = useState("");

  const handleOpenVaultFile = async (rep, download = false) => {
    setVaultFileError("");
    if (!rep?.vaultRecordId) return;
    try {
      const token = await getAuthToken();
      const url = `/api/records/${encodeURIComponent(rep.vaultRecordId)}/file${download ? "?download=true" : ""}`;
      const res = await fetch(resolveApiUrl(url), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        throw new Error(`Could not load file (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      if (download) {
        const a = document.createElement("a");
        a.href = objectUrl;
        a.download = rep.originalFilename || rep.title || "medical_document";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      } else {
        window.open(objectUrl, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      }
    } catch (err) {
      setVaultFileError(err.message || "Unable to open stored document.");
    }
  };

  const handleExportJson = () => {
    const payload = {
      exported_at: new Date().toISOString(),
      mode: isRealAuth ? "postgresql_account" : "local_demo_sandbox",
      members,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `arogya-family-data-${todayDateString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCheckNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifMsg("Browser notifications are not supported on this device.");
      return;
    }
    const perm = Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
    if (perm !== "granted") {
      setNotifMsg("Notification permission denied.");
      return;
    }
    const today = todayDateString();
    const due = (selectedMember?.reminders || []).filter(
      (r) => !r.completed && r.dueDate && r.dueDate <= today
    );
    if (due.length === 0) {
      setNotifMsg("No overdue or due-today reminders for this member.");
      return;
    }
    new Notification("Arogya Reminder Alert", {
      body: `${due.length} reminder(s) due: ${due
        .slice(0, 2)
        .map((d) => (d.dueTime ? `${d.title} (${formatReminderTime(d.dueTime)})` : d.title))
        .join(", ")}`,
    });
    setNotifMsg(`Sent alert for ${due.length} due reminder(s).`);
  };

  const totals = computeMemberTotals(selectedMember);
  const costSum = Math.max(totals.total, 1);

  const handleCreateMember = (e) => {
    e.preventDefault();
    if (!mName.trim()) return;
    onAddMember({
      id: makeId("mem"),
      name: mName.trim(),
      relation: mRelation,
      age: Number(mAge) || 0,
      bloodGroup: mBlood,
      knownConditions: mConditions.trim(),
      policies: [],
      medications: [],
      reports: [],
      plans: [],
      reminders: [],
    });
    setMName("");
    setMConditions("");
    setShowAddMember(false);
  };

  const handleAttachPolicy = (e) => {
    e.preventDefault();
    if (!selectedMember) return;
    onAddPolicy(selectedMember.id, {
      planId: polPlanId,
      policyNumber: polNumber.trim() || "DEMO-LINKED",
      registeredDate: polDate || todayDateString(),
    });
    setPolNumber("");
  };

  const handleCreateReminder = (e) => {
    e.preventDefault();
    if (!selectedMember || !remTitle.trim()) return;
    onAddReminder(selectedMember.id, {
      id: makeId("rem"),
      title: remTitle.trim(),
      dueDate: remDate || todayDateString(),
      dueTime: remTime || "09:00",
      type: remType,
      completed: false,
    });
    setRemTitle("");
  };

  if (!isRealAuth) {
    return (
      <section className="signin-gate-card">
        <div className="signin-gate-kicker">Sign In Required · Family &amp; Expense Planning</div>
        <h2>Manage your family&apos;s health cards, care plans &amp; live expenses</h2>
        <p className="muted" style={{ maxWidth: 620, margin: "0 auto 18px" }}>
          Browsing Bhopal hospitals, multi-layer maps, cost comparisons, Jan Aushadhi medicines, emergency contacts, and voice triage are <strong>100% open without signing in</strong>. Sign in with Google or Email (Firebase JWT) only when saving family profiles, tracking expenses, or uploading medical documents.
        </p>
        <div className="signin-gate-actions">
          <button
            type="button"
            className="btn btn-lime"
            onClick={() =>
              onRequireSignIn?.("Sign in to access family health planning and expense tracking")
            }
          >
            Sign In with Google / Email
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigateTab?.("hospitals")}
          >
            Browse Hospitals &amp; Map
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigateTab?.("costs")}
          >
            Compare Costs
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigateTab?.("emergency")}
          >
            Emergency &amp; Blood Banks
          </button>
        </div>
      </section>
    );
  }

  const renderAddMemberForm = () => (
    <form onSubmit={handleCreateMember} className="subpanel">
      <h3 style={{ fontSize: "0.95rem", marginBottom: 10 }}>Add New Family Member</h3>
      <div className="form-grid">
        <label className="field" htmlFor="new-mem-name">
          Full Name
          <input
            id="new-mem-name"
            name="member_name"
            type="text"
            required
            value={mName}
            onChange={(e) => setMName(e.target.value)}
            placeholder="e.g. Sunita Verma"
          />
        </label>
        <label className="field" htmlFor="new-mem-rel">
          Relation
          <select
            id="new-mem-rel"
            name="member_relation"
            value={mRelation}
            onChange={(e) => setMRelation(e.target.value)}
          >
            <option value="Self">Self</option>
            <option value="Father">Father</option>
            <option value="Mother">Mother</option>
            <option value="Spouse">Spouse</option>
            <option value="Child">Child</option>
            <option value="Other">Other</option>
          </select>
        </label>
        <label className="field" htmlFor="new-mem-age">
          Age
          <input
            id="new-mem-age"
            name="member_age"
            type="number"
            min="0"
            max="120"
            value={mAge}
            onChange={(e) => setMAge(e.target.value)}
          />
        </label>
        <label className="field" htmlFor="new-mem-bg">
          Blood Group
          <select
            id="new-mem-bg"
            name="member_blood_group"
            value={mBlood}
            onChange={(e) => setMBlood(e.target.value)}
          >
            {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
        </label>
        <label className="field span-all" htmlFor="new-mem-cond">
          Known Conditions (optional)
          <input
            id="new-mem-cond"
            name="member_conditions"
            type="text"
            value={mConditions}
            onChange={(e) => setMConditions(e.target.value)}
            placeholder="e.g. Diabetes, Hypertension"
          />
        </label>
      </div>
      <div className="actions">
        <button type="submit" className="btn btn-primary">Save Family Member</button>
      </div>
    </form>
  );

  if (!selectedMember) {
    return (
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Family &amp; Care Plans</h2>
            <p className="muted">
              {syncStatus === "loading"
                ? "Loading your family profiles from PostgreSQL..."
                : "No family members added yet. Add your first member below to start tracking insurance policies, care plans, and expenses."}
            </p>
          </div>
        </div>
        {syncError && <div className="alert alert-err" style={{ marginBottom: 12 }}>{syncError}</div>}
        {renderAddMemberForm()}
      </section>
    );
  }

  return (
    <div>
      {/* PRIVACY CONSENT & DATA CONTROL */}
      <section className="card" style={{ marginBottom: 14 }}>
        <div className="card-header" style={{ marginBottom: 6 }}>
          <div>
            <h2 style={{ fontSize: "1rem" }}>Health Data Privacy &amp; Consent</h2>
            <p className="muted" style={{ fontSize: "0.82rem" }}>
              Family members, care plans, and reminders sync with PostgreSQL (owner-scoped by user_id). Policies, medications, and report logs remain stored locally per account. Signing in alone does not grant storage consent.
            </p>
          </div>
          <div className="header-controls">
            <span className="badge badge-info">PostgreSQL Account Sync</span>
            <span className={`badge ${privacyConsent ? "badge-ok" : "badge-warn"}`}>
              {privacyConsent ? "Consent Granted" : "Consent Required"}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportJson}
            >
              Export JSON
            </button>
            {privacyConsent ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  if (
                    window.confirm(
                      "Revoke consent and clear ALL stored personal details (name, age, conditions, policies, medications, reports, plans, and reminders)?"
                    )
                  ) {
                    onRevokeAndClearConsent?.();
                  }
                }}
              >
                Revoke &amp; Wipe Data
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onGrantConsent?.()}
              >
                Grant Storage Consent
              </button>
            )}
          </div>
        </div>
        {syncError && <div className="alert alert-err" style={{ marginTop: 8 }}>{syncError}</div>}
      </section>

      {/* FAMILY MEMBER STRIP */}
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Family Members &amp; Health Cards</h2>
            <p className="muted">
              Select a family member to view their insurance cards, registered dates, active hospital plans, and live itemized cost split.
            </p>
          </div>
          <div className="header-controls">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowAddMember((s) => !s)}
            >
              {showAddMember ? "Close Form" : "+ Add Family Member"}
            </button>
          </div>
        </div>

        <div className="member-strip">
          {members.map((m) => {
            const active = m.id === selectedMember.id;
            const mTot = computeMemberTotals(m);
            return (
              <button
                key={m.id}
                type="button"
                className={`member-card ${active ? "active" : ""}`}
                onClick={() => onSelectMember(m.id)}
              >
                <div className="member-avatar">
                  {m.name.slice(0, 1).toUpperCase()}
                </div>
                <div style={{ textAlign: "left", minWidth: 0 }}>
                  <div className="member-name">{m.name}</div>
                  <div className="muted">
                    {m.relation}
                    {m.age ? ` · Age ${m.age}` : ""}
                    {m.bloodGroup ? ` · ${m.bloodGroup}` : ""}
                  </div>
                  <div className="inline-meta" style={{ marginTop: 4 }}>
                    <span className="badge">
                      {m.policies?.length || 0} {(m.policies?.length || 0) === 1 ? "card" : "cards"}
                    </span>
                    <span className="badge badge-info">
                      {m.plans?.length || 0} {(m.plans?.length || 0) === 1 ? "plan" : "plans"}
                    </span>
                    {mTot.total > 0 && (
                      <span className="badge badge-ok">{formatInr(mTot.total)}</span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {showAddMember && renderAddMemberForm()}
      </section>

      {/* LIVE COST TRACKER & ITEMIZED SPLIT */}
      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2>{selectedMember.name}&apos;s Live Cost Summary</h2>
              <p className="muted">
                Updates automatically whenever you pick a hospital, run cost estimation, or scan a prescription/report.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateTab("ocr")}
            >
              + Scan Report
            </button>
          </div>

          <div className="stat-row-2">
            <div className="stat-box">
              <div className="label">Approx. Total Plan Cost</div>
              <div className="value" style={{ fontSize: "1.4rem", color: "var(--primary-dark)" }}>
                {formatInr(totals.total)}
              </div>
            </div>
            <div className="stat-box">
              <div className="label">Est. Generic + Lab Savings</div>
              <div className="value" style={{ fontSize: "1.4rem", color: "var(--ok-text)" }}>
                {formatInr(totals.savings)}
              </div>
            </div>
          </div>

          {/* Stacked visual division bar */}
          <div className="cost-split-bar" aria-label="Itemized cost split">
            <div
              className="seg-base"
              style={{ width: `${(totals.base / costSum) * 100}%` }}
              title={`Consultation / Base: ${formatInr(totals.base)}`}
            />
            <div
              className="seg-diag"
              style={{ width: `${(totals.diag / costSum) * 100}%` }}
              title={`Diagnostics: ${formatInr(totals.diag)}`}
            />
            <div
              className="seg-meds"
              style={{ width: `${(totals.meds / costSum) * 100}%` }}
              title={`Medicines: ${formatInr(totals.meds)}`}
            />
            <div
              className="seg-fup"
              style={{ width: `${(totals.followup / costSum) * 100}%` }}
              title={`Follow-up: ${formatInr(totals.followup)}`}
            />
          </div>

          <div className="cost-legend">
            <div><span className="dot seg-base" /> Base / Consult: <strong>{formatInr(totals.base)}</strong></div>
            <div><span className="dot seg-diag" /> Diagnostics: <strong>{formatInr(totals.diag)}</strong></div>
            <div><span className="dot seg-meds" /> Medicines: <strong>{formatInr(totals.meds)}</strong></div>
            <div><span className="dot seg-fup" /> Follow-up: <strong>{formatInr(totals.followup)}</strong></div>
          </div>

          <div style={{ marginTop: 14 }}>
            <h3 style={{ fontSize: "0.92rem", marginBottom: 8 }}>
              Selected Plans &amp; Registered Dates ({selectedMember.plans?.length || 0})
            </h3>
            {(!selectedMember.plans || selectedMember.plans.length === 0) ? (
              <div className="empty-guide">
                No plans added yet for {selectedMember.name}. Go to{" "}
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => onNavigateTab("hospitals")}
                >
                  Hospitals
                </button>{" "}
                or{" "}
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => onNavigateTab("labs")}
                >
                  Diagnostic Labs
                </button>{" "}
                or ask the floating AI chatbot to add one.
              </div>
            ) : (
              <div className="plan-list">
                {selectedMember.plans.map((p) => {
                  const pt = computePlanTotals(p);
                  const hosp = p.hospitalId ? hospitalsById[p.hospitalId] : null;
                  const maps = hosp ? buildMapsUrl(hosp.latitude, hosp.longitude) : null;
                  return (
                    <div className="plan-item" key={p.id}>
                      <div className="plan-item-head">
                        <div>
                          <strong>{p.treatmentName}</strong>
                          <div className="muted">
                            {p.hospitalName || "Hospital not selected"} · Registered:{" "}
                            <strong>{p.registeredDate}</strong>
                          </div>
                        </div>
                        <div className="inline-meta" style={{ marginTop: 0 }}>
                          <span className="badge badge-info">{humanizeLabel(p.status)}</span>
                          <span className="badge badge-ok">{formatInr(pt.total)}</span>
                        </div>
                      </div>
                      <div className="muted" style={{ marginTop: 4, fontSize: "0.8rem" }}>
                        Base {formatInr(pt.base)} · Diagnostics {formatInr(pt.diag)} · Meds{" "}
                        {formatInr(pt.meds)} · Follow-up {formatInr(pt.followup)}
                        {pt.savings > 0 ? ` · Saving ~${formatInr(pt.savings)}` : ""}
                      </div>
                      <div className="meta-links" style={{ marginTop: 8 }}>
                        {p.hospitalId && (
                          <button
                            type="button"
                            className="inline-link-btn"
                            onClick={() => onJumpToHospital(p.hospitalId)}
                          >
                            View in Hospitals Tab →
                          </button>
                        )}
                        {maps && (
                          <a className="map-link" href={maps} target="_blank" rel="noreferrer">
                            Google Maps ↗
                          </a>
                        )}
                        <button
                          type="button"
                          className="inline-link-btn danger"
                          onClick={() => onRemovePlan(selectedMember.id, p.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* POLICIES */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2>Insurance Policies &amp; Health Cards</h2>
              <p className="muted">
                Manage linked insurance policies and schemes for this family member.
              </p>
            </div>
            {members.length > 1 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onRemoveMember(selectedMember.id)}
              >
                Delete Member
              </button>
            )}
          </div>

          <div>
            <h3 style={{ fontSize: "0.92rem", marginBottom: 8 }}>
              Linked Insurance Policies &amp; Schemes ({selectedMember.policies?.length || 0})
            </h3>
            <div className="policy-list">
              {(selectedMember.policies || []).map((pol, idx) => (
                <div className="policy-row" key={`${pol.planId}-${idx}`}>
                  <div>
                    <strong>{getPolicyLabel(pol.planId)}</strong>
                    <div className="muted">
                      Policy No: {pol.policyNumber} · Registered: {pol.registeredDate}
                    </div>
                  </div>
                  <div className="inline-meta" style={{ marginTop: 0 }}>
                    <span className="badge badge-ok">Insurance / Scheme</span>
                    <button
                      type="button"
                      className="inline-link-btn danger"
                      onClick={() => onRemovePolicy(selectedMember.id, idx)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAttachPolicy} className="subpanel" style={{ marginTop: 12 }}>
              <div className="form-grid-2">
                <label className="field span-all" htmlFor="add-pol-plan">
                  Add Insurance Policy / Scheme
                  <select
                    id="add-pol-plan"
                    name="policy_plan"
                    value={polPlanId}
                    onChange={(e) => setPolPlanId(e.target.value)}
                  >
                    {AVAILABLE_POLICIES.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field" htmlFor="add-pol-num">
                  Masked Policy / Scheme No.
                  <input
                    id="add-pol-num"
                    name="policy_number"
                    type="text"
                    value={polNumber}
                    onChange={(e) => setPolNumber(e.target.value)}
                    placeholder="e.g. LIC-XXXX-1234"
                  />
                </label>
                <label className="field" htmlFor="add-pol-date">
                  Registered Date
                  <input
                    id="add-pol-date"
                    name="policy_date"
                    type="date"
                    value={polDate}
                    onChange={(e) => setPolDate(e.target.value)}
                  />
                </label>
              </div>
              <div className="actions">
                <button type="submit" className="btn btn-primary btn-sm">
                  + Link Policy
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>

      {/* REPORTS, MEDICATIONS & REMINDERS */}
      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2>Reports &amp; Medications Timeline</h2>
              <p className="muted">
                {selectedMember.knownConditions
                  ? `Conditions: ${selectedMember.knownConditions}`
                  : "Upload prescriptions or lab reports to auto-populate this locker."}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateTab("ocr")}
            >
              Upload New
            </button>
          </div>

          <h3 style={{ fontSize: "0.9rem", marginBottom: 6 }}>
            Current Medications ({selectedMember.medications?.length || 0})
          </h3>
          {(!selectedMember.medications || selectedMember.medications.length === 0) ? (
            <p className="muted">No active medications logged yet.</p>
          ) : (
            <ul className="clean-list">
              {selectedMember.medications.map((med, i) => (
                <li key={`${med.name}-${i}`}>
                  <strong>{med.name}</strong> — {med.dosage || "Confirm with doctor"}{" "}
                  <span className="badge">{med.source || "History"}</span>
                </li>
              ))}
            </ul>
          )}

          <h3 style={{ fontSize: "0.9rem", margin: "14px 0 6px" }}>
            Uploaded / Synced Reports ({selectedMember.reports?.length || 0})
          </h3>
          {vaultFileError && (
            <div className="alert alert-err" style={{ marginBottom: 8 }}>{vaultFileError}</div>
          )}
          {(!selectedMember.reports || selectedMember.reports.length === 0) ? (
            <p className="muted">No reports synced yet.</p>
          ) : (
            <div className="plan-list">
              {selectedMember.reports.map((rep) => (
                <div className="plan-item" key={rep.id}>
                  <div className="plan-item-head">
                    <strong>{rep.title}</strong>
                    <div className="inline-meta" style={{ marginTop: 0 }}>
                      <span className="badge">{humanizeLabel(rep.type)}</span>
                      {rep.hasFile ? (
                        <span className="badge badge-ok">
                          {fileTypeLabel(rep.mimeType, rep.originalFilename)}
                          {rep.fileSizeBytes ? ` · ${formatFileSize(rep.fileSizeBytes)}` : ""}
                        </span>
                      ) : (
                        <span className="badge badge-warn">Text only</span>
                      )}
                    </div>
                  </div>
                  <div className="muted">
                    {rep.date} · {rep.source}
                    {rep.hasFile && rep.originalFilename ? ` · ${rep.originalFilename}` : ""}
                  </div>
                  {rep.summary && <p style={{ margin: "4px 0 0", fontSize: "0.84rem" }}>{rep.summary}</p>}
                  {rep.hasFile && rep.vaultRecordId && isRealAuth && (
                    <div className="inline-meta" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="inline-link-btn"
                        onClick={() => handleOpenVaultFile(rep, false)}
                      >
                        Open Original File ↗
                      </button>
                      <button
                        type="button"
                        className="inline-link-btn"
                        onClick={() => handleOpenVaultFile(rep, true)}
                      >
                        Download
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2>Appointments &amp; Follow-up Reminders</h2>
              <p className="muted">Track check-ins, lab tests, and medication reminders.</p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleCheckNotifications}
            >
              Enable Due Alerts
            </button>
          </div>
          {notifMsg && <div className="alert alert-info" style={{ marginBottom: 8 }}>{notifMsg}</div>}

          <div className="policy-list">
            {(selectedMember.reminders || []).length === 0 ? (
              <p className="muted">No reminders yet.</p>
            ) : (
              selectedMember.reminders.map((rem) => {
                const now = new Date();
                const today = todayDateString();
                const hasTime = /^\d{2}:\d{2}$/.test(rem.dueTime || "");
                const remDt = rem.dueDate
                  ? new Date(`${rem.dueDate}T${hasTime ? rem.dueTime : "23:59"}:59`)
                  : null;
                const isOverdue =
                  !rem.completed &&
                  Boolean(
                    rem.dueDate &&
                      (rem.dueDate < today ||
                        (rem.dueDate === today && hasTime && remDt && remDt.getTime() < now.getTime()))
                  );
                const isDueToday = !rem.completed && rem.dueDate === today && !isOverdue;
                const formattedTime = hasTime ? formatReminderTime(rem.dueTime) : "";
                return (
                  <div className={`reminder-row ${rem.completed ? "done" : ""}`} key={rem.id}>
                    <input
                      type="checkbox"
                      aria-label={`Mark ${rem.title} complete`}
                      checked={Boolean(rem.completed)}
                      onChange={() => onToggleReminder(selectedMember.id, rem.id)}
                    />
                    <div style={{ flex: 1 }}>
                      <strong>{rem.title}</strong>
                      <div className="muted">
                        Due: {rem.dueDate}
                        {formattedTime ? ` at ${formattedTime}` : ""} · {humanizeLabel(rem.type)}{" "}
                        {isOverdue && <span className="badge badge-err">Overdue</span>}
                        {isDueToday && <span className="badge badge-warn">Due Today</span>}
                      </div>
                    </div>
                    {onDeleteReminder && (
                      <button
                        type="button"
                        className="inline-link-btn danger"
                        onClick={() => onDeleteReminder(selectedMember.id, rem.id)}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleCreateReminder} className="subpanel" style={{ marginTop: 12 }}>
            <div className="form-grid">
              <label className="field span-all" htmlFor="rem-title">
                New Reminder
                <input
                  id="rem-title"
                  name="reminder_title"
                  type="text"
                  value={remTitle}
                  onChange={(e) => setRemTitle(e.target.value)}
                  placeholder="e.g. Follow-up X-ray at Bhopal Imaging"
                />
              </label>
              <label className="field" htmlFor="rem-date">
                Due Date
                <input
                  id="rem-date"
                  name="reminder_date"
                  type="date"
                  value={remDate}
                  onChange={(e) => setRemDate(e.target.value)}
                />
              </label>
              <label className="field" htmlFor="rem-time">
                Due Time
                <input
                  id="rem-time"
                  name="reminder_time"
                  type="time"
                  value={remTime}
                  onChange={(e) => setRemTime(e.target.value)}
                />
              </label>
              <label className="field" htmlFor="rem-type">
                Type
                <select
                  id="rem-type"
                  name="reminder_type"
                  value={remType}
                  onChange={(e) => setRemType(e.target.value)}
                >
                  <option value="followup">Follow-up</option>
                  <option value="appointment">Appointment</option>
                  <option value="test">Lab Test</option>
                  <option value="medication">Medication</option>
                </select>
              </label>
            </div>
            <div className="actions">
              <button type="submit" className="btn btn-primary btn-sm">
                + Add Reminder
              </button>
            </div>
          </form>
        </section>
      </div>

      <DoctorSharePanel
        selectedMember={selectedMember}
        isRealAuth={isRealAuth}
        privacyConsent={privacyConsent}
        onGrantConsent={onGrantConsent}
        onAddReport={onAddReport}
        onReplaceReport={onReplaceReport}
      />
    </div>
  );
}
