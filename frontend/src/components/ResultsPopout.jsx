import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  apiFetch,
  buildMapsUrl,
  formatInr,
  humanizeLabel,
  humanizeReasonText,
  sanitizeTelHref,
} from "../api/client";
import { getHospitalImage } from "../state/healthStore";
import FacilityMap from "./FacilityMap";

const POPOUT_POLICIES = [
  { id: "pmjay_demo", label: "PM-JAY" },
  { id: "cghs_demo", label: "CGHS" },
  { id: "bhel_demo", label: "BHEL" },
  { id: "lic_health_demo", label: "LIC (10% co-pay)" },
  { id: "private_floater_demo", label: "Private Floater" },
];

const QUICK_PROMPTS = {
  hinglish: [
    "mujhe bukhar aur khasi hai",
    "knee pain hai sasta hospital batao bhopal me",
    "kya pmjay surgery cover karta hai?",
    "CBC Rs. 1400\nAugmentin 625 Rs. 520",
  ],
  en: [
    "I have cough",
    "I have knee pain, compare hospitals & cost",
    "Does Ayushman Bharat cover surgery?",
    "Chest pain and breathlessness",
    "Garlic cures dengue in 24 hours",
    "CBC Rs. 1400\nAugmentin 625 Rs. 520",
  ],
  hi: [
    "मुझे खांसी है",
    "मेरे घुटने में दर्द है, सबसे अच्छा अस्पताल बताएं",
    "क्या आयुष्मान भारत इलाज कवर करता है?",
    "क्या लहसुन से डेंगू जड़ से ठीक हो जाता है?",
  ],
};

const LANG_OPTIONS = [
  { id: "hinglish", label: "Hinglish" },
  { id: "en", label: "English" },
  { id: "hi", label: "हिंदी" },
];

const LANG_DISPLAY_LABEL = {
  hinglish: "Hinglish",
  en: "English",
  hi: "हिंदी",
};

const _TRAILING_CONNECTOR_RE = /\b(i|i\s+have|i\s+am|i'm|my|me|the|a|an|and|or|with|for|to|in|of|at|on|from|since|very|feeling|mujhe|mera|meri|mere|maine|hum|aur|ya|mein|se|ko|ka|ki|ke|hai|ho|raha|rahi|bahut)\s*$/i;

const _INCOMPLETE_FRAGMENT_SET = new Set([
  "i", "i have", "i am", "im", "i'm", "my", "me", "the", "a", "an", "and", "or",
  "um", "uh", "hmm", "hm", "err", "mujhe", "mera", "meri", "mere", "maine",
]);

const _POLICY_QUERY_RE = /\b(ayushman|pm-?jay|pmjay|cghs|lic|bhel|policybazaar|policy|insurance|cover|covered|coverage|cashless|bima)\b|बीमा|आयुष्मान|कवर|पॉलिसी/i;
const _MAP_QUERY_RE = /\b(map|nearby|near me|closest|nearest|location|directions|route|distance|blood bank|ambulance|jan aushadhi|diagnostic lab|lab near)\b|नज़दीक|पास में|नक्शा|लोकेशन|ब्लड बैंक|एम्बुलेंस|जन औषधि/i;
const _COST_QUERY_RE = /\b(cost|price|budget|estimate|fees?|charges?|rate|compare|sasta|kharch)\b|खर्च|दाम|कीमत|बजट|तुलना/i;

function cleanForSpeech(raw) {
  return String(raw || "")
    .replace(/\*\*/g, "")
    .replace(/[*_`#>]+/g, "")
    .replace(/[⚠️🚨🔊🔇📎↗→✓]+/g, " ")
    .replace(/₹\s*(\d[\d,]*)/g, "$1 rupees")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

function pickSpeechVoice(targetLocale) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices?.() || [];
  if (!voices.length) return null;
  const exact = voices.find((v) => v.lang?.toLowerCase() === targetLocale.toLowerCase());
  if (exact) return exact;
  const prefix = targetLocale.split("-")[0].toLowerCase();
  return voices.find((v) => v.lang?.toLowerCase().startsWith(prefix)) || null;
}

function MicSvg({ size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  );
}

function getSpeechLang(mode) {
  if (mode === "hi") return "hi-IN";
  return "en-IN";
}

function normSpeech(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function mergeTranscriptPair(prev, next) {
  const a = String(prev || "").trim();
  const b = String(next || "").trim();
  if (!a) return b;
  if (!b) return a;
  const na = normSpeech(a);
  const nb = normSpeech(b);
  if (!nb || na === nb) return a;
  if (nb.startsWith(na)) return b;
  if (na.startsWith(nb)) return a;
  const aWords = a.split(/\s+/);
  const bWords = b.split(/\s+/);
  const maxOverlap = Math.min(aWords.length, bWords.length);
  for (let k = maxOverlap; k >= 1; k -= 1) {
    const tail = normSpeech(aWords.slice(-k).join(" "));
    const head = normSpeech(bWords.slice(0, k).join(" "));
    if (tail && tail === head) {
      return [...aWords, ...bWords.slice(k)].join(" ");
    }
  }
  return `${a} ${b}`;
}

function mergeSpeechResults(results) {
  let finalText = "";
  let interimText = "";
  for (let i = 0; i < results.length; i += 1) {
    const res = results[i];
    const chunk = String(res?.[0]?.transcript || "").trim();
    if (!chunk) continue;
    if (res.isFinal) {
      finalText = mergeTranscriptPair(finalText, chunk);
    } else {
      interimText = mergeTranscriptPair(interimText, chunk);
    }
  }
  return mergeTranscriptPair(finalText, interimText).trim();
}

export default function ResultsPopout({
  open,
  query,
  result,
  loading,
  error,
  coords,
  selectedMember,
  allMapData,
  onClose,
  onNewSearch,
  onJumpToHospital,
  onAddHospitalPlan,
  onOpenDocuments,
  onRequireSignIn,
  onNavigateTab,
}) {
  const [followUp, setFollowUp] = useState("");
  const [comparison, setComparison] = useState([]);
  const [compLoading, setCompLoading] = useState(false);
  const [selectedPolicies, setSelectedPolicies] = useState([]);
  const [hospCompare, setHospCompare] = useState(null);
  const [hospCmpLoading, setHospCmpLoading] = useState(false);
  const [guardCheck, setGuardCheck] = useState(null);

  const [langMode, setLangMode] = useState("hinglish"); // hinglish (default) | en | hi
  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [speakReplies, setSpeakReplies] = useState(true);

  const recognitionRef = useRef(null);
  const listeningRef = useRef(false);
  const silenceTimerRef = useRef(null);
  const manualStopRef = useRef(false);
  const inputRef = useRef(null);
  const awaitingVoiceResultRef = useRef(false);
  const lastSpokenResultRef = useRef(null);
  const onNewSearchRef = useRef(onNewSearch);
  onNewSearchRef.current = onNewSearch;
  const langModeRef = useRef(langMode);
  langModeRef.current = langMode;

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const abortVoice = useCallback(() => {
    clearSilenceTimer();
    manualStopRef.current = false;
    const active = recognitionRef.current;
    recognitionRef.current = null;
    if (active) {
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.abort();
      } catch {
        // ignore
      }
    }
    listeningRef.current = false;
    setListening(false);
    setInterimText("");
  }, [clearSilenceTimer]);

  const stopVoice = useCallback(() => {
    clearSilenceTimer();
    manualStopRef.current = true;
    const active = recognitionRef.current;
    if (active) {
      try {
        active.stop();
      } catch {
        abortVoice();
      }
    } else {
      manualStopRef.current = false;
      listeningRef.current = false;
      setListening(false);
      setInterimText("");
    }
  }, [abortVoice, clearSilenceTimer]);

  const handleLanguageChange = useCallback(
    (nextLang) => {
      if (nextLang === langModeRef.current) return;
      if (listeningRef.current || recognitionRef.current) {
        abortVoice();
      }
      setLangMode(nextLang);
      setVoiceError("");
    },
    [abortVoice]
  );

  const cancelSpeech = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
  }, []);

  const handleClose = useCallback(() => {
    abortVoice();
    cancelSpeech();
    awaitingVoiceResultRef.current = false;
    onClose?.();
  }, [abortVoice, cancelSpeech, onClose]);

  const startVoice = useCallback(() => {
    const SpeechRec =
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SpeechRec) {
      setVoiceError(
        langModeRef.current === "hi"
          ? "इस ब्राउज़र में वॉइस इनपुट उपलब्ध नहीं है। नीचे लिखकर पूछें (या Chrome/Edge इस्तेमाल करें)।"
          : langModeRef.current === "hinglish"
          ? "Is browser me voice input supported nahi hai. Neeche type karke poochhein (ya Chrome/Edge use karein)."
          : "Voice input isn't supported in this browser. Type your query below (or use Chrome/Edge)."
      );
      inputRef.current?.focus();
      return;
    }
    if (listeningRef.current || recognitionRef.current) {
      stopVoice();
      return;
    }
    cancelSpeech();
    clearSilenceTimer();
    manualStopRef.current = false;
    const rec = new SpeechRec();
    recognitionRef.current = rec;
    listeningRef.current = true;
    rec.lang = getSpeechLang(langModeRef.current);
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    let latestTranscript = "";
    let finalized = false;

    const scheduleSilenceSubmit = (text) => {
      clearSilenceTimer();
      const trimmed = String(text || "").trim();
      if (!trimmed) return;
      // Give the speaker extra breathing room if the phrase ends on a connector/prefix ("I have", "mujhe", etc.)
      const delayMs = _TRAILING_CONNECTOR_RE.test(trimmed) ? 3200 : 2000;
      silenceTimerRef.current = setTimeout(() => {
        silenceTimerRef.current = null;
        if (recognitionRef.current === rec) {
          try {
            rec.stop();
          } catch {
            // ignore
          }
        }
      }, delayMs);
    };

    rec.onresult = (event) => {
      if (recognitionRef.current !== rec) return;
      const merged = mergeSpeechResults(event.results);
      if (merged) {
        latestTranscript = merged;
        setInterimText(merged);
        scheduleSilenceSubmit(merged);
      }
    };

    rec.onerror = (ev) => {
      if (recognitionRef.current !== rec) return;
      clearSilenceTimer();
      if (ev.error !== "no-speech" && ev.error !== "aborted") {
        setVoiceError(`Mic error (${ev.error}). Check microphone permission or type below.`);
      }
      manualStopRef.current = false;
      listeningRef.current = false;
      setListening(false);
      setInterimText("");
    };

    rec.onend = () => {
      if (finalized || recognitionRef.current !== rec) return;
      finalized = true;
      clearSilenceTimer();
      const wasManual = manualStopRef.current;
      manualStopRef.current = false;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recognitionRef.current = null;
      listeningRef.current = false;
      setListening(false);
      const clean = latestTranscript.trim();
      const normClean = normSpeech(clean);
      setInterimText("");
      if (!clean) return;
      if (!wasManual && _INCOMPLETE_FRAGMENT_SET.has(normClean)) {
        const mode = langModeRef.current;
        setVoiceError(
          mode === "hi"
            ? `वाक्य अधूरा लगा (“${clean}”)। कृपया फिर से Speak दबाकर पूरा बोलें या नीचे लिखें।`
            : mode === "hinglish"
            ? `Sentence adhoora laga (“${clean}”). Dubara Speak dabakar poora bolein ya neeche type karein.`
            : `Looks like your sentence got cut off (“${clean}”). Tap Speak to finish it, or type below.`
        );
        return;
      }
      setFollowUp("");
      awaitingVoiceResultRef.current = true;
      onNewSearchRef.current?.(clean, { lang: langModeRef.current, fromVoice: true });
    };

    setVoiceError("");
    setListening(true);
    setInterimText("");
    try {
      rec.start();
    } catch {
      clearSilenceTimer();
      manualStopRef.current = false;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recognitionRef.current = null;
      listeningRef.current = false;
      setListening(false);
      setVoiceError("Could not start microphone. Please allow mic access.");
    }
  }, [cancelSpeech, clearSilenceTimer, stopVoice]);

  useEffect(() => {
    return () => {
      abortVoice();
      cancelSpeech();
    };
  }, [abortVoice, cancelSpeech]);

  useEffect(() => {
    if (!open) {
      abortVoice();
      cancelSpeech();
      setVoiceError("");
      awaitingVoiceResultRef.current = false;
      return undefined;
    }
    const onKey = (e) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleClose, abortVoice, cancelSpeech]);

  useEffect(() => {
    if (!open || loading || !result?.reply_text) return;
    if (!awaitingVoiceResultRef.current) return;
    if (lastSpokenResultRef.current === result) return;
    awaitingVoiceResultRef.current = false;
    lastSpokenResultRef.current = result;
    if (!speakReplies || typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const targetLocale = result.lang === "hi" ? "hi-IN" : "en-IN";
      const utter = new SpeechSynthesisUtterance(cleanForSpeech(result.reply_text));
      utter.lang = targetLocale;
      utter.rate = 0.98;
      const matchedVoice = pickSpeechVoice(targetLocale);
      if (matchedVoice) utter.voice = matchedVoice;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore
    }
  }, [open, loading, result, speakReplies]);

  const specialty =
    result?.symptom_routing?.recommended_specialty ||
    result?.suggested_hospitals?.[0]?.specialties?.[0] ||
    "General Medicine";

  const isSurgery = /surgery|operation|replacement|cataract|angioplasty|सर्जरी|ऑपरेशन/i.test(
    query || ""
  );
  const txType = isSurgery ? "surgery" : "consultation";
  const roomCat = isSurgery ? "semi_private" : "opd";

  const suggested = Array.isArray(result?.suggested_hospitals)
    ? result.suggested_hospitals
    : [];
  const coverageChecks = Array.isArray(result?.coverage_summary?.checks)
    ? result.coverage_summary.checks
    : [];
  const journey = Array.isArray(result?.journey_steps) ? result.journey_steps : [];

  const displayFlags = result?.display_sections || null;
  const showCoverageSection = Boolean(
    result &&
      !result.is_emergency &&
      (displayFlags
        ? displayFlags.show_coverage
        : coverageChecks.length > 0 || _POLICY_QUERY_RE.test(query || ""))
  );
  const showCostComparisonSection = Boolean(
    result &&
      !result.is_emergency &&
      (displayFlags
        ? displayFlags.show_cost_comparison
        : suggested.length > 0 || _COST_QUERY_RE.test(query || ""))
  );
  const showHospitalComparisonSection = Boolean(
    result &&
      !result.is_emergency &&
      (displayFlags
        ? displayFlags.show_hospital_comparison
        : Boolean(result?.hospital_comparison?.hospitals?.length))
  );
  const showMapSection = Boolean(
    result &&
      (displayFlags
        ? displayFlags.show_map
        : result.is_emergency || suggested.length > 0 || _MAP_QUERY_RE.test(query || ""))
  );

  // Seed pop-out policy pills from server-detected comparison or linked member policies
  useEffect(() => {
    if (!open || !result) return;
    const fromApi = result?.hospital_comparison?.selected_plan_ids;
    if (Array.isArray(fromApi) && fromApi.length > 0) {
      setSelectedPolicies(fromApi.filter(Boolean));
    } else if (Array.isArray(selectedMember?.policies) && selectedMember.policies.length > 0) {
      setSelectedPolicies(
        Array.from(
          new Set(selectedMember.policies.map((p) => p.planId).filter(Boolean))
        )
      );
    } else {
      setSelectedPolicies([]);
    }
  }, [open, result]);

  useEffect(() => {
    if (!open || !showHospitalComparisonSection) {
      setHospCompare(null);
      return;
    }
    let cancelled = false;
    setHospCmpLoading(true);
    const payload = {
      specialty,
      treatment_type: txType,
      room_category: roomCat,
      plan_ids: selectedPolicies,
      preference: "lowest_net_cost",
      include_addons: true,
      limit: 5,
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
        if (!cancelled) setHospCompare(res.data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setHospCmpLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, showHospitalComparisonSection, result, specialty, txType, roomCat, selectedPolicies, coords?.enabled, coords?.lat, coords?.lng]);

  // Run live Myth & Bill Overcharge Guard (/api/ai/guard/check) on every non-empty chat query
  useEffect(() => {
    const cleanQuery = String(query || "").trim();
    if (!open || !cleanQuery || result?.is_emergency) {
      setGuardCheck(null);
      return undefined;
    }
    let cancelled = false;
    apiFetch("/api/ai/guard/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: cleanQuery,
        lang: result?.lang === "hi" || langMode === "hi" ? "hi" : "en",
      }),
    })
      .then((res) => {
        if (!cancelled) setGuardCheck(res?.data || null);
      })
      .catch(() => {
        if (!cancelled) setGuardCheck(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, query, result?.is_emergency, result?.lang, langMode]);

  useEffect(() => {
    if (!open || !showCostComparisonSection) {
      setComparison([]);
      return;
    }
    let cancelled = false;

    setCompLoading(true);
    Promise.all(
      ["govt", "trust", "private", "corporate"].map((cat) =>
        apiFetch("/api/ai/cost/predict", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            city_tier: "tier_2",
            hospital_category: cat,
            specialty,
            treatment_type: txType,
            room_category: roomCat,
            include_addons: true,
          }),
        })
          .then((res) => ({ category: cat, txType, ...res.data }))
          .catch(() => null)
      )
    )
      .then((items) => {
        if (!cancelled) setComparison(items.filter(Boolean));
      })
      .finally(() => {
        if (!cancelled) setCompLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, showCostComparisonSection, result, specialty, txType, roomCat]);

  if (!open) return null;

  const handleFollowUpSubmit = (e) => {
    e.preventDefault();
    const trimmed = followUp.trim();
    if (!trimmed) {
      startVoice();
      return;
    }
    abortVoice();
    cancelSpeech();
    awaitingVoiceResultRef.current = false;
    setVoiceError("");
    onNewSearch(trimmed, { lang: langMode });
    setFollowUp("");
  };

  const handleQuickPrompt = (promptText) => {
    abortVoice();
    cancelSpeech();
    awaitingVoiceResultRef.current = false;
    setVoiceError("");
    onNewSearch(promptText, { lang: langMode });
  };

  return (
    <div
      className="modal-backdrop popout-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Arogya Search & Voice Results"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="popout-sheet">
        <div className="popout-header">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="popout-kicker">
              {result
                ? `Arogya Results · ${LANG_DISPLAY_LABEL[result.lang] || LANG_DISPLAY_LABEL[langMode] || "Hinglish"}`
                : `Arogya Voice AI · ${LANG_DISPLAY_LABEL[langMode] || "Hinglish"}`}
            </div>
            <h2>{query ? `“${query}”` : "Care & Cost Results"}</h2>
          </div>
          <div className="header-controls">
            <button
              type="button"
              className={`btn btn-sm ${listening ? "is-listening" : "btn-lime"}`}
              onClick={startVoice}
            >
              {listening ? (
                "⏹ Stop Listening"
              ) : (
                <>
                  <MicSvg size={14} />
                  {result ? "Speak Again" : "Speak"}
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                abortVoice();
                cancelSpeech();
                onOpenDocuments();
              }}
            >
              📎 Upload Report / Rx
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                handleClose();
                onNavigateTab?.("guard");
              }}
            >
              Safety &amp; Bill Guard
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleClose}
              aria-label="Close results"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="popout-toolbar">
          <div className="voice-lang-pills" role="group" aria-label="Language mode">
            {LANG_OPTIONS.map((l) => (
              <button
                key={l.id}
                type="button"
                className={`voice-pill ${langMode === l.id ? "active" : ""}`}
                aria-pressed={langMode === l.id}
                onClick={() => handleLanguageChange(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`voice-pill ${speakReplies ? "active" : ""}`}
            aria-pressed={speakReplies}
            onClick={() => {
              if (speakReplies) cancelSpeech();
              setSpeakReplies((s) => !s);
            }}
            title={speakReplies ? "Spoken reply ON" : "Spoken reply OFF"}
          >
            {speakReplies ? "🔊 Voice Reply On" : "🔇 Voice Reply Off"}
          </button>
        </div>

        <div className="popout-body">
          {voiceError && (
            <div className="alert alert-warn" style={{ marginBottom: 14 }}>
              {voiceError}
            </div>
          )}

          {listening && result && (
            <div className="popout-listening-banner" role="status" aria-live="polite">
              <div className="voice-bars" aria-hidden="true">
                <span /><span /><span /><span /><span />
              </div>
              <div className="popout-listening-text">
                {interimText || "Listening in real time… speak now"}
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={stopVoice}>
                Done
              </button>
            </div>
          )}

          {loading && (
            <div className="popout-loading">
              <div className="voice-bars" aria-hidden="true">
                <span /><span /><span /><span /><span />
              </div>
              <strong>Analyzing symptoms, nearby Bhopal hospitals, costs &amp; coverage…</strong>
            </div>
          )}

          {error && <div className="alert alert-err">{error}</div>}

          {!loading && !result && !error && (
            <div className="popout-voice-empty">
              <button
                type="button"
                className={`voice-orb ${listening ? "listening" : ""}`}
                onClick={startVoice}
                aria-label={listening ? "Stop listening" : "Tap to speak"}
              >
                <span className="voice-orb-icon">
                  {listening ? "⏹" : <MicSvg size={36} />}
                </span>
              </button>

              {listening && (
                <div className="voice-bars" aria-hidden="true">
                  <span /><span /><span /><span /><span /><span /><span />
                </div>
              )}

              <div className="voice-caption">
                {listening
                  ? interimText || "Listening in real time… speak your full query, then pause"
                  : langMode === "hi"
                  ? "माइक दबाएं और हिंदी में बोलें — या नीचे कोई सवाल चुनें"
                  : langMode === "hinglish"
                  ? "Mic dabayein aur Hinglish me bolein — ya neeche koi prompt chunein"
                  : "Tap the mic and speak in English — or pick a prompt below"}
              </div>

              <div className="popout-quick-prompts">
                {(QUICK_PROMPTS[langMode] || QUICK_PROMPTS.hinglish).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="chat-chip"
                    onClick={() => handleQuickPrompt(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <p className="disclaimer" style={{ marginTop: 8 }}>
                Navigation guidance only — not a medical diagnosis. In an emergency, call 108/112.
              </p>
            </div>
          )}

          {!loading && result && (
            <>
              {/* EMERGENCY PRIORITY BANNER */}
              {result.is_emergency && (
                <section className="emergency-hero">
                  <div>
                    <div className="emergency-kicker">Emergency Red Flag Detected</div>
                    <h3 style={{ margin: "4px 0 6px", fontSize: "1.25rem" }}>
                      {result.symptom_routing?.red_flag_warning || result.reply_text}
                    </h3>
                  </div>
                  <div className="emergency-cta-group">
                    <a className="btn-emergency-dial" href={`tel:${result.emergency_helpline || "108"}`}>
                      Call {result.emergency_helpline || "108"} Now
                    </a>
                    <button
                      type="button"
                      className="btn-emergency-alt"
                      style={{ cursor: "pointer" }}
                      onClick={() => {
                        onClose();
                        onNavigateTab("emergency");
                      }}
                    >
                      Open Emergency Map →
                    </button>
                  </div>
                </section>
              )}

              {/* SAFE FIRST-STEP REMEDY + REPLY */}
              {!result.is_emergency && (
                <section className="popout-summary-card">
                  <div className="inline-meta" style={{ marginTop: 0, marginBottom: 8 }}>
                    {result.symptom_routing?.recommended_specialty &&
                      (result.symptom_routing?.routing_status === "matched" ||
                        suggested.length > 0) && (
                        <span className="badge badge-ok">
                          Specialty: {result.symptom_routing.recommended_specialty}
                        </span>
                      )}
                    <span
                      className="badge badge-info"
                      title={result.llm_status_note || undefined}
                    >
                      Engine: {humanizeLabel(result.llm_engine || "hybrid")}
                    </span>
                    {result.llm_engine === "deterministic_offline" && result.llm_status_note && (
                      <span className="muted" style={{ fontSize: "0.75rem" }}>
                        ({result.llm_status_note})
                      </span>
                    )}
                  </div>
                  <div style={{ whiteSpace: "pre-line", fontSize: "0.95rem", lineHeight: 1.55 }}>
                    {result.reply_text}
                  </div>
                  {(result.myth_warning?.flagged || guardCheck?.myth_check?.flagged) && (
                    <div className="alert alert-err" style={{ marginTop: 10, marginBottom: 0 }}>
                      <strong>Myth / Safety Check:</strong>{" "}
                      {(
                        (result.myth_warning?.flagged
                          ? result.myth_warning.flags
                          : guardCheck?.myth_check?.flags) || []
                      )
                        .map((f) => f.warning)
                        .join(" ")}{" "}
                      <button
                        type="button"
                        className="inline-link-btn"
                        onClick={() => {
                          handleClose();
                          onNavigateTab?.("guard");
                        }}
                      >
                        Open Safety &amp; Bill Guard →
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* LIVE BILL OVERCHARGE AUDIT (when user enters bill items/prices in chat) */}
              {!result.is_emergency &&
                guardCheck?.bill_audit &&
                guardCheck.bill_audit.items_checked > 0 && (
                  <section className="card" style={{ marginBottom: 16 }}>
                    <div className="card-header" style={{ marginBottom: 8 }}>
                      <div>
                        <h3 style={{ margin: 0, fontSize: "1rem" }}>
                          Bill Overcharge Guard ({guardCheck.bill_audit.alert_count} alert
                          {guardCheck.bill_audit.alert_count === 1 ? "" : "s"})
                        </h3>
                        <p className="muted" style={{ marginTop: 3, fontSize: "0.8rem" }}>
                          Checked {guardCheck.bill_audit.items_checked} billed item(s) against Bhopal indicative benchmarks.
                          {guardCheck.bill_audit.total_potential_savings_inr > 0
                            ? ` Potential saving: ${formatInr(guardCheck.bill_audit.total_potential_savings_inr)}.`
                            : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          handleClose();
                          onNavigateTab?.("guard");
                        }}
                      >
                        Open Full Guard →
                      </button>
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.84rem" }}>
                      {(guardCheck.bill_audit.all_items || []).map((it, i) => (
                        <li key={i} style={{ marginBottom: 4 }}>
                          <strong>{it.item_name}</strong> ({formatInr(it.billed_inr)}):{" "}
                          {it.explanation || humanizeLabel(it.status)}{" "}
                          {it.severity === "high_alert" && (
                            <span className="badge badge-err">High Alert</span>
                          )}
                          {it.severity === "caution" && (
                            <span className="badge badge-warn">Caution</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

              {/* POLICY COVERAGE (shown only when user asks about insurance/policy or engine checks policies) */}
              {showCoverageSection && (
              <section className="card" style={{ marginBottom: 16 }}>
                <div className="card-header" style={{ marginBottom: coverageChecks.length > 0 ? 8 : 0 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: "1rem" }}>
                      Insurance Coverage Check
                    </h3>
                    {coverageChecks.length === 0 && (
                      <p className="muted" style={{ marginTop: 4 }}>
                        Sign in to automatically check your linked PM-JAY, CGHS, LIC, or private policy — or test any scheme publicly in Cost &amp; Coverage.
                      </p>
                    )}
                  </div>
                  {coverageChecks.length === 0 && (
                    <div className="header-controls">
                      {!selectedMember && onRequireSignIn && (
                        <button
                          type="button"
                          className="btn btn-lime btn-sm"
                          onClick={() =>
                            onRequireSignIn("Sign in to check your family's linked policies and coverage")
                          }
                        >
                          Sign In to Check My Policies
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          onClose();
                          onNavigateTab("costs");
                        }}
                      >
                        Check Any Scheme →
                      </button>
                    </div>
                  )}
                </div>
                {coverageChecks.length > 0 && (
                  <div className="popout-coverage-grid">
                    {coverageChecks.map((c) => (
                      <div className="popout-cov-item" key={c.plan_id}>
                        <div className="inline-meta" style={{ marginTop: 0, justifyContent: "space-between" }}>
                          <strong>{c.plan_name}</strong>
                          <span
                            className={`badge ${
                              c.coverage_status === "likely_covered"
                                ? "badge-ok"
                                : c.coverage_status === "likely_not_covered"
                                ? "badge-err"
                                : "badge-warn"
                            }`}
                          >
                            {humanizeLabel(c.coverage_status)}
                          </span>
                        </div>
                        <div className="muted" style={{ marginTop: 4, fontSize: "0.82rem" }}>
                          {humanizeReasonText(c.reason)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              )}

              {/* COST COMPARISON ACROSS HOSPITAL CATEGORIES */}
              {showCostComparisonSection && (compLoading || comparison.length > 0) && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <h2>Cost Comparison — {specialty}</h2>
                      <p className="muted">
                        Indicative ML gross pre-insurance comparison across hospital categories in Bhopal.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        onClose();
                        onNavigateTab("costs");
                      }}
                    >
                      Open Cost Estimator →
                    </button>
                  </div>
                  {compLoading ? (
                    <div className="muted">Comparing categories…</div>
                  ) : (
                    <div className="popout-cost-strip">
                      {comparison.map((c) => (
                        <div className="popout-cost-box" key={c.category}>
                          <div className="label">{humanizeLabel(c.category)}</div>
                          <div className="value">{formatInr(c.expected_inr)}</div>
                          <div className="muted" style={{ fontSize: "0.75rem" }}>
                            Range {formatInr(c.low_inr)} – {formatInr(c.high_inr)}
                          </div>
                          <div className="muted" style={{ fontSize: "0.72rem", marginTop: 3 }}>
                            {humanizeLabel(c.txType)} · Base {formatInr(c.breakdown?.base_treatment_inr)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* HOSPITAL FEATURES vs COST PLAN vs AFTER-POLICY COMPARISON */}
              {showHospitalComparisonSection && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 8 }}>
                    <div>
                      <h2>Hospitals: Features vs. Cost After Policies ({specialty})</h2>
                      <p className="muted">
                        Toggle 1 or multiple policies below to recalculate estimated out-of-pocket cost live.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        onClose();
                        onNavigateTab("costs");
                      }}
                    >
                      Full Comparison →
                    </button>
                  </div>

                  <div className="policy-pill-strip" style={{ marginBottom: 12 }}>
                    {POPOUT_POLICIES.map((p) => {
                      const active = selectedPolicies.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={active}
                          className={`policy-pill ${active ? "active" : ""} ${p.idOnly ? "id-only" : ""}`}
                          onClick={() =>
                            setSelectedPolicies((prev) =>
                              prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                            )
                          }
                        >
                          {active ? "✓ " : "+ "}{p.label}
                        </button>
                      );
                    })}
                    {selectedPolicies.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSelectedPolicies([])}
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {hospCmpLoading ? (
                    <div className="muted">Calculating post-policy costs…</div>
                  ) : hospCompare?.hospitals?.length > 0 ? (
                    <div className="table-wrap">
                      <table className="popout-compare-table">
                        <thead>
                          <tr>
                            <th>Hospital &amp; Features</th>
                            <th>Gross Cost</th>
                            <th>After Policies ({selectedPolicies.length})</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hospCompare.hospitals.map((h) => (
                            <tr key={h.hospital_id}>
                              <td>
                                <strong>{h.name}</strong>
                                <div className="inline-meta" style={{ marginTop: 3 }}>
                                  <span className="badge badge-solid">{humanizeLabel(h.category)}</span>
                                  {h.distance_km != null && <span className="badge">{h.distance_km} km</span>}
                                  {h.emergency_available && <span className="badge badge-err">24×7 ER</span>}
                                  {h.abdm_enabled && <span className="badge badge-ok">ABDM</span>}
                                </div>
                                {(h.facilities || []).length > 0 && (
                                  <div className="muted" style={{ fontSize: "0.72rem", marginTop: 2 }}>
                                    {h.facilities.slice(0, 4).join(" · ")}
                                  </div>
                                )}
                              </td>
                              <td className="nowrap">
                                <strong>{formatInr(h.gross_expected_inr)}</strong>
                                <div className="muted" style={{ fontSize: "0.72rem" }}>
                                  {formatInr(h.gross_low_inr)}–{formatInr(h.gross_high_inr)}
                                </div>
                              </td>
                              <td className="nowrap">
                                <strong style={{ color: "var(--primary)", fontSize: "0.96rem" }}>
                                  {formatInr(h.net_expected_inr)}
                                </strong>
                                {h.total_covered_inr > 0 ? (
                                  <div>
                                    <span className="badge badge-ok">
                                      −{formatInr(h.total_covered_inr)} ({h.coverage_percent}%)
                                    </span>
                                  </div>
                                ) : (
                                  <div className="muted" style={{ fontSize: "0.71rem" }}>
                                    {selectedPolicies.length > 0 ? "No deduction" : "Full bill"}
                                  </div>
                                )}
                              </td>
                              <td className="nowrap">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => onAddHospitalPlan(h, specialty)}
                                >
                                  + Plan
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </section>
              )}

              {/* RANKED HOSPITALS */}
              {suggested.length > 0 && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <h2>Recommended Hospitals ({suggested.length})</h2>
                      <p className="muted">
                        Ranked by distance, estimated cost, facilities, and scheme compatibility.
                      </p>
                    </div>
                  </div>
                  <div className="popout-hosp-grid">
                    {suggested.map((h) => {
                      const maps = h.maps_url || buildMapsUrl(h.latitude, h.longitude);
                      const tel = sanitizeTelHref(h.phone);
                      return (
                        <article className="popout-hosp-card" key={h.hospital_id}>
                          <img
                            src={getHospitalImage(h)}
                            alt={h.name}
                            className="popout-hosp-img"
                          />
                          <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
                            <div className="inline-meta" style={{ marginTop: 0 }}>
                              <span className="badge badge-solid">{humanizeLabel(h.category)}</span>
                              {h.distance_km != null && (
                                <span className="badge">{h.distance_km} km</span>
                              )}
                              {h.expected_cost_inr != null && (
                                <span className="badge badge-ok">~{formatInr(h.expected_cost_inr)}</span>
                              )}
                              {h.confidence_level && (
                                <span className="badge badge-info">
                                  Conf: {humanizeLabel(h.confidence_level)}
                                </span>
                              )}
                            </div>
                            <strong style={{ fontSize: "0.94rem", color: "var(--text)" }}>
                              {h.name}
                            </strong>
                            {(() => {
                              const reasons =
                                result?.lang === "hi" && Array.isArray(h.why_recommended_hi) && h.why_recommended_hi.length > 0
                                  ? h.why_recommended_hi
                                  : h.why_recommended_en || [];
                              return reasons.length > 0 ? (
                                <ul className="muted" style={{ fontSize: "0.76rem", margin: "2px 0 0", paddingLeft: 16 }}>
                                  {reasons.map((r, rIdx) => (
                                    <li key={rIdx}>{r}</li>
                                  ))}
                                </ul>
                              ) : null;
                            })()}
                            <div className="hosp-card-actions">
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => onAddHospitalPlan(h, specialty)}
                              >
                                + Add to Plan
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  onClose();
                                  onJumpToHospital(h.hospital_id);
                                }}
                              >
                                View
                              </button>
                              {maps && (
                                <a className="btn btn-secondary btn-sm" href={maps} target="_blank" rel="noreferrer">
                                  Map ↗
                                </a>
                              )}
                              {tel && (
                                <a className="btn btn-secondary btn-sm" href={tel}>
                                  Call
                                </a>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* INTERACTIVE MAP (shown only when hospitals/emergency/location asked) */}
              {showMapSection && (
              <section className="card" style={{ marginBottom: 16 }}>
                <div className="card-header" style={{ marginBottom: 10 }}>
                  <div>
                    <h2>Nearby Map View</h2>
                    <p className="muted">
                      Hover pins for hospitals, labs, Jan Aushadhi shops, blood banks, and ambulances.
                    </p>
                  </div>
                </div>
                <FacilityMap
                  hospitals={suggested.length > 0 ? suggested : allMapData?.hospitals || []}
                  labs={allMapData?.labs || []}
                  stores={allMapData?.stores || []}
                  bloodBanks={allMapData?.bloodBanks || []}
                  ambulances={allMapData?.ambulances || []}
                  coords={coords}
                  highlightedHospitalId={suggested[0]?.hospital_id || null}
                  height={270}
                  compact
                />
              </section>
              )}

              {/* 5-STEP CARE JOURNEY */}
              {journey.length > 0 && (
                <section className="card" style={{ marginBottom: 8 }}>
                  <h3 style={{ margin: "0 0 8px", fontSize: "1rem" }}>
                    5-Step Care &amp; Savings Plan
                  </h3>
                  <div className="journey-list">
                    {journey.map((step, idx) => (
                      <div className="journey-step" key={idx}>
                        <div className="step-num">{step.step || idx + 1}</div>
                        <div>
                          <strong>{step.title || step.action}</strong>
                          {step.detail && <div className="muted">{step.detail}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {result.disclaimer && (
                <p className="disclaimer">{result.disclaimer}</p>
              )}
            </>
          )}
        </div>

        <form className="popout-footer" onSubmit={handleFollowUpSubmit}>
          <button
            type="button"
            className={`chatbot-mic-btn popout-mic-btn ${listening ? "listening" : ""}`}
            onClick={startVoice}
            title={listening ? "Stop voice input" : "Speak follow-up"}
            aria-label={listening ? "Stop voice input" : "Speak follow-up query"}
          >
            {listening ? "●" : <MicSvg size={16} />}
          </button>
          <input
            ref={inputRef}
            id="popout-followup-input"
            name="popout_followup"
            type="text"
            value={listening ? interimText : followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            readOnly={listening}
            placeholder={
              result
                ? "Ask a follow-up, health claim, or bill line (e.g. 'CBC Rs. 1400')…"
                : "Ask symptom, cost, health claim, or bill line (e.g. 'CBC Rs. 1400')…"
            }
          />
          <button type="submit" className="btn btn-lime btn-sm" disabled={loading}>
            Search
          </button>
        </form>
      </div>
    </div>
  );
}
