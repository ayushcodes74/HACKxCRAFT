import React, { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { apiFetch, humanizeLabel } from "../api/client";
import {
  fileTypeLabel,
  formatFileSize,
  makeId,
  mapVaultRecordToReport,
  normalizeVaultRecordType,
  todayDateString,
} from "../state/healthStore";

const EXPIRY_OPTIONS = [
  { minutes: 15, label: "15 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 1440, label: "24 hours" },
  { minutes: 10080, label: "7 days" },
];

function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shareStatusBadge(status) {
  if (status === "active") return "badge-ok";
  if (status === "revoked") return "badge-err";
  return "badge-warn";
}

function resolveAppBaseUrl() {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL || "").trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        const cleanPath = parsed.pathname.replace(/\/+$/, "");
        return /\.html?$/i.test(cleanPath)
          ? `${parsed.origin}${cleanPath}`
          : `${parsed.origin}${cleanPath}/`;
      }
      console.warn(
        "Ignoring VITE_PUBLIC_APP_URL because it must use http:// or https://."
      );
    } catch {
      console.warn(
        "Ignoring invalid VITE_PUBLIC_APP_URL; falling back to window.location."
      );
    }
  }
  const currentPath = window.location.pathname.replace(/\/+$/, "");
  return /\.html?$/i.test(currentPath)
    ? `${window.location.origin}${currentPath}`
    : `${window.location.origin}${currentPath}/`;
}

function buildShareUrl(sharePath) {
  const rawPath = String(sharePath || "").trim();
  if (/^https?:\/\//i.test(rawPath)) return rawPath;
  const cleanPath = rawPath.replace(/^\/+/, "");
  const base = resolveAppBaseUrl();
  if (!cleanPath.startsWith("#") && /\.html?$/i.test(base)) {
    return `${base.replace(/[^/]+\.html?$/i, "")}${cleanPath}`;
  }
  return `${base}${cleanPath}`;
}

export default function DoctorSharePanel({
  selectedMember,
  isRealAuth = false,
  privacyConsent = false,
  onGrantConsent,
  onAddReport,
  onReplaceReport,
}) {
  const reports = Array.isArray(selectedMember?.reports) ? selectedMember.reports : [];

  const [selectedIds, setSelectedIds] = useState([]);
  const [label, setLabel] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [expiryMinutes, setExpiryMinutes] = useState(60);
  const [includeBasicProfile, setIncludeBasicProfile] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [copied, setCopied] = useState(false);

  // Newly created one-time share (plaintext token & QR stay strictly in memory)
  const [createdShare, setCreatedShare] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState("");

  // Owner's share history
  const [shares, setShares] = useState([]);
  const [sharesLoading, setSharesLoading] = useState(false);
  const [openLogsId, setOpenLogsId] = useState(null);
  const [logsByShare, setLogsByShare] = useState({});
  const [logsLoadingId, setLogsLoadingId] = useState(null);

  // Inline manual report creator so users can also share notes before scanning via OCR
  const [showAddReport, setShowAddReport] = useState(false);
  const [repTitle, setRepTitle] = useState("");
  const [repType, setRepType] = useState("lab_report");
  const [repDate, setRepDate] = useState(todayDateString());
  const [repSummary, setRepSummary] = useState("");
  const [repRawText, setRepRawText] = useState("");
  const [repFile, setRepFile] = useState(null);
  const [repSaving, setRepSaving] = useState(false);

  // Attach original file to an existing legacy (text-only) report
  const attachInputRef = useRef(null);
  const attachTargetRef = useRef(null);
  const [attachingReportId, setAttachingReportId] = useState(null);

  useEffect(() => {
    setSelectedIds([]);
    setCreatedShare(null);
    setQrDataUrl("");
    setErrorMsg("");
    setOpenLogsId(null);
    if (selectedMember?.name) {
      setDisplayName(selectedMember.name.split(" ")[0] || selectedMember.name);
    } else {
      setDisplayName("");
    }
  }, [selectedMember?.id, selectedMember?.name]);

  const loadShares = useCallback(async () => {
    if (!isRealAuth || !selectedMember?.id) {
      setShares([]);
      return;
    }
    setSharesLoading(true);
    try {
      const res = await apiFetch(
        `/api/shares?member_id=${encodeURIComponent(selectedMember.id)}`,
        { requireAuth: true }
      );
      setShares(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load share history.");
    } finally {
      setSharesLoading(false);
    }
  }, [isRealAuth, selectedMember?.id]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  const toggleReportId = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSaveManualReport = async (e) => {
    e.preventDefault();
    if (!selectedMember?.id || !repTitle.trim()) return;
    if (!privacyConsent) {
      setErrorMsg("Grant health data storage consent before adding a report.");
      return;
    }
    if (!isRealAuth && repFile) {
      setErrorMsg("Sign in with Google or Email to upload and share original files.");
      return;
    }

    if (isRealAuth) {
      setRepSaving(true);
      setErrorMsg("");
      try {
        const fd = new FormData();
        fd.append("member_id", selectedMember.id);
        fd.append("record_type", normalizeVaultRecordType(repType));
        fd.append("title", repTitle.trim().slice(0, 200));
        fd.append("record_date", repDate || todayDateString());
        if (repSummary.trim()) fd.append("summary", repSummary.trim().slice(0, 2000));
        if (repRawText.trim()) fd.append("ocr_raw_text", repRawText.trim().slice(0, 12000));
        fd.append("source_tag", repFile ? "Patient Upload" : "Patient Entry");
        if (repType === "discharge_summary") {
          fd.append("notes", "Discharge Summary");
        }
        if (repFile) fd.append("file", repFile);
        const res = await apiFetch("/api/records", {
          method: "POST",
          requireAuth: true,
          body: fd,
        });
        const newRep = mapVaultRecordToReport(res.data);
        onAddReport?.(selectedMember.id, newRep);
        setSelectedIds((prev) => [...prev, newRep.id]);
        setRepTitle("");
        setRepSummary("");
        setRepRawText("");
        setRepFile(null);
        setShowAddReport(false);
      } catch (err) {
        setErrorMsg(err.message || "Failed to save report to document vault.");
      } finally {
        setRepSaving(false);
      }
      return;
    }

    const newRep = {
      id: makeId("rep"),
      title: repTitle.trim(),
      date: repDate || todayDateString(),
      type: repType,
      summary: repSummary.trim() || null,
      rawText: repRawText.trim() || null,
      source: "Patient Entry",
      hasFile: false,
    };
    onAddReport?.(selectedMember.id, newRep);
    setSelectedIds((prev) => [...prev, newRep.id]);
    setRepTitle("");
    setRepSummary("");
    setRepRawText("");
    setRepFile(null);
    setShowAddReport(false);
    setErrorMsg("");
  };

  const handleAttachFileClick = (rep) => {
    setErrorMsg("");
    if (!isRealAuth) {
      setErrorMsg("Sign in with Google or Email to attach original files.");
      return;
    }
    if (!privacyConsent) {
      setErrorMsg("Grant health data storage consent before attaching a file.");
      return;
    }
    attachTargetRef.current = rep;
    if (attachInputRef.current) {
      attachInputRef.current.value = "";
      attachInputRef.current.click();
    }
  };

  const handleAttachFileChange = async (e) => {
    const file = e.target.files?.[0];
    const target = attachTargetRef.current;
    attachTargetRef.current = null;
    if (!file || !target || !selectedMember?.id) return;

    setAttachingReportId(target.id);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("member_id", selectedMember.id);
      fd.append("record_type", normalizeVaultRecordType(target.type));
      fd.append("title", String(target.title || file.name || "Medical Report").slice(0, 200));
      fd.append("record_date", target.date || todayDateString());
      if (target.summary) fd.append("summary", String(target.summary).slice(0, 2000));
      if (target.rawText) fd.append("ocr_raw_text", String(target.rawText).slice(0, 12000));
      fd.append("source_tag", String(target.source || "Patient Upload").slice(0, 120));
      if (target.type === "discharge_summary") {
        fd.append("notes", "Discharge Summary");
      }
      fd.append("file", file);
      const res = await apiFetch("/api/records", {
        method: "POST",
        requireAuth: true,
        body: fd,
      });
      const updatedRep = mapVaultRecordToReport(res.data);
      if (onReplaceReport) {
        onReplaceReport(selectedMember.id, target.id, updatedRep);
      } else {
        onAddReport?.(selectedMember.id, updatedRep);
      }
      setSelectedIds((prev) =>
        prev.includes(target.id)
          ? prev.map((id) => (id === target.id ? updatedRep.id : id))
          : [...prev, updatedRep.id]
      );
    } catch (err) {
      setErrorMsg(err.message || "Failed to attach original file.");
    } finally {
      setAttachingReportId(null);
    }
  };

  const handleCreateShare = async () => {
    setErrorMsg("");
    setCopied(false);
    if (!isRealAuth) {
      setErrorMsg("Sign in with Google or Email to create server-enforced QR share links.");
      return;
    }
    if (!privacyConsent) {
      setErrorMsg("Grant health data storage consent above before sharing reports.");
      return;
    }
    const chosen = reports.filter((r) => selectedIds.includes(r.id));
    if (chosen.length === 0) {
      setErrorMsg("Select at least one medical report to share.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        member_id: selectedMember.id,
        label: label.trim() || null,
        patient_display_name: displayName.trim() || selectedMember.name.split(" ")[0] || "Patient",
        expires_in_minutes: Number(expiryMinutes),
        include_basic_profile: Boolean(includeBasicProfile),
        records: chosen.map((r) => ({
          id: String(r.id),
          title: String(r.title || "Medical Report").slice(0, 200),
          date: r.date || null,
          type: String(r.type || "lab_report").slice(0, 40),
          summary: r.summary ? String(r.summary).slice(0, 1500) : null,
          source: r.source ? String(r.source).slice(0, 120) : null,
          raw_text: r.rawText ? String(r.rawText).slice(0, 6000) : null,
          vault_record_id: r.vaultRecordId ? String(r.vaultRecordId) : null,
        })),
      };
      const res = await apiFetch("/api/shares", {
        method: "POST",
        requireAuth: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = res.data;
      const shareUrl = buildShareUrl(data.share_path);
      // Generate QR strictly client-side (never sends the secret token to an external QR API)
      const dataUrl = await QRCode.toDataURL(shareUrl, {
        width: 220,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: "#043b27", light: "#ffffff" },
      });
      setCreatedShare({ ...data, shareUrl });
      setQrDataUrl(dataUrl);
      setLabel("");
      setSelectedIds([]);
      await loadShares();
    } catch (err) {
      setErrorMsg(err.message || "Failed to generate QR share link.");
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (shareId) => {
    setErrorMsg("");
    try {
      await apiFetch(`/api/shares/${encodeURIComponent(shareId)}/revoke`, {
        method: "POST",
        requireAuth: true,
      });
      if (createdShare?.share_id === shareId) {
        setCreatedShare(null);
        setQrDataUrl("");
      }
      await loadShares();
    } catch (err) {
      setErrorMsg(err.message || "Failed to revoke share link.");
    }
  };

  const handleToggleLogs = async (shareId) => {
    if (openLogsId === shareId) {
      setOpenLogsId(null);
      return;
    }
    setOpenLogsId(shareId);
    setLogsLoadingId(shareId);
    try {
      const res = await apiFetch(
        `/api/shares/${encodeURIComponent(shareId)}/access-logs`,
        { requireAuth: true }
      );
      setLogsByShare((prev) => ({ ...prev, [shareId]: Array.isArray(res.data) ? res.data : [] }));
    } catch (err) {
      setErrorMsg(err.message || "Failed to load access logs.");
    } finally {
      setLogsLoadingId(null);
    }
  };

  const handleCopyLink = async () => {
    if (!createdShare?.shareUrl) return;
    try {
      await navigator.clipboard.writeText(createdShare.shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setErrorMsg("Clipboard unavailable — select and copy the link manually.");
    }
  };

  if (!selectedMember) return null;

  return (
    <section className="card share-panel" style={{ marginTop: 14 }}>
      <div className="card-header">
        <div>
          <h2>Temporary QR Doctor Sharing</h2>
          <p className="muted">
            Share only selected reports with a doctor via a scannable QR code — no doctor account needed. Links use 256-bit tokens (stored only as SHA-256 hashes), expire automatically, log every open, and can be revoked instantly.
          </p>
        </div>
        <div className="header-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowAddReport((s) => !s)}
          >
            {showAddReport ? "Close Note Form" : "+ Add Report Note"}
          </button>
        </div>
      </div>

      {errorMsg && <div className="alert alert-err" style={{ marginBottom: 10 }}>{errorMsg}</div>}

      {showAddReport && (
        <form onSubmit={handleSaveManualReport} className="subpanel" style={{ marginBottom: 12 }}>
          <h3 style={{ fontSize: "0.92rem", marginBottom: 8 }}>Add Report / Clinical Note</h3>
          <div className="form-grid">
            <label className="field" htmlFor="share-rep-title">
              Report Title
              <input
                id="share-rep-title"
                type="text"
                required
                maxLength={200}
                value={repTitle}
                onChange={(e) => setRepTitle(e.target.value)}
                placeholder="e.g. CBC Blood Test Report"
              />
            </label>
            <label className="field" htmlFor="share-rep-type">
              Type
              <select id="share-rep-type" value={repType} onChange={(e) => setRepType(e.target.value)}>
                <option value="lab_report">Lab Report</option>
                <option value="prescription">Prescription</option>
                <option value="bill">Hospital Bill</option>
                <option value="discharge_summary">Discharge Summary</option>
              </select>
            </label>
            <label className="field" htmlFor="share-rep-date">
              Report Date
              <input id="share-rep-date" type="date" value={repDate} onChange={(e) => setRepDate(e.target.value)} />
            </label>
            <label className="field span-all" htmlFor="share-rep-summary">
              Summary
              <input
                id="share-rep-summary"
                type="text"
                maxLength={1500}
                value={repSummary}
                onChange={(e) => setRepSummary(e.target.value)}
                placeholder="e.g. Hemoglobin 11.8 g/dL, WBC normal"
              />
            </label>
            <label className="field span-all" htmlFor="share-rep-raw">
              Optional Full Text / Findings
              <textarea
                id="share-rep-raw"
                rows={2}
                maxLength={6000}
                value={repRawText}
                onChange={(e) => setRepRawText(e.target.value)}
                placeholder="Paste additional notes or report lines (only included if you select this report)"
              />
            </label>
            <label className="field span-all" htmlFor="share-rep-file">
              Attach Original File (optional · PNG, JPG, WebP, or PDF, max 5 MB)
              <input
                id="share-rep-file"
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                onChange={(e) => setRepFile(e.target.files?.[0] || null)}
              />
              {repFile && (
                <span className="muted" style={{ fontSize: "0.75rem" }}>
                  Selected: {repFile.name} ({formatFileSize(repFile.size)})
                </span>
              )}
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={repSaving}>
              {repSaving ? "Saving…" : "Save & Select Report"}
            </button>
          </div>
        </form>
      )}

      <div className="share-grid">
        {/* LEFT: SELECT RECORDS & CREATE SHARE */}
        <div className="subpanel">
          <div className="share-subhead">
            <strong>1. Select Reports to Share ({selectedIds.length}/{reports.length})</strong>
            {reports.length > 0 && (
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => setSelectedIds(reports.map((r) => r.id))}
                >
                  Select All
                </button>
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => setSelectedIds([])}
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          <input
            ref={attachInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            style={{ display: "none" }}
            onChange={handleAttachFileChange}
          />
          {reports.length === 0 ? (
            <p className="muted" style={{ fontSize: "0.84rem", margin: "8px 0" }}>
              No reports stored for {selectedMember.name.split(" ")[0]} yet. Scan one in <strong>Upload &amp; Meds</strong> or click <strong>+ Add Report Note</strong> above.
            </p>
          ) : (
            <div className="share-report-picker">
              {reports.map((rep) => {
                const checked = selectedIds.includes(rep.id);
                const isAttaching = attachingReportId === rep.id;
                return (
                  <label
                    key={rep.id}
                    className={`share-report-option ${checked ? "selected" : ""}`}
                    htmlFor={`share-pick-${rep.id}`}
                  >
                    <input
                      id={`share-pick-${rep.id}`}
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleReportId(rep.id)}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>{rep.title}</div>
                      <div className="muted" style={{ fontSize: "0.76rem" }}>
                        {rep.date || "—"} · {humanizeLabel(rep.type)}
                      </div>
                      <div className="inline-meta" style={{ marginTop: 4 }}>
                        {rep.hasFile ? (
                          <span className="badge badge-ok">
                            {fileTypeLabel(rep.mimeType, rep.originalFilename)} ·{" "}
                            {rep.originalFilename || "Original file"}
                            {rep.fileSizeBytes ? ` (${formatFileSize(rep.fileSizeBytes)})` : ""}
                          </span>
                        ) : (
                          <>
                            <span className="badge badge-warn">Text only</span>
                            {isRealAuth && (
                              <button
                                type="button"
                                className="inline-link-btn"
                                disabled={isAttaching}
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleAttachFileClick(rep);
                                }}
                              >
                                {isAttaching ? "Uploading…" : "Attach Original File"}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          <div className="form-grid-2" style={{ marginTop: 12 }}>
            <label className="field" htmlFor="share-display-name">
              Name Shown to Doctor
              <input
                id="share-display-name"
                type="text"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Meera (first name only)"
              />
            </label>
            <label className="field" htmlFor="share-expiry">
              Link Expiry
              <select
                id="share-expiry"
                value={expiryMinutes}
                onChange={(e) => setExpiryMinutes(Number(e.target.value))}
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="field span-all" htmlFor="share-label">
              Label / Visit Note (optional)
              <input
                id="share-label"
                type="text"
                maxLength={120}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Dr. Sharma – Ortho follow-up"
              />
            </label>
            <label className="check-row span-all" htmlFor="share-include-profile">
              <input
                id="share-include-profile"
                type="checkbox"
                checked={includeBasicProfile}
                onChange={(e) => setIncludeBasicProfile(e.target.checked)}
              />
              <span>Include age, blood group &amp; known conditions (optional)</span>
            </label>
          </div>

          {(() => {
            const textOnlyCount = reports.filter(
              (r) => selectedIds.includes(r.id) && !r.hasFile
            ).length;
            return textOnlyCount > 0 ? (
              <div className="alert alert-warn" style={{ fontSize: "0.76rem", marginTop: 10, marginBottom: 0 }}>
                {textOnlyCount} selected {textOnlyCount === 1 ? "report is" : "reports are"} text-only. Use <strong>Attach Original File</strong> above so the doctor can preview and download the exact image/PDF.
              </div>
            ) : null;
          })()}

          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || selectedIds.length === 0 || !privacyConsent || !isRealAuth}
              onClick={handleCreateShare}
            >
              {busy ? "Generating QR…" : "Generate QR Share Link"}
            </button>
          </div>
          {!privacyConsent && (
            <div className="muted" style={{ fontSize: "0.78rem", margin: "6px 0 0", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span>Storage consent is required before generating a share link.</span>
              {onGrantConsent && (
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => {
                    setErrorMsg("");
                    onGrantConsent();
                  }}
                >
                  Grant Consent Now
                </button>
              )}
            </div>
          )}
        </div>

        {/* RIGHT: ONE-TIME QR DISPLAY */}
        <div className="subpanel share-qr-stage">
          {createdShare && qrDataUrl ? (
            <>
              <div className="share-subhead" style={{ width: "100%" }}>
                <strong>Ready for Doctor to Scan</strong>
                <span className="badge badge-ok">Active</span>
              </div>
              <img
                src={qrDataUrl}
                alt="Scannable QR code for temporary doctor report share"
                className="qr-preview-img"
              />
              <div className="muted" style={{ fontSize: "0.76rem", textAlign: "center" }}>
                Generated locally on your device · Expires {formatDateTime(createdShare.expires_at)}
              </div>
              <input
                type="text"
                readOnly
                aria-label="Temporary share link"
                value={createdShare.shareUrl}
                className="share-url-input"
                onFocus={(e) => e.target.select()}
              />
              <div className="alert alert-info" style={{ fontSize: "0.76rem", margin: 0, width: "100%" }}>
                Shown once for security (only the SHA-256 hash is stored on the server).
              </div>
              <div className="actions" style={{ justifyContent: "center", width: "100%" }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleCopyLink}>
                  {copied ? "✓ Copied" : "Copy Link"}
                </button>
                <a
                  href={createdShare.shareUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary btn-sm"
                >
                  Open Doctor View ↗
                </a>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ color: "#b91c1c" }}
                  onClick={() => handleRevoke(createdShare.share_id)}
                >
                  Revoke Now
                </button>
              </div>
            </>
          ) : (
            <div className="share-qr-placeholder">
              <div className="share-qr-icon" aria-hidden="true">QR</div>
              <strong>2. Doctor Scans Here</strong>
              <p className="muted" style={{ fontSize: "0.82rem", margin: "4px 0 0" }}>
                Select one or more reports on the left, choose an expiry window, and generate a secure one-time QR code.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ACTIVE & PAST SHARES + ACCESS HISTORY */}
      <div style={{ marginTop: 14 }}>
        <div className="share-subhead" style={{ marginBottom: 8 }}>
          <strong>Active &amp; Past Share Links ({shares.length})</strong>
          <button
            type="button"
            className="inline-link-btn"
            onClick={loadShares}
            disabled={sharesLoading}
          >
            {sharesLoading ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        {shares.length === 0 ? (
          <p className="muted" style={{ fontSize: "0.84rem" }}>
            No share links created for {selectedMember.name.split(" ")[0]} yet.
          </p>
        ) : (
          <div className="plan-list">
            {shares.map((s) => {
              const logs = logsByShare[s.share_id] || [];
              const logsOpen = openLogsId === s.share_id;
              return (
                <div className="plan-item" key={s.share_id}>
                  <div className="plan-item-head">
                    <div>
                      <strong>{s.label || `Shared with Doctor (${s.patient_display_name})`}</strong>{" "}
                      <span className="muted" style={{ fontSize: "0.78rem" }}>{s.token_hint}</span>
                    </div>
                    <div className="inline-meta" style={{ marginTop: 0 }}>
                      <span className={`badge ${shareStatusBadge(s.status)}`}>
                        {humanizeLabel(s.status)}
                      </span>
                      <span className="badge badge-info">
                        {s.access_count} {s.access_count === 1 ? "view" : "views"}
                      </span>
                    </div>
                  </div>
                  <div className="muted" style={{ fontSize: "0.78rem", marginTop: 2 }}>
                    {s.record_count} {s.record_count === 1 ? "report" : "reports"}
                    {s.file_count > 0
                      ? ` (${s.file_count} exact ${s.file_count === 1 ? "file" : "files"})`
                      : ""}
                    : {s.record_titles.join(", ")}
                    {s.include_basic_profile ? " · + basic profile" : ""}
                  </div>
                  <div className="muted" style={{ fontSize: "0.76rem", marginTop: 2 }}>
                    Created: {formatDateTime(s.created_at)} ·{" "}
                    {s.status === "revoked"
                      ? `Revoked: ${formatDateTime(s.revoked_at)}`
                      : `Expires: ${formatDateTime(s.expires_at)}`}
                    {s.last_accessed_at ? ` · Last opened: ${formatDateTime(s.last_accessed_at)}` : ""}
                  </div>
                  <div className="inline-meta" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => handleToggleLogs(s.share_id)}
                    >
                      {logsOpen ? "Hide Access History" : `Access History (${s.access_count})`}
                    </button>
                    {s.status === "active" && (
                      <button
                        type="button"
                        className="inline-link-btn danger"
                        onClick={() => handleRevoke(s.share_id)}
                      >
                        Revoke Immediately
                      </button>
                    )}
                  </div>

                  {logsOpen && (
                    <div className="share-logs-box">
                      {logsLoadingId === s.share_id ? (
                        <div className="muted" style={{ fontSize: "0.78rem" }}>Loading access logs…</div>
                      ) : logs.length === 0 ? (
                        <div className="muted" style={{ fontSize: "0.78rem" }}>Not opened yet.</div>
                      ) : (
                        <ul className="share-logs-list">
                          {logs.map((log) => (
                            <li key={log.log_id}>
                              <strong>{formatDateTime(log.accessed_at)}</strong> — {log.viewer_agent}{" "}
                              <span className="muted">(viewer #{log.ip_hash.slice(0, 6)})</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
