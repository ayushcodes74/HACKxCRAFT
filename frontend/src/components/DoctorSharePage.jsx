import React, { useEffect, useState } from "react";
import { apiFetch, humanizeLabel } from "../api/client";
import { fileTypeLabel, formatFileSize } from "../state/healthStore";

function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRemaining(expiresAt, nowMs) {
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return "";
  const diff = target - nowMs;
  if (diff <= 0) return "Expired";
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hrs = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h remaining`;
  if (hrs > 0) return `${hrs}h ${mins}m remaining`;
  if (mins > 0) return `${mins}m remaining`;
  return `${totalSec}s remaining`;
}

export default function DoctorSharePage({ token }) {
  const [status, setStatus] = useState("loading"); // "loading" | "ready" | "error"
  const [share, setShare] = useState(null);
  const [errInfo, setErrInfo] = useState({ code: "", message: "", status: 0 });
  const [expandedIds, setExpandedIds] = useState({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const prevTitle = document.title;
    document.title = "Shared Medical Summary · Arogya (Read-Only)";
    let meta = document.querySelector('meta[name="robots"]');
    let created = false;
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "robots");
      document.head.appendChild(meta);
      created = true;
    }
    const prevRobots = meta.getAttribute("content");
    meta.setAttribute("content", "noindex, nofollow");

    return () => {
      document.title = prevTitle;
      if (created) {
        meta.remove();
      } else if (prevRobots !== null) {
        meta.setAttribute("content", prevRobots);
      } else {
        meta.removeAttribute("content");
      }
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrInfo({ code: "share_not_found", message: "Missing share token.", status: 404 });
      return undefined;
    }
    let cancelled = false;
    setStatus("loading");
    setErrInfo({ code: "", message: "", status: 0 });
    apiFetch(`/api/shares/public/${encodeURIComponent(token)}`, {
      cache: "no-store",
      requireAuth: false,
    })
      .then((res) => {
        if (cancelled) return;
        setShare(res.data);
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setShare(null);
        setStatus("error");
        setErrInfo({
          code: err.code || "",
          message: err.message || "Unable to open this share link.",
          status: err.status || 0,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (status !== "ready" || !share?.expires_at) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [status, share?.expires_at]);

  const remaining = share?.expires_at ? formatRemaining(share.expires_at, nowMs) : "";
  const isExpiredNow = remaining === "Expired";

  return (
    <div className="arogya-app doctor-share-shell">
      <div className="doctor-share-container">
        <header className="doctor-share-header">
          <div>
            <div className="doctor-share-brand">Arogya · Temporary Doctor View</div>
            <h1>Read-Only Shared Medical Summary</h1>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              No doctor login required. Only records explicitly selected by the patient are visible.
            </p>
          </div>
          {status === "ready" && !isExpiredNow && (
            <div className="doctor-share-actions no-print">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => window.print()}
              >
                Print / Save PDF
              </button>
            </div>
          )}
        </header>

        {status === "loading" && (
          <section className="card doctor-share-card">
            <p className="muted" style={{ margin: 0 }}>Verifying temporary share link securely…</p>
          </section>
        )}

        {status === "error" && (
          <section className="card doctor-share-card">
            <span className="badge badge-err">
              {errInfo.status === 410
                ? errInfo.code === "share_revoked"
                  ? "Link Revoked"
                  : "Link Expired"
                : errInfo.status === 429
                ? "Rate Limited"
                : "Unavailable"}
            </span>
            <h2 style={{ marginTop: 10, fontSize: "1.15rem" }}>
              {errInfo.status === 410 && /revoked/i.test(errInfo.message)
                ? "This share link was revoked by the patient"
                : errInfo.status === 410
                ? "This temporary share link has expired"
                : errInfo.status === 429
                ? "Too many attempts — please wait briefly"
                : "Share link not found or invalid"}
            </h2>
            <p className="muted" style={{ marginBottom: 0 }}>
              {errInfo.message} Ask the patient to generate a fresh QR share link if you still need access.
            </p>
          </section>
        )}

        {status === "ready" && share && isExpiredNow && (
          <section className="card doctor-share-card">
            <span className="badge badge-err">Link Expired</span>
            <h2 style={{ marginTop: 10, fontSize: "1.15rem" }}>This temporary share link has expired</h2>
            <p className="muted" style={{ marginBottom: 0 }}>
              Access ended at {formatDateTime(share.expires_at)}. Please ask the patient to generate a new QR code.
            </p>
          </section>
        )}

        {status === "ready" && share && !isExpiredNow && (
          <>
            <section className="card doctor-share-card">
              <div className="doctor-share-meta-row">
                <div>
                  <div className="muted" style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    Patient
                  </div>
                  <div style={{ fontSize: "1.2rem", fontWeight: 800, marginTop: 2 }}>
                    {share.patient_display_name}
                  </div>
                  {share.label && (
                    <div className="muted" style={{ fontSize: "0.86rem", marginTop: 2 }}>
                      Note: {share.label}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: "right" }}>
                  <span className="badge badge-ok">{remaining || "Active"}</span>
                  <div className="muted" style={{ fontSize: "0.78rem", marginTop: 4 }}>
                    Expires: {formatDateTime(share.expires_at)}
                  </div>
                  <div className="muted" style={{ fontSize: "0.75rem" }}>
                    Shared: {formatDateTime(share.created_at)}
                  </div>
                </div>
              </div>

              {share.basic_profile && (
                <div className="doctor-share-profile">
                  <div className="inline-meta" style={{ marginTop: 0 }}>
                    {share.basic_profile.age !== null && share.basic_profile.age !== undefined && (
                      <span className="badge">Age: {share.basic_profile.age}</span>
                    )}
                    {share.basic_profile.blood_group && (
                      <span className="badge badge-info">Blood Group: {share.basic_profile.blood_group}</span>
                    )}
                  </div>
                  {share.basic_profile.known_conditions && (
                    <div style={{ marginTop: 6, fontSize: "0.88rem" }}>
                      <strong>Known Conditions:</strong> {share.basic_profile.known_conditions}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="card doctor-share-card">
              <div className="card-header" style={{ marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
                  Selected Medical Records ({share.records.length})
                </h2>
                <span className="badge badge-info">Read-Only</span>
              </div>

              <div className="plan-list">
                {share.records.map((rec) => {
                  const isOpen = Boolean(expandedIds[rec.id]);
                  return (
                    <article className="plan-item" key={rec.id}>
                      <div className="plan-item-head">
                        <strong style={{ fontSize: "0.96rem" }}>{rec.title}</strong>
                        <div className="inline-meta" style={{ marginTop: 0 }}>
                          <span className="badge">{humanizeLabel(rec.type)}</span>
                          {rec.date && <span className="badge">{rec.date}</span>}
                        </div>
                      </div>
                      {rec.source && (
                        <div className="muted" style={{ fontSize: "0.8rem" }}>
                          Source: {rec.source}
                        </div>
                      )}
                      {rec.summary && (
                        <p style={{ margin: "6px 0 0", fontSize: "0.9rem", lineHeight: 1.45 }}>
                          {rec.summary}
                        </p>
                      )}
                      {rec.has_file && rec.file_url ? (
                        <div className="doctor-share-file-box">
                          <div className="doctor-share-file-head">
                            <div className="doctor-share-file-meta">
                              <span className="badge badge-ok">
                                {fileTypeLabel(rec.mime_type, rec.original_filename)}
                              </span>
                              <strong style={{ fontSize: "0.86rem", wordBreak: "break-word" }}>
                                {rec.original_filename || rec.title}
                              </strong>
                              {rec.file_size_bytes ? (
                                <span className="muted" style={{ fontSize: "0.78rem" }}>
                                  ({formatFileSize(rec.file_size_bytes)})
                                </span>
                              ) : null}
                            </div>
                            <div className="doctor-share-file-actions no-print">
                              <a
                                href={rec.file_url}
                                target="_blank"
                                rel="noreferrer"
                                referrerPolicy="no-referrer"
                                className="btn btn-secondary btn-sm"
                              >
                                Open Full File ↗
                              </a>
                              <a
                                href={`${rec.file_url}?download=true`}
                                referrerPolicy="no-referrer"
                                className="btn btn-primary btn-sm"
                              >
                                Download Original
                              </a>
                            </div>
                          </div>
                          {String(rec.mime_type || "").startsWith("image/") ? (
                            <a
                              href={rec.file_url}
                              target="_blank"
                              rel="noreferrer"
                              referrerPolicy="no-referrer"
                              className="doctor-share-img-link"
                              title="Open full-resolution image"
                            >
                              <img
                                src={rec.file_url}
                                alt={rec.original_filename || rec.title}
                                className="doctor-share-file-img"
                                referrerPolicy="no-referrer"
                              />
                            </a>
                          ) : String(rec.mime_type || "") === "application/pdf" ? (
                            <>
                              <iframe
                                src={rec.file_url}
                                title={rec.original_filename || rec.title}
                                className="doctor-share-pdf-frame no-print"
                                referrerPolicy="no-referrer"
                              />
                              <div className="muted no-print" style={{ fontSize: "0.74rem", marginTop: 4 }}>
                                On mobile browsers, tap <strong>Open Full File ↗</strong> or <strong>Download Original</strong> to view all PDF pages.
                              </div>
                            </>
                          ) : null}
                        </div>
                      ) : (
                        <div className="muted" style={{ fontSize: "0.78rem", marginTop: 6 }}>
                          No original file attached — text summary only.
                        </div>
                      )}
                      {rec.raw_text && (
                        <div style={{ marginTop: 8 }}>
                          <button
                            type="button"
                            className="inline-link-btn no-print"
                            onClick={() =>
                              setExpandedIds((prev) => ({ ...prev, [rec.id]: !prev[rec.id] }))
                            }
                          >
                            {isOpen ? "Hide extracted text" : "Show extracted text"}
                          </button>
                          <pre
                            className={`doctor-share-raw ${isOpen ? "open" : ""}`}
                          >
                            {rec.raw_text}
                          </pre>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>

            <footer className="doctor-share-footer">
              <p className="disclaimer" style={{ margin: 0 }}>
                {share.disclaimer} This open event has been logged in the patient&apos;s access history.
              </p>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
