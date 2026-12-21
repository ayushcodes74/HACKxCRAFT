import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  apiFetch,
  buildMapsUrl,
  formatInr,
  formatPercent,
  humanizeLabel,
  sanitizeTelHref,
} from "../api/client";

export default function MedicinesOcrPage({
  coords,
  selectedMember,
  isRealAuth = false,
  privacyConsent = false,
  onRequireSignIn,
  onSyncOcrToMember,
  onNavigateTab,
}) {
  const canUseOcr = isRealAuth;
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const cameraOpenRef = useRef(false);
  const [syncedNotice, setSyncedNotice] = useState(null);
  const [savingRecord, setSavingRecord] = useState(false);

  // Camera capture state (desktop webcam + mobile rear/front camera)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [facingMode, setFacingMode] = useState("environment");
  const [previewUrl, setPreviewUrl] = useState("");
  cameraOpenRef.current = cameraOpen;

  // Medicine search
  const [medQuery, setMedQuery] = useState("Crocin");
  const [medResults, setMedResults] = useState([]);
  const [medLoading, setMedLoading] = useState(false);
  const [medError, setMedError] = useState("");

  // Jan Aushadhi stores
  const [stores, setStores] = useState([]);
  const [storesLoading, setStoresLoading] = useState(false);
  const [storesError, setStoresError] = useState("");

  // OCR analyzer
  const [recordType, setRecordType] = useState("prescription");
  const [ocrLang, setOcrLang] = useState("en");
  const [allowCloudVision, setAllowCloudVision] = useState(false);
  const [allowCloudAi, setAllowCloudAi] = useState(false);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrError, setOcrError] = useState("");
  const [ocrResult, setOcrResult] = useState(null);
  const [selectedMedIds, setSelectedMedIds] = useState([]);
  const [selectedLabKeys, setSelectedLabKeys] = useState([]);
  const [reviewNotes, setReviewNotes] = useState("");

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const closeCamera = useCallback(() => {
    cameraOpenRef.current = false;
    stopCameraStream();
    setCameraOpen(false);
    setCameraError("");
  }, [stopCameraStream]);

  const startCamera = useCallback(
    async (mode = "environment") => {
      stopCameraStream();
      setCameraError("");
      setCameraReady(false);
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraError(
          "Live camera preview is unavailable in this browser or non-HTTPS context. Use 'Open Device Camera' below instead."
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (!cameraOpenRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      } catch (err) {
        const name = err?.name || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError(
            "Camera permission was blocked. Allow camera access in your browser address bar, or use 'Open Device Camera' below."
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError(
            "No camera was detected on this device. You can upload an image/PDF or use 'Open Device Camera'."
          );
        } else {
          setCameraError(
            `Could not start live camera (${err?.message || "unknown error"}). Try 'Open Device Camera' below.`
          );
        }
      }
    },
    [stopCameraStream]
  );

  const openCamera = () => {
    if (!canUseOcr) {
      onRequireSignIn?.("Sign in to capture and analyze medical documents");
      return;
    }
    cameraOpenRef.current = true;
    setCameraOpen(true);
    startCamera(facingMode);
  };

  const handleSwitchCamera = () => {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    if (cameraOpen) startCamera(next);
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError("Camera frame is not ready yet. Wait a second and try again.");
      return;
    }
    const maxSide = 1920;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setCameraError("Could not capture frame from camera.");
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Failed to encode captured photo. Please try again.");
          return;
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const captured = new File([blob], `camera-scan-${stamp}.jpg`, {
          type: "image/jpeg",
        });
        setFile(captured);
        setOcrResult(null);
        setOcrError("");
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (cameraInputRef.current) cameraInputRef.current.value = "";
        closeCamera();
      },
      "image/jpeg",
      0.92
    );
  };

  useEffect(() => {
    if (!cameraOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") closeCamera();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cameraOpen, closeCamera]);

  useEffect(() => () => stopCameraStream(), [stopCameraStream]);

  useEffect(() => {
    if (!file || !String(file.type || "").startsWith("image/")) {
      setPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const handleMedSearch = async (e) => {
    e.preventDefault();
    if (!medQuery.trim()) return;
    setMedLoading(true);
    setMedError("");
    try {
      const res = await apiFetch(
        `/api/medicines/search?q=${encodeURIComponent(medQuery.trim())}`
      );
      setMedResults(res.data || []);
    } catch (err) {
      setMedError(err.message);
    } finally {
      setMedLoading(false);
    }
  };

  const handleLoadStores = async () => {
    setStoresLoading(true);
    setStoresError("");
    try {
      const p = new URLSearchParams({ limit: "20" });
      if (coords.enabled && coords.lat !== "" && coords.lng !== "") {
        p.set("lat", coords.lat);
        p.set("lng", coords.lng);
      }
      const res = await apiFetch(`/api/medicines/jan-aushadhi/stores?${p.toString()}`);
      setStores(res.data || []);
    } catch (err) {
      setStoresError(err.message);
    } finally {
      setStoresLoading(false);
    }
  };

  const handleOcrSubmit = async (e) => {
    e.preventDefault();
    if (!canUseOcr) {
      onRequireSignIn?.("Sign in to upload and analyze medical documents");
      return;
    }
    if (!file) {
      setOcrError("Please select a PNG, JPG, WebP, or PDF prescription, lab report, or bill.");
      return;
    }
    setOcrLoading(true);
    setOcrError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("record_type", recordType);
      fd.append("lang", ocrLang);
      fd.append("allow_cloud_vision", allowCloudVision ? "true" : "false");
      fd.append("allow_cloud_ai", allowCloudAi ? "true" : "false");
      if (coords.enabled && coords.lat !== "" && coords.lng !== "") {
        fd.append("lat", coords.lat);
        fd.append("lng", coords.lng);
      }
      const res = await apiFetch("/api/ai/records/analyze", {
        method: "POST",
        body: fd,
      });
      const data = res.data;
      setOcrResult(data);
      setSelectedMedIds(
        (data?.jan_aushadhi?.matches || [])
          .filter((m) => m.strength_confirmed !== false)
          .map((m, idx) => m.med_id || String(idx))
      );
      setSelectedLabKeys((data?.lab_savings?.matches || []).map((t, idx) => `${t.recommended_lab_id || "lab"}-${t.test_name || idx}`));
      setReviewNotes(data?.raw_text || "");
    } catch (err) {
      setOcrError(err.message);
    } finally {
      setOcrLoading(false);
    }
  };

  const onDropFile = (e) => {
    e.preventDefault();
    setDragging(false);
    if (!canUseOcr) {
      onRequireSignIn?.("Sign in to upload and analyze medical documents");
      return;
    }
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      setFile(dropped);
      setOcrError("");
    }
  };

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-header">
          <div>
            <h2>Jan Aushadhi Medicine &amp; Store Finder</h2>
            <p className="muted">
              Match branded medicines to generic Jan Aushadhi salts and view indicative retail savings.
            </p>
          </div>
        </div>

        <form onSubmit={handleMedSearch}>
          <div className="form-grid">
            <label className="field span-all" htmlFor="med-query">
              Brand, Salt, or Jan Aushadhi Code
              <input
                id="med-query"
                name="med_query"
                type="text"
                value={medQuery}
                onChange={(e) => setMedQuery(e.target.value)}
                placeholder="e.g. Crocin, Paracetamol, Metformin"
              />
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={medLoading}>
              {medLoading ? "Searching..." : "Search Medicines"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleLoadStores}
              disabled={storesLoading}
            >
              {storesLoading ? "Loading Stores..." : "Load Jan Aushadhi Kendras"}
            </button>
          </div>
        </form>

        {medError && <div className="alert alert-err" style={{ marginTop: 12 }}>{medError}</div>}

        {medResults.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <p className="mobile-scroll-hint">Swipe table horizontally to compare prices →</p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Generic Salt</th>
                    <th>Common Brands</th>
                    <th>Jan Aushadhi</th>
                    <th>Retail Avg</th>
                    <th>Savings</th>
                  </tr>
                </thead>
                <tbody>
                  {medResults.map((m) => (
                    <tr key={m.med_id}>
                      <td>
                        <strong>{m.generic_salt}</strong>
                        <div className="inline-meta muted">
                          <span>{humanizeLabel(m.dosage_form)} · {m.pack_size || "—"}</span>
                          <span className="badge">Match: {humanizeLabel(m.match_confidence)}</span>
                        </div>
                      </td>
                      <td>{(m.common_brands || []).join(", ") || "—"}</td>
                      <td className="nowrap"><strong>{formatInr(m.jan_aushadhi_price_inr)}</strong></td>
                      <td className="nowrap">{formatInr(m.avg_retail_brand_price_inr)}</td>
                      <td className="nowrap">
                        {m.savings_inr != null ? (
                          <span className="badge badge-ok">
                            Save {formatInr(m.savings_inr)} ({formatPercent(m.savings_percent)})
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {storesError && <div className="alert alert-err" style={{ marginTop: 12 }}>{storesError}</div>}

        {stores.length > 0 && (
          <div style={{ marginTop: 18 }}>
            <h3 style={{ fontSize: "0.94rem", marginBottom: 8 }}>
              Nearby Jan Aushadhi Kendras ({stores.length})
            </h3>
            <p className="mobile-scroll-hint">Swipe table horizontally to see distance →</p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Kendra Name</th>
                    <th>Phone</th>
                    <th>Hours</th>
                    <th>Distance</th>
                  </tr>
                </thead>
                <tbody>
                  {stores.map((s) => {
                    const tel = sanitizeTelHref(s.phone);
                    const maps = buildMapsUrl(s.latitude, s.longitude);
                    return (
                      <tr key={s.store_id}>
                        <td>
                          <strong>{s.kendra_name}</strong>
                          <div className="muted">{s.address}</div>
                          {maps && (
                            <div className="meta-links">
                              <a className="map-link" href={maps} target="_blank" rel="noreferrer">
                                Directions ↗
                              </a>
                            </div>
                          )}
                        </td>
                        <td className="nowrap">
                          {tel ? (
                            <a className="contact-link" href={tel}>
                              {s.phone}
                            </a>
                          ) : (
                            s.phone || "—"
                          )}
                        </td>
                        <td className="nowrap">{s.operating_hours || "—"}</td>
                        <td className="nowrap">{s.distance_km != null ? `${s.distance_km} km` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2>Prescription, Lab Report &amp; Bill OCR</h2>
            <p className="muted">
              Uploads your file to the Arogya backend for local RapidOCR extraction (no external cloud AI/vision APIs run unless you opt in below).
            </p>
          </div>
        </div>

        {!canUseOcr && (
          <div className="signin-inline-bar">
            <div>
              <strong>Sign in to upload medical documents</strong>
              <div className="muted" style={{ fontSize: "0.78rem" }}>
                Jan Aushadhi medicine &amp; store search on the left stays free to browse without signing in.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-lime btn-sm"
              onClick={() =>
                onRequireSignIn?.("Sign in to upload and analyze medical documents")
              }
            >
              Sign In
            </button>
          </div>
        )}

        <form onSubmit={handleOcrSubmit}>
          <div className="form-grid-2">
            <label className="field" htmlFor="ocr-type">
              Document Type
              <select
                id="ocr-type"
                name="record_type"
                value={recordType}
                onChange={(e) => setRecordType(e.target.value)}
              >
                <option value="prescription">Prescription</option>
                <option value="lab_report">Lab Report</option>
                <option value="bill">Hospital / Pharmacy Bill</option>
              </select>
            </label>
            <label className="field" htmlFor="ocr-lang">
              Summary Language
              <select
                id="ocr-lang"
                name="ocr_lang"
                value={ocrLang}
                onChange={(e) => setOcrLang(e.target.value)}
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
              </select>
            </label>

            <div className="span-all">
              <div
                className={`dropzone ${dragging ? "dragging" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!canUseOcr) {
                    onRequireSignIn?.("Sign in to upload and analyze medical documents");
                    return;
                  }
                  fileInputRef.current?.click();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (!canUseOcr) {
                      onRequireSignIn?.("Sign in to upload and analyze medical documents");
                      return;
                    }
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDropFile}
              >
                <input
                  ref={fileInputRef}
                  id="ocr-file"
                  name="ocr_file"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    setFile(e.target.files?.[0] || null);
                    setOcrResult(null);
                    setOcrError("");
                  }}
                />
                <input
                  ref={cameraInputRef}
                  id="ocr-camera-file"
                  name="ocr_camera_file"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const captured = e.target.files?.[0] || null;
                    if (captured) {
                      setFile(captured);
                      setOcrResult(null);
                      setOcrError("");
                      closeCamera();
                    }
                  }}
                />
                <div className="dropzone-title">
                  {file ? `Selected: ${file.name}` : "Click or drop a prescription, lab report, or bill"}
                </div>
                <div className="dropzone-sub">
                  {file
                    ? `${(file.size / 1024).toFixed(1)} KB · Click to choose another file`
                    : "Supports PNG, JPG, WebP, or PDF (max 5 MB)"}
                </div>
              </div>

              <div className="ocr-capture-bar">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={openCamera}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                    <circle cx="12" cy="13" r="3" />
                  </svg>
                  <span>Take Photo (Camera)</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    if (!canUseOcr) {
                      onRequireSignIn?.("Sign in to capture and analyze medical documents");
                      return;
                    }
                    cameraInputRef.current?.click();
                  }}
                >
                  <span>Upload / Snap on Phone</span>
                </button>
              </div>

              {previewUrl && (
                <div className="ocr-preview-card">
                  <img
                    src={previewUrl}
                    alt={`Preview of ${file?.name || "selected medical document"}`}
                    className="ocr-preview-img"
                  />
                  <div className="ocr-preview-meta">
                    <div className="ocr-preview-name">{file?.name}</div>
                    <div className="muted" style={{ fontSize: "0.76rem" }}>
                      {file ? `${(file.size / 1024).toFixed(1)} KB` : ""} · Check text clarity and orientation before analyzing.
                    </div>
                    <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={openCamera}
                      >
                        Retake Photo
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setFile(null);
                          setOcrResult(null);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                          if (cameraInputRef.current) cameraInputRef.current.value = "";
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <label className="check-row span-all" htmlFor="ocr-cloud-vision">
              <input
                id="ocr-cloud-vision"
                name="allow_cloud_vision"
                type="checkbox"
                checked={allowCloudVision}
                onChange={(e) => setAllowCloudVision(e.target.checked)}
              />
              <span>Opt-in cloud vision fallback (sends image to Gemini/OpenRouter if scan is blurry/handwritten)</span>
            </label>
            <label className="check-row span-all" htmlFor="ocr-cloud-ai">
              <input
                id="ocr-cloud-ai"
                name="allow_cloud_ai"
                type="checkbox"
                checked={allowCloudAi}
                onChange={(e) => setAllowCloudAi(e.target.checked)}
              />
              <span>Opt-in cloud AI summary (sends extracted lab text to Groq/OpenRouter for rephrased bullets)</span>
            </label>
          </div>

          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={ocrLoading}>
              {ocrLoading
                ? "Running OCR..."
                : canUseOcr
                ? "Analyze Document"
                : "Sign In to Analyze Document"}
            </button>
            {file && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setFile(null);
                  setOcrResult(null);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                  if (cameraInputRef.current) cameraInputRef.current.value = "";
                }}
              >
                Clear File
              </button>
            )}
          </div>
        </form>

        {ocrError && <div className="alert alert-err" style={{ marginTop: 12 }}>{ocrError}</div>}

        {!ocrResult && !ocrError && (
          <div className="empty-guide">
            <strong>What this extracts:</strong>
            <ul>
              <li>Branded medicine names mapped to Jan Aushadhi generic equivalents &amp; savings.</li>
              <li>Prescribed lab tests compared against nearby independent Bhopal lab prices.</li>
              <li>Lab report marker summary (EN / HI) or bill overcharge audit flags.</li>
            </ul>
          </div>
        )}

        {ocrResult && (
          <div style={{ marginTop: 16 }}>
            {(ocrResult.low_quality_warning || ocrResult.ocr_engine_used === "ocr_unavailable" || (ocrResult.warnings && ocrResult.warnings.length > 0)) && (
              <div className="alert alert-warn" style={{ marginBottom: 12 }}>
                <strong>OCR Uncertainty / Review Notice:</strong>{" "}
                {ocrResult.warnings?.[0] || "Please review and edit the extracted medicine and test details below before saving."}
                {ocrResult.ocr_avg_confidence != null && ` (Avg OCR confidence: ${(ocrResult.ocr_avg_confidence * 100).toFixed(0)}%)`}
              </div>
            )}

            <div className="stat-row-3">
              <div className="stat-box">
                <div className="label">OCR Engine</div>
                <div className="value">{humanizeLabel(ocrResult.ocr_engine_used || "rapidocr")}</div>
              </div>
              <div className="stat-box">
                <div className="label">Selected Meds</div>
                <div className="value">{selectedMedIds.length} / {ocrResult.jan_aushadhi?.matches?.length ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="label">Selected Savings</div>
                <div className="value">
                  {(() => {
                    const medSav = (ocrResult.jan_aushadhi?.matches || [])
                      .filter((m, idx) => selectedMedIds.includes(m.med_id || String(idx)))
                      .reduce((s, m) => s + Number(m.savings_inr || 0), 0);
                    const labSav = (ocrResult.lab_savings?.matches || [])
                      .filter((t, idx) => selectedLabKeys.includes(`${t.recommended_lab_id || "lab"}-${t.test_name || idx}`))
                      .reduce((s, t) => s + Number(t.savings_inr || 0), 0);
                    return formatInr(medSav + labSav);
                  })()}
                </div>
              </div>
            </div>

            {ocrResult.jan_aushadhi?.matches?.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <h3 style={{ fontSize: "0.9rem", marginBottom: 4 }}>Jan Aushadhi Matches (Select to include in plan)</h3>
                <p className="muted" style={{ fontSize: "0.78rem", marginBottom: 6 }}>
                  Source: <code>medicines_jan_aushadhi.csv</code> — Confirm salt &amp; strength with a pharmacist or doctor before switching. Live store stock is not checked online.
                </p>
                {ocrResult.jan_aushadhi.matches.some((m) => m.strength_confirmed === false) && (
                  <div className="alert alert-warn" style={{ marginBottom: 8, padding: "8px 10px", fontSize: "0.8rem" }}>
                    <strong>Confirm exact strength:</strong> Strength (mg/ml) wasn&apos;t clearly visible on this scan. Multiple catalog options are shown unchecked below — tick the exact strength prescribed by your doctor.
                  </div>
                )}
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Use</th>
                        <th>Medicine / Salt</th>
                        <th>Jan Aushadhi Rate</th>
                        <th>Retail Avg</th>
                        <th>Savings</th>
                        <th>Availability</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ocrResult.jan_aushadhi.matches.map((m, idx) => {
                        const key = m.med_id || String(idx);
                        const checked = selectedMedIds.includes(key);
                        const needsStrength = m.strength_confirmed === false;
                        return (
                        <tr key={key}>
                          <td>
                            <input
                              type="checkbox"
                              checked={checked}
                              aria-label={`Select ${m.matched_term || m.generic_salt}`}
                              onChange={(e) => {
                                setSelectedMedIds((prev) =>
                                  e.target.checked ? [...prev, key] : prev.filter((id) => id !== key)
                                );
                              }}
                            />
                          </td>
                          <td>
                            <strong>{m.generic_salt}</strong>
                            <div className="inline-meta" style={{ marginTop: 3 }}>
                              <span className="muted" style={{ fontSize: "0.76rem" }}>
                                {humanizeLabel(m.dosage_form)} · {m.pack_size || "—"}
                                {m.matched_term ? ` · OCR: ${m.matched_term}` : ""}
                              </span>
                              <span className={`badge ${needsStrength ? "badge-warn" : "badge-ok"}`}>
                                {needsStrength ? "Confirm strength" : humanizeLabel(m.match_confidence || "candidate")}
                              </span>
                            </div>
                          </td>
                          <td className="nowrap"><strong>{formatInr(m.jan_aushadhi_price_inr)}</strong></td>
                          <td className="nowrap">{formatInr(m.avg_retail_brand_price_inr)}</td>
                          <td className="nowrap">
                            {m.savings_inr != null ? (
                              <span className="badge badge-ok">Save {formatInr(m.savings_inr)}</span>
                            ) : "—"}
                          </td>
                          <td className="nowrap">
                            <span className="badge badge-info">
                              {m.jan_aushadhi_code ? `JA #${m.jan_aushadhi_code}` : "Catalog listed"}
                            </span>
                            <div className="muted" style={{ fontSize: "0.7rem", marginTop: 2 }}>
                              Call Kendra for stock
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {Array.isArray(ocrResult.nearest_jan_aushadhi_stores) &&
                  ocrResult.nearest_jan_aushadhi_stores.length > 0 && (
                    <div className="subpanel" style={{ marginTop: 10, padding: "10px 12px" }}>
                      <div style={{ fontSize: "0.84rem", fontWeight: 700, marginBottom: 6 }}>
                        Nearest Jan Aushadhi Kendras (Confirm live stock &amp; rate by phone)
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {ocrResult.nearest_jan_aushadhi_stores.map((s) => {
                          const tel = sanitizeTelHref(s.phone);
                          const maps = buildMapsUrl(s.latitude, s.longitude);
                          return (
                            <div
                              key={s.store_id}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "flex-start",
                                flexWrap: "wrap",
                                gap: 8,
                                fontSize: "0.79rem",
                                paddingBottom: 6,
                                borderBottom: "1px dashed var(--border)",
                              }}
                            >
                              <div style={{ minWidth: 0, flex: "1 1 200px" }}>
                                <strong>{s.kendra_name}</strong>
                                {s.distance_km != null && (
                                  <span className="badge" style={{ marginLeft: 6 }}>{s.distance_km} km</span>
                                )}
                                <div className="muted">{s.address}</div>
                                {s.operating_hours && (
                                  <div className="muted">Hours: {s.operating_hours}</div>
                                )}
                              </div>
                              <div className="meta-links" style={{ marginTop: 0 }}>
                                {tel && (
                                  <a className="contact-link" href={tel}>
                                    {s.phone}
                                  </a>
                                )}
                                {maps && (
                                  <a className="map-link" href={maps} target="_blank" rel="noreferrer">
                                    Directions ↗
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
              </div>
            )}

            {ocrResult.lab_savings?.matches?.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <h3 style={{ fontSize: "0.9rem", marginBottom: 4 }}>Independent Lab Savings (Select to include in plan)</h3>
                <p className="muted" style={{ fontSize: "0.78rem", marginBottom: 6 }}>
                  Source: <code>lab_test_prices.csv</code>
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Use</th>
                        <th>Test</th>
                        <th>Lab Price</th>
                        <th>Hospital Avg</th>
                        <th>Savings</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ocrResult.lab_savings.matches.map((t, idx) => {
                        const key = `${t.recommended_lab_id || "lab"}-${t.test_name || idx}`;
                        const checked = selectedLabKeys.includes(key);
                        return (
                        <tr key={key}>
                          <td>
                            <input
                              type="checkbox"
                              checked={checked}
                              aria-label={`Select ${t.test_name}`}
                              onChange={(e) => {
                                setSelectedLabKeys((prev) =>
                                  e.target.checked ? [...prev, key] : prev.filter((id) => id !== key)
                                );
                              }}
                            />
                          </td>
                          <td>
                            <strong>{t.test_name}</strong>
                            {t.recommended_lab_name && (
                              <div className="muted">
                                {t.recommended_lab_name}
                                {t.distance_km != null ? ` · ${t.distance_km} km` : ""}
                              </div>
                            )}
                          </td>
                          <td className="nowrap">{formatInr(t.lab_price_inr)}</td>
                          <td className="nowrap">{formatInr(t.avg_hospital_price_inr)}</td>
                          <td className="nowrap">
                            {t.savings_inr != null ? (
                              <span className="badge badge-ok">Save {formatInr(t.savings_inr)}</span>
                            ) : "—"}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {ocrResult.lab_savings?.mentioned_tests_not_in_catalog?.length > 0 && (
              <div className="alert alert-info" style={{ marginTop: 12 }}>
                <strong>Recommended test(s) spotted (not in Bhopal demo price table):</strong>{" "}
                {ocrResult.lab_savings.mentioned_tests_not_in_catalog.join(", ")}. Confirm current rates at a nearby imaging/diagnostic lab.
              </div>
            )}

            {ocrResult.report_summary?.summary_bullets?.length > 0 && (
              <div className="alert alert-info" style={{ marginTop: 12 }}>
                <strong>Report Summary:</strong>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {ocrResult.report_summary.summary_bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            {ocrResult.bill_overcharge_audit?.alert_count > 0 && (
              <div className="alert alert-warn" style={{ marginTop: 12 }}>
                <strong>
                  Bill Audit: {ocrResult.bill_overcharge_audit.alert_count} line item(s) above benchmark
                  {ocrResult.bill_overcharge_audit.total_potential_savings_inr
                    ? ` (possible saving ${formatInr(ocrResult.bill_overcharge_audit.total_potential_savings_inr)})`
                    : ""}
                </strong>
                {Array.isArray(ocrResult.bill_overcharge_audit.alerts) &&
                  ocrResult.bill_overcharge_audit.alerts.length > 0 && (
                    <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                      {ocrResult.bill_overcharge_audit.alerts.map((al, i) => (
                        <li key={`${al.item_name}-${i}`}>
                          <strong>{al.item_name}:</strong> {al.explanation}
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            )}

            {ocrResult.raw_text !== undefined && (
              <div style={{ marginTop: 12 }}>
                <label className="field" htmlFor="ocr-review-notes">
                  Review / Correct Extracted Text
                  <textarea
                    id="ocr-review-notes"
                    rows={4}
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    style={{ width: "100%", fontFamily: "monospace", fontSize: "0.8rem" }}
                  />
                </label>
              </div>
            )}

            {selectedMember && (
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingRecord}
                  onClick={async () => {
                    const filteredMeds = (ocrResult.jan_aushadhi?.matches || []).filter((m, idx) =>
                      selectedMedIds.includes(m.med_id || String(idx))
                    );
                    const filteredLabs = (ocrResult.lab_savings?.matches || []).filter((t, idx) =>
                      selectedLabKeys.includes(`${t.recommended_lab_id || "lab"}-${t.test_name || idx}`)
                    );
                    const addMeds = filteredMeds.reduce((s, m) => s + Number(m.jan_aushadhi_price_inr || 0), 0);
                    const medSavings = filteredMeds.reduce((s, m) => s + Number(m.savings_inr || 0), 0);
                    const addDiag = filteredLabs.reduce((s, t) => s + Number(t.lab_price_inr || 0), 0);
                    const labSavings = filteredLabs.reduce((s, t) => s + Number(t.savings_inr || 0), 0);
                    const filteredResult = {
                      ...ocrResult,
                      raw_text: reviewNotes,
                      jan_aushadhi: {
                        ...ocrResult.jan_aushadhi,
                        matches: filteredMeds,
                        total_jan_aushadhi_inr: addMeds,
                        total_savings_inr: medSavings,
                      },
                      lab_savings: {
                        ...ocrResult.lab_savings,
                        matches: filteredLabs,
                        total_lab_price_inr: addDiag,
                        total_savings_inr: labSavings,
                      },
                      plan_cost_delta: {
                        ...(ocrResult.plan_cost_delta || {}),
                        add_medicines_inr: addMeds,
                        add_diagnostics_inr: addDiag,
                        estimated_total_savings_inr: Math.round((medSavings + labSavings) * 100) / 100,
                      },
                    };
                    setOcrError("");
                    setSavingRecord(true);
                    try {
                      const res = await onSyncOcrToMember(
                        selectedMember.id,
                        filteredResult,
                        file?.name || "Scanned Document",
                        file
                      );
                      if (res === false || res?.ok === false) {
                        setOcrError(
                          res?.error ||
                            "Storage consent is revoked. Grant storage consent in Family & Plans before syncing."
                        );
                        return;
                      }
                      setSyncedNotice({ hasFile: Boolean(res?.hasFile) });
                      setTimeout(() => setSyncedNotice(null), 3000);
                    } finally {
                      setSavingRecord(false);
                    }
                  }}
                >
                  {savingRecord
                    ? "Saving File & Updating Plan..."
                    : syncedNotice
                    ? syncedNotice.hasFile
                      ? "✓ Saved Original File & Plan"
                      : "✓ Saved to Records & Plan Updated"
                    : isRealAuth && file
                    ? `Save Original File to ${selectedMember.name.split(" ")[0]}'s Vault`
                    : `Save to ${selectedMember.name.split(" ")[0]}'s Records & Update Plan`}
                </button>
                {!privacyConsent && (
                  <span className="badge badge-warn">Grant storage consent in Family &amp; Plans first</span>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onNavigateTab("plans")}
                >
                  View Updated Plan →
                </button>
              </div>
            )}

            {ocrResult.myth_check?.flagged && (
              <div className="alert alert-err" style={{ marginTop: 12 }}>
                <strong>Health Safety / Myth Warning:</strong>{" "}
                {(ocrResult.myth_check.flags || []).map((f) => f.warning).join(" ")}{" "}
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => onNavigateTab?.("guard")}
                >
                  Open Safety &amp; Bill Guard →
                </button>
              </div>
            )}

            {ocrResult.disclaimer && (
              <p className="disclaimer">{ocrResult.disclaimer}</p>
            )}
          </div>
        )}
      </section>

      {cameraOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Capture medical document photo"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCamera();
          }}
        >
          <div className="modal-card camera-modal-card">
            <div className="card-header" style={{ marginBottom: 10 }}>
              <div>
                <h2 style={{ fontSize: "1.05rem", margin: 0 }}>Capture Document Photo</h2>
                <p className="muted" style={{ fontSize: "0.78rem", margin: "2px 0 0" }}>
                  Hold the prescription, lab report, or bill flat in bright light. Avoid glare.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={closeCamera}
                aria-label="Close camera"
              >
                Close
              </button>
            </div>

            {cameraError ? (
              <div className="alert alert-warn" style={{ marginBottom: 12 }}>
                <div>{cameraError}</div>
                <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    Open Device Camera
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => startCamera(facingMode)}
                  >
                    Retry Live Preview
                  </button>
                </div>
              </div>
            ) : (
              <div className="camera-stage">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="camera-video"
                />
                <div className="camera-guide-frame" aria-hidden="true" />
                {!cameraReady && (
                  <div className="camera-loading-overlay">Starting camera…</div>
                )}
              </div>
            )}

            <div className="camera-controls">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleSwitchCamera}
              >
                Switch Camera ({facingMode === "environment" ? "Back" : "Front"})
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!cameraReady}
                onClick={handleCapturePhoto}
              >
                Capture Photo
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => cameraInputRef.current?.click()}
              >
                Native Camera
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
