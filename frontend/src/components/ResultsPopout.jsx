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
import {
  INCOMPLETE_FRAGMENT_SET as _INCOMPLETE_FRAGMENT_SET,
  TRAILING_CONNECTOR_RE as _TRAILING_CONNECTOR_RE,
  getSpeechLang,
  mergeSpeechResults,
  normSpeech,
} from "../lib/speech";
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

export default function ResultsPopout({
  open,
  query,
  result,
  loading,
  error,
  preferredLang,
  coords,
  selectedMember,
  allMapData,
  chatHistory = [],
  onClearChat,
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
  const [showAllMapPins, setShowAllMapPins] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [langMode, setLangMode] = useState("hinglish"); // hinglish (default) | en | hi

  useEffect(() => {
    if (open && (preferredLang === "hinglish" || preferredLang === "hi" || preferredLang === "en")) {
      setLangMode(preferredLang);
    }
  }, [open, preferredLang]);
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
  const requiredSpecialties =
    Array.isArray(result?.symptom_routing?.matched_specialties) &&
    result.symptom_routing.matched_specialties.length > 0
      ? result.symptom_routing.matched_specialties
      : [specialty];
  const requiredSpecialtiesKey = requiredSpecialties.join("|");
  const isMultiSpecialty = requiredSpecialties.length >= 2;
  const specialtyDisplay = requiredSpecialties.join(" + ");
  const allMultiMatched =
    !isMultiSpecialty ||
    result?.hospital_comparison?.all_specialties_matched !== false;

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
  useEffect(() => {
    setShowAllMapPins(false);
  }, [open, query]);

  const showMapSection = Boolean(
    result &&
      (displayFlags
        ? displayFlags.show_map
        : result.is_emergency || suggested.length > 0 || _MAP_QUERY_RE.test(query || ""))
  );

  // Filter map pins strictly to what the user needs for this query (unless they toggle "Show All Pins")
  const dirType = result?.directory_type || null;
  const dirItems = Array.isArray(result?.directory_items) ? result.directory_items : [];
  const qText = query || "";
  const mapWantsLabs =
    dirType === "labs" ||
    /\b(lab|labs|test|tests|blood\s*test|cbc|mri|ct\s*scan|x-?ray|ultrasound|scan|diagnostic|pathology|imaging|thyroid|lipid|hba1c|biopsy)\b|जांच|टेस्ट|लैब|डायग्नोस्टिक|पैथोलॉजी|एक्स-?रे|एमआरआई|सीटी\s*स्कैन/i.test(qText);
  const mapWantsStores =
    dirType === "stores" ||
    /\b(medicine|medicines|med|meds|dawa|dawai|tablet|pill|syrup|generic|jan\s*aushadhi|kendra|pharmacy|chemist|store|shop)\b|दवा|दवाई|गोली|जेनेरिक|जन\s*औषधि|मेडिकल\s*स्टोर|स्टोर/i.test(qText);
  const mapWantsBlood =
    dirType === "blood_banks" ||
    /\b(blood\s*bank|blood\s*unit|plasma|platelet|transfusion|blood\s*donation)\b|ब्लड\s*बैंक|खून\s*चाहिए|रक्तदान/i.test(qText);
  const mapWantsAmbulance = Boolean(
    dirType === "ambulances" ||
      result?.is_emergency ||
      /\b(ambulance|ambulances|ambulence|108|102|emergency|trauma|urgent)\b|ए[ंम]्?बुलेंस|ऐ[ंम]्?बुलेंस|आपातकाल|इमरजेंसी/i.test(qText)
  );
  const mapWantsHospitals =
    !dirType &&
    (suggested.length > 0 ||
      Boolean(result?.is_emergency) ||
      /\b(hospital|hospitals|doctor|clinic|opd|ward|icu|surgery)\b|अस्पताल|डॉक्टर/i.test(qText) ||
      !(mapWantsLabs || mapWantsStores || mapWantsBlood || mapWantsAmbulance));

  const focusedMapHospitals = showAllMapPins
    ? allMapData?.hospitals || []
    : mapWantsHospitals
    ? suggested.length > 0
      ? suggested
      : result?.is_emergency
      ? (allMapData?.hospitals || []).filter((h) => h.emergency_available)
      : []
    : [];
  const focusedMapLabs =
    showAllMapPins ? allMapData?.labs || [] : mapWantsLabs ? (dirType === "labs" && dirItems.length ? dirItems : allMapData?.labs || []) : [];
  const focusedMapStores =
    showAllMapPins ? allMapData?.stores || [] : mapWantsStores ? (dirType === "stores" && dirItems.length ? dirItems : allMapData?.stores || []) : [];
  const focusedMapBloodBanks =
    showAllMapPins ? allMapData?.bloodBanks || [] : mapWantsBlood ? (dirType === "blood_banks" && dirItems.length ? dirItems : allMapData?.bloodBanks || []) : [];
  const focusedMapAmbulances =
    showAllMapPins ? allMapData?.ambulances || [] : mapWantsAmbulance ? (dirType === "ambulances" && dirItems.length ? dirItems : allMapData?.ambulances || []) : [];

  const mapSummaryParts = [];
  if (focusedMapHospitals.length > 0) {
    mapSummaryParts.push(
      showAllMapPins
        ? `${focusedMapHospitals.length} hospitals`
        : `${focusedMapHospitals.length} recommended ${focusedMapHospitals.length === 1 ? "hospital" : "hospitals"}`
    );
  }
  if (focusedMapLabs.length > 0) mapSummaryParts.push(`${focusedMapLabs.length} labs`);
  if (focusedMapStores.length > 0) mapSummaryParts.push(`${focusedMapStores.length} Jan Aushadhi stores`);
  if (focusedMapBloodBanks.length > 0) mapSummaryParts.push(`${focusedMapBloodBanks.length} blood banks`);
  if (focusedMapAmbulances.length > 0) mapSummaryParts.push(`${focusedMapAmbulances.length} ambulances`);
  const mapSubtitle = showAllMapPins
    ? "Showing all Bhopal pins (hospitals, labs, Jan Aushadhi shops, blood banks, and ambulances)."
    : mapSummaryParts.length > 0
    ? `Showing only ${mapSummaryParts.join(", ")} relevant to your query.`
    : "No matching nearby pins for this query.";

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
      specialties: requiredSpecialties,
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
  }, [open, showHospitalComparisonSection, result, specialty, requiredSpecialtiesKey, txType, roomCat, selectedPolicies, coords?.enabled, coords?.lat, coords?.lng]);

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
            specialties: requiredSpecialties,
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
  }, [open, showCostComparisonSection, result, specialty, requiredSpecialtiesKey, txType, roomCat]);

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
          <div className="popout-toolbar-group">
            {chatHistory.length > 0 && (
              <>
                <button
                  type="button"
                  className={`voice-pill ${showHistory ? "active" : ""}`}
                  aria-pressed={showHistory}
                  onClick={() => setShowHistory((v) => !v)}
                >
                  History ({chatHistory.length})
                </button>
                <button
                  type="button"
                  className="voice-pill"
                  onClick={() => {
                    abortVoice();
                    cancelSpeech();
                    setShowHistory(false);
                    setFollowUp("");
                    setVoiceError("");
                    onClearChat?.();
                  }}
                >
                  + New Chat
                </button>
              </>
            )}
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
        </div>

        {showHistory && chatHistory.length > 0 && (
          <div className="popout-history-panel" aria-label="Active chat history">
            <div className="popout-history-head">
              <strong>Active Chat Context ({chatHistory.length} messages)</strong>
              <span className="muted">Session-only · clears on New Chat or page reload</span>
            </div>
            <div className="popout-history-list">
              {chatHistory.map((turn, idx) => (
                <div
                  key={turn.id || idx}
                  className={`popout-history-item ${turn.role === "user" ? "is-user" : "is-bot"}`}
                >
                  <span className="popout-history-role">
                    {turn.role === "user" ? "You" : "Arogya"}
                    {turn.specialty ? ` · ${turn.specialty}` : ""}
                  </span>
                  <div className="popout-history-text">{turn.content}</div>
                </div>
              ))}
            </div>
          </div>
        )}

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
                    {dirType ? (
                      <span className="badge badge-ok">
                        {dirType === "ambulances"
                          ? "Directory: Ambulances"
                          : dirType === "blood_banks"
                          ? "Directory: Blood Banks"
                          : dirType === "labs"
                          ? "Directory: Diagnostic Labs"
                          : "Directory: Jan Aushadhi Stores"}
                      </span>
                    ) : (
                      result.symptom_routing?.recommended_specialty &&
                      (result.symptom_routing?.routing_status === "matched" ||
                        suggested.length > 0) && (
                        <span className="badge badge-ok">
                          {isMultiSpecialty ? "Specialties" : "Specialty"}: {specialtyDisplay}
                        </span>
                      )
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

              {/* INTERACTIVE MAP (top of results, filtered to only relevant pins by default) */}
              {showMapSection && (
              <section className="card" style={{ marginBottom: 16 }}>
                <div className="card-header" style={{ marginBottom: 10 }}>
                  <div>
                    <h2>Nearby Map View</h2>
                    <p className="muted">{mapSubtitle}</p>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${showAllMapPins ? "btn-lime" : "btn-secondary"}`}
                    onClick={() => setShowAllMapPins((v) => !v)}
                  >
                    {showAllMapPins ? "Relevant Only" : "Show All Pins"}
                  </button>
                </div>
                <FacilityMap
                  hospitals={focusedMapHospitals}
                  labs={focusedMapLabs}
                  stores={focusedMapStores}
                  bloodBanks={focusedMapBloodBanks}
                  ambulances={focusedMapAmbulances}
                  coords={coords}
                  highlightedHospitalId={suggested[0]?.hospital_id || null}
                  height={270}
                  compact
                />
              </section>
              )}

              {/* 1. RECOMMENDED HOSPITALS (or DIRECT DIRECTORY CARDS) */}
              {dirType && dirItems.length > 0 && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <h2>
                        {dirType === "ambulances"
                          ? `Nearby Ambulances (${dirItems.length})`
                          : dirType === "blood_banks"
                          ? `Nearby Blood Banks (${dirItems.length})`
                          : dirType === "labs"
                          ? `Nearby Diagnostic Labs (${dirItems.length})`
                          : `Nearby Jan Aushadhi Kendras (${dirItems.length})`}
                      </h2>
                      <p className="muted">
                        Sorted by straight-line distance when location is enabled. Informational directory — call directly to confirm availability.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        onClose();
                        onNavigateTab?.(
                          dirType === "labs" ? "labs" : dirType === "stores" ? "ocr" : "emergency"
                        );
                      }}
                    >
                      Open Full Tab →
                    </button>
                  </div>
                  <div className="popout-hosp-grid">
                    {dirItems.map((it, idx) => {
                      const title = it.service_name || it.kendra_name || it.name || "Service";
                      const tel = it.tel_link || sanitizeTelHref(it.phone);
                      const maps = it.maps_url || buildMapsUrl(it.latitude, it.longitude);
                      const idKey = it.ambulance_id || it.blood_bank_id || it.lab_id || it.store_id || idx;
                      return (
                        <article className="popout-hosp-card" key={idKey}>
                          <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
                            <div className="inline-meta" style={{ marginTop: 0 }}>
                              {it.vehicle_type && <span className="badge badge-solid">{humanizeLabel(it.vehicle_type)}</span>}
                              {it.lab_type && <span className="badge badge-solid">{humanizeLabel(it.lab_type)}</span>}
                              {it.is_govt != null && (
                                <span className={`badge ${it.is_govt ? "badge-ok" : "badge-info"}`}>
                                  {it.is_govt ? "Govt" : "Private"}
                                </span>
                              )}
                              {(it.available_24x7 || it.open_24x7) && <span className="badge badge-ok">24×7</span>}
                              {it.nabl_accredited && <span className="badge badge-ok">NABL</span>}
                              {it.home_collection && <span className="badge badge-info">Home Collect</span>}
                              {it.distance_km != null && <span className="badge">{it.distance_km} km</span>}
                              {it.est_charge_per_km_inr != null && (
                                <span className="badge badge-ok">
                                  {Number(it.est_charge_per_km_inr) === 0
                                    ? "Free (Govt)"
                                    : `${formatInr(it.est_charge_per_km_inr)}/km`}
                                </span>
                              )}
                            </div>
                            <strong style={{ fontSize: "0.94rem", color: "var(--text)" }}>{title}</strong>
                            <div className="muted" style={{ fontSize: "0.78rem" }}>
                              {it.service_area || it.address || it.driver_or_desk_name || "Bhopal"}
                              {it.operating_hours ? ` · ${it.operating_hours}` : ""}
                            </div>
                            {it.phone && (
                              <div className="muted" style={{ fontSize: "0.78rem", fontWeight: 600 }}>
                                📞 {it.phone}
                              </div>
                            )}
                            <div className="hosp-card-actions" style={{ marginTop: "auto" }}>
                              {tel && (
                                <a className="btn btn-primary btn-sm" href={tel}>
                                  Call Now
                                </a>
                              )}
                              {maps && (
                                <a className="btn btn-secondary btn-sm" href={maps} target="_blank" rel="noreferrer">
                                  Map ↗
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

              {suggested.length > 0 && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <h2>Recommended Hospitals ({suggested.length})</h2>
                      <p className="muted">
                        {isMultiSpecialty
                          ? allMultiMatched
                            ? `Filtered strictly to hospitals covering all requested departments: ${specialtyDisplay}.`
                            : `No single hospital in our demo list covers all of ${specialtyDisplay} — showing closest partial matches.`
                          : "Ranked by distance, estimated cost, facilities, and scheme compatibility."}
                      </p>
                    </div>
                  </div>
                  {isMultiSpecialty && !allMultiMatched && (
                    <div className="alert alert-warn" style={{ marginBottom: 10 }}>
                      Check with individual hospitals before visiting — our 10-hospital Bhopal demo list does not have one single row listing both{" "}
                      <strong>{specialtyDisplay}</strong>.
                    </div>
                  )}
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
                              {isMultiSpecialty && (h.missing_specialties || []).length === 0 && (
                                <span className="badge badge-ok">
                                  Covers Both ({specialtyDisplay})
                                </span>
                              )}
                              {isMultiSpecialty && (h.missing_specialties || []).length > 0 && (
                                <span className="badge badge-warn">
                                  Missing: {h.missing_specialties.join(", ")}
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

              {/* 2. HOSPITALS: FEATURES vs. COST AFTER POLICIES */}
              {showHospitalComparisonSection && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 8 }}>
                    <div>
                      <h2>Hospitals: Features vs. Cost After Policies ({specialtyDisplay})</h2>
                      <p className="muted">
                        {isMultiSpecialty
                          ? hospCompare?.multi_specialty_note ||
                            `Combined same-hospital estimate for ${specialtyDisplay}. Toggle policies to recalculate out-of-pocket cost.`
                          : "Toggle 1 or multiple policies below to recalculate estimated out-of-pocket cost live."}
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

              {/* 3. COST COMPARISON ACROSS HOSPITAL CATEGORIES */}
              {showCostComparisonSection && (compLoading || comparison.length > 0) && (
                <section className="card" style={{ marginBottom: 16 }}>
                  <div className="card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <h2>Cost Comparison — {specialtyDisplay}</h2>
                      <p className="muted">
                        {isMultiSpecialty
                          ? `Combined indicative same-hospital estimate for ${specialtyDisplay} (primary estimate + extra specialist fee, meds & 50% shared diagnostics).`
                          : "Indicative ML gross pre-insurance comparison across hospital categories in Bhopal."}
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
