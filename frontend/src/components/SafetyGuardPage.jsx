import React, { useState } from "react";
import { apiFetch, formatInr, humanizeLabel } from "../api/client";

const SAMPLE_CLAIMS = [
  { lang: "en", text: "Garlic cures dengue in 24 hours" },
  { lang: "en", text: "Should I stop my BP tablet and try herbs?" },
  { lang: "en", text: "Put toothpaste on a minor burn" },
  { lang: "hi", text: "क्या लहसुन से डेंगू जड़ से ठीक हो जाता है?" },
];

const SAMPLE_BILL_ITEMS = [
  { item_name: "Complete Blood Count (CBC)", billed_inr: 1400 },
  { item_name: "Lipid Profile", billed_inr: 2200 },
  { item_name: "Augmentin 625", billed_inr: 520 },
  { item_name: "Pan 40", billed_inr: 280 },
];

export default function SafetyGuardPage({ onNavigateTab }) {
  const [guardText, setGuardText] = useState("");
  const [guardLang, setGuardLang] = useState("en");
  const [guardItemName, setGuardItemName] = useState("");
  const [guardItemAmount, setGuardItemAmount] = useState("");
  const [guardItems, setGuardItems] = useState([]);
  const [guardLoading, setGuardLoading] = useState(false);
  const [guardError, setGuardError] = useState("");
  const [guardResult, setGuardResult] = useState(null);

  const runCheck = async ({ text, lang, lineItems }) => {
    const cleanText = String(text ?? "").trim();
    const items = Array.isArray(lineItems) ? lineItems : [];
    if (!cleanText && items.length === 0) {
      setGuardError("Enter a health claim/bill text or add at least one line item.");
      return;
    }
    setGuardLoading(true);
    setGuardError("");
    try {
      const payload = { lang: lang || guardLang };
      if (cleanText) payload.text = cleanText;
      if (items.length > 0) payload.line_items = items;
      const res = await apiFetch("/api/ai/guard/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setGuardResult(res.data);
    } catch (err) {
      setGuardError(err.message);
    } finally {
      setGuardLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    runCheck({ text: guardText, lang: guardLang, lineItems: guardItems });
  };

  const handleAddLineItem = () => {
    const amt = Number(guardItemAmount);
    if (!guardItemName.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setGuardItems((prev) => [
      ...prev,
      { item_name: guardItemName.trim(), billed_inr: amt },
    ]);
    setGuardItemName("");
    setGuardItemAmount("");
  };

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>Health Myth &amp; Bill Overcharge Guard</h2>
          <p className="muted">
            Check forwarded health claims for unsafe remedies/misinformation or audit hospital bill line items against Bhopal benchmarks (live <code>/api/ai/guard/check</code>).
          </p>
        </div>
        {onNavigateTab && (
          <div className="header-controls">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateTab("ocr")}
            >
              Scan Bill via OCR / Camera →
            </button>
          </div>
        )}
      </div>

      <div className="empty-guide" style={{ marginTop: 0, marginBottom: 14 }}>
        <strong>Quick samples (click to test):</strong>
        <div className="chip-list" style={{ marginTop: 8 }}>
          {SAMPLE_CLAIMS.map((s) => (
            <button
              key={s.text}
              type="button"
              className="chat-chip"
              onClick={() => {
                setGuardLang(s.lang);
                setGuardText(s.text);
                setGuardItems([]);
                runCheck({ text: s.text, lang: s.lang, lineItems: [] });
              }}
            >
              {s.text}
            </button>
          ))}
          <button
            type="button"
            className="chat-chip"
            onClick={() => {
              setGuardLang("en");
              setGuardText("");
              setGuardItems(SAMPLE_BILL_ITEMS);
              runCheck({ text: "", lang: "en", lineItems: SAMPLE_BILL_ITEMS });
            }}
          >
            Sample Inflated Bill (4 items)
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="form-grid-2">
          <label className="field span-all" htmlFor="guard-text">
            Health Claim / Advice or Bill Text (Optional)
            <textarea
              id="guard-text"
              rows={3}
              value={guardText}
              onChange={(e) => setGuardText(e.target.value)}
              placeholder="e.g. Garlic cures dengue in 24 hours, OR paste bill lines like 'CBC Rs. 1400'"
              style={{ width: "100%" }}
            />
          </label>
          <label className="field" htmlFor="guard-lang">
            Language
            <select
              id="guard-lang"
              value={guardLang}
              onChange={(e) => setGuardLang(e.target.value)}
            >
              <option value="en">English</option>
              <option value="hi">Hindi</option>
            </select>
          </label>
          <div className="field">
            <span>Add Manual Bill Line Item</span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input
                type="text"
                aria-label="Bill line item name"
                value={guardItemName}
                onChange={(e) => setGuardItemName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddLineItem();
                  }
                }}
                placeholder="Item (e.g. Augmentin 625)"
                style={{ flex: "1 1 160px" }}
              />
              <input
                type="number"
                aria-label="Billed amount in INR"
                min="1"
                value={guardItemAmount}
                onChange={(e) => setGuardItemAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddLineItem();
                  }
                }}
                placeholder="INR"
                style={{ width: 96 }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleAddLineItem}
              >
                + Item
              </button>
            </div>
          </div>
        </div>

        {guardItems.length > 0 && (
          <div className="chip-list" style={{ marginTop: 10 }}>
            {guardItems.map((it, i) => (
              <span className="badge badge-info" key={`${it.item_name}-${i}`}>
                {it.item_name}: {formatInr(it.billed_inr)}{" "}
                <button
                  type="button"
                  onClick={() =>
                    setGuardItems((prev) => prev.filter((_, idx) => idx !== i))
                  }
                  style={{
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                    fontWeight: 700,
                  }}
                  aria-label={`Remove ${it.item_name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={guardLoading}>
            {guardLoading ? "Checking..." : "Run Safety & Overcharge Check"}
          </button>
          {(guardResult || guardText || guardItems.length > 0) && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setGuardText("");
                setGuardItems([]);
                setGuardResult(null);
                setGuardError("");
              }}
            >
              Clear
            </button>
          )}
        </div>
      </form>

      {guardError && (
        <div className="alert alert-err" style={{ marginTop: 12 }}>
          {guardError}
        </div>
      )}

      {guardResult && (
        <div style={{ marginTop: 14, display: "grid", gap: 12 }}>
          {guardResult.myth_check && (
            <div
              className={`alert ${
                guardResult.myth_check.flagged ? "alert-err" : "alert-ok"
              }`}
            >
              <strong>
                {guardResult.myth_check.flagged
                  ? `Myth / Safety Guard Flagged (${guardResult.myth_check.flags?.length || 0})`
                  : "No Known Myth / Unsafe-Remedy Patterns Flagged"}
              </strong>
              {guardResult.myth_check.flagged && (
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {(guardResult.myth_check.flags || []).map((f, i) => (
                    <li key={i}>
                      <strong>{humanizeLabel(f.rule_id)}:</strong> {f.warning}
                    </li>
                  ))}
                </ul>
              )}
              {guardResult.myth_check.disclaimer && (
                <div className="muted" style={{ fontSize: "0.75rem", marginTop: 6 }}>
                  {guardResult.myth_check.disclaimer}
                </div>
              )}
            </div>
          )}

          {guardResult.bill_audit && guardResult.bill_audit.items_checked > 0 && (
            <div
              className={`alert ${
                guardResult.bill_audit.has_overcharge_alert
                  ? "alert-warn"
                  : "alert-ok"
              }`}
            >
              <strong>
                Bill Audit: {guardResult.bill_audit.alert_count} alert(s) across{" "}
                {guardResult.bill_audit.items_checked} item(s)
                {guardResult.bill_audit.total_potential_savings_inr > 0
                  ? ` · Potential saving ${formatInr(guardResult.bill_audit.total_potential_savings_inr)}`
                  : ""}
              </strong>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {(guardResult.bill_audit.all_items || []).map((it, i) => (
                  <li key={i}>
                    <strong>{it.item_name}</strong> ({formatInr(it.billed_inr)}):{" "}
                    {it.explanation || humanizeLabel(it.status)}
                    {it.severity === "high_alert" && (
                      <span className="badge badge-err" style={{ marginLeft: 6 }}>
                        High Alert
                      </span>
                    )}
                    {it.severity === "caution" && (
                      <span className="badge badge-warn" style={{ marginLeft: 6 }}>
                        Caution
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {guardResult.bill_audit.disclaimer && (
                <div className="muted" style={{ fontSize: "0.75rem", marginTop: 6 }}>
                  {guardResult.bill_audit.disclaimer}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <p className="disclaimer" style={{ marginTop: 14 }}>
        Overcharge alerts compare billed lines against indicative synthetic/curated Bhopal benchmarks only — NOT proof of fraud. Verify invoices directly with the hospital billing desk, and consult a qualified doctor before changing any treatment or medication.
      </p>
    </section>
  );
}
