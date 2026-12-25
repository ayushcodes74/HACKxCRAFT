"""Safety-first EN / HI / Hinglish symptom router backed by symptom_routing.json.

Design guarantees:
1. Always scans **emergency red-flag entries first** (even in multi-symptom inputs
   like "cough and chest pain", chest_pain immediately wins -> 108 / ER mode).
2. Tolerates English, Devanagari Hindi, and Hinglish voice-to-text typos via
   token + phrase fuzzy matching (``rapidfuzz`` when installed, ``difflib`` fallback).
3. Returns safe OTC-free comfort guidance BEFORE specialty routing.
4. Never claims a definitive diagnosis or prescribes medicines.
"""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Any

from ai.data_loader import load_symptom_routing

try:
    from rapidfuzz import fuzz as _rf_fuzz
except ImportError:  # pragma: no cover
    _rf_fuzz = None

NON_DIAGNOSIS_DISCLAIMER_EN = (
    "This is NOT a medical diagnosis. General navigation guidance only — please "
    "consult a qualified doctor. In an emergency, call 108 immediately."
)
NON_DIAGNOSIS_DISCLAIMER_HI = (
    "यह कोई चिकित्सकीय निदान (diagnosis) नहीं है। यह केवल सामान्य मार्गदर्शन है — कृपया "
    "योग्य डॉक्टर से परामर्श करें। इमरजेंसी में तुरंत 108 पर कॉल करें।"
)

_HINGLISH_CUES = {
    "mujhe", "mera", "meri", "mere", "hai", "hain", "ho", "raha", "rahi", "dard",
    "khansi", "khasi", "bukhar", "bhukhar", "ghutne", "pet", "sir", "sar", "gala",
    "kaan", "kamar", "chakkar", "ulti", "dast", "seene", "chhati", "saans", "sans",
    "peshab", "jalan", "daant", "moch", "ghabrahat", "thakan", "sujan", "khujli",
    "dawai", "dawa", "ilaj", "kya", "karu", "karein", "batao", "chahiye",
    "mein", "me", "se", "ko", "ki", "ka", "bhi", "aur", "nahi",
}

_EXTRA_RED_FLAG_TERMS = [
    ("chest_pain", ["chest pain", "seene me dard", "seene mein dard", "heart attack", "chhati me dard", "सीने में दर्द"]),
    ("breathlessness", ["cant breathe", "can't breathe", "not breathing", "saans nahi aa rahi", "sans nahi aa rahi", "gasping", "सांस नहीं आ रही"]),
    ("severe_allergic_reaction", ["anaphylaxis", "throat closing", "gala band", "tongue swollen", "face swollen", "allergic shock"]),
]

_GENERIC_FUZZY_TOKENS = {
    "pain", "paining", "ache", "aching", "hurt", "hurts", "hurting",
    "in", "on", "at", "my", "the", "a", "an", "is", "are", "was", "of",
    "to", "for", "and", "or", "with", "while", "have", "having", "has",
    "feel", "feeling", "very", "bad", "severe", "mild", "side", "left",
    "right", "upper", "lower", "after", "all", "time", "from", "since",
    "me", "mein", "ka", "ki", "ke", "ko", "se", "hai", "hain", "ho",
    "raha", "rahi", "mujhe", "mera", "meri", "mere", "dard", "lag",
    "bhi", "aur", "aa",
    "दर्द", "में", "का", "की", "के", "को", "से", "है", "हैं", "हो",
    "रहा", "रही", "मुझे", "मेरा", "मेरी", "मेरे", "लग", "भी", "और",
}

_GLOBAL_CRITICAL_PHRASES = [
    "unconscious", "passed out", "behosh", "बेहोश", "heavy bleeding", "uncontrolled bleeding",
    "bahut khoon", "बहुत खून", "seizure", "daura", "दौरा", "suicide", "kill myself",
    "self harm", "आत्महत्या", "खुद को नुकसान", "poison", "zeher", "ज़हर",
]

# Maps symptom_routing.json specialties to Bhopal hospitals.csv search label
HOSPITAL_SPECIALTY_BRIDGE = {
    "General Medicine": "General Medicine",
    "Emergency Medicine": "Emergency",
    "General Surgery": "General Surgery",
    "Dentistry": "Dentistry",
}


def detect_language(text: str, preferred: str | None = None) -> str:
    """Return ``'hi'`` for Devanagari or strong Hinglish text, else ``'en'``."""
    if preferred in {"en", "hi"}:
        return preferred
    # Devanagari Unicode block
    if any("\u0900" <= ch <= "\u097f" for ch in text):
        return "hi"
    tokens = re.findall(r"[a-z]+", text.lower())
    if not tokens:
        return "en"
    hinglish_hits = sum(1 for t in tokens if t in _HINGLISH_CUES)
    if hinglish_hits >= 2 or (len(tokens) <= 4 and hinglish_hits >= 1):
        return "hi"
    return "en"


def _normalize(text: str) -> str:
    text = text.strip().lower()
    # Keep letters (including Devanagari), digits, and spaces
    text = re.sub(r"[^\w\s\u0900-\u097f]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _token_fuzzy_matches(kw_tok: str, q_tok: str) -> bool:
    if kw_tok == q_tok:
        return True
    # Short tokens (e.g. "ear", "eye", "arm", "leg") must match exactly to avoid cross-organ hits.
    if len(kw_tok) <= 3:
        return False
    if _rf_fuzz is not None:
        return float(_rf_fuzz.ratio(kw_tok, q_tok)) >= 80.0
    return SequenceMatcher(None, kw_tok, q_tok).ratio() * 100.0 >= 80.0


def _similarity(query_norm: str, keyword_norm: str) -> float:
    if not query_norm or not keyword_norm:
        return 0.0
    # Exact phrase / word-boundary check first
    if keyword_norm.isascii():
        if re.search(rf"\b{re.escape(keyword_norm)}\b", query_norm):
            return 100.0
    else:
        if keyword_norm in query_norm:
            return 100.0

    # For very short ASCII keywords avoid spurious substring hits
    if keyword_norm.isascii() and len(keyword_norm) < 4:
        return 0.0

    kw_tokens = keyword_norm.split()
    q_tokens = query_norm.split()

    if len(kw_tokens) == 1:
        # Exclude generic filler words (e.g. "pain") so they cannot fuzzy-match unrelated terms like "sprain".
        candidates = (
            q_tokens
            if keyword_norm in _GENERIC_FUZZY_TOKENS
            else [w for w in q_tokens if w not in _GENERIC_FUZZY_TOKENS]
        )
        if _rf_fuzz is not None:
            return max((float(_rf_fuzz.ratio(keyword_norm, w)) for w in candidates), default=0.0)
        return max((SequenceMatcher(None, keyword_norm, w).ratio() * 100.0 for w in candidates), default=0.0)

    # Multi-word fuzzy match guard: at least one non-generic content token must match
    # so phrases sharing only stopwords ("pain in my ear" vs "pain in my arm") cannot collide.
    content_tokens = [t for t in kw_tokens if t not in _GENERIC_FUZZY_TOKENS]
    if content_tokens:
        has_content_hit = any(
            _token_fuzzy_matches(ct, qt) for ct in content_tokens for qt in q_tokens
        )
        if not has_content_hit:
            return 0.0

    if _rf_fuzz is not None:
        # Partial ratio catches keywords embedded inside longer sentences
        p_score = float(_rf_fuzz.partial_ratio(keyword_norm, query_norm))
        t_score = float(_rf_fuzz.token_set_ratio(keyword_norm, query_norm))
        return max(t_score * 0.96, p_score * 0.92)
    return SequenceMatcher(None, keyword_norm, query_norm).ratio() * 100.0


def _score_entry(query_norm: str, entry: dict[str, Any]) -> tuple[float, list[str]]:
    keywords = list(entry.get("symptom_keywords_en", [])) + list(entry.get("symptom_keywords_hi", []))
    best = 0.0
    matched: list[str] = []
    for kw in keywords:
        sc = _similarity(query_norm, _normalize(kw))
        if sc >= 82.0:
            matched.append(kw)
        if sc > best:
            best = sc
    # Slight preference for longer exact multi-word phrases (e.g. "knee pain" > "pain")
    if best == 100.0 and matched:
        bonus = min(max(len(m) for m in matched) * 0.05, 1.5)
        best += bonus
    return best, matched[:4]


def route_symptom(
    query: str,
    preferred_lang: str | None = None,
) -> dict[str, Any]:
    """Match EN/HI/Hinglish text safely with red-flag priority."""
    lang = detect_language(query, preferred=preferred_lang)
    disclaimer = NON_DIAGNOSIS_DISCLAIMER_HI if lang == "hi" else NON_DIAGNOSIS_DISCLAIMER_EN
    query_norm = _normalize(query)
    entries = load_symptom_routing()
    by_id = {e["id"]: e for e in entries}

    if not query_norm:
        return {
            "routing_status": "cannot_determine",
            "lang": lang,
            "matched_id": None,
            "matched_keywords": [],
            "match_score": 0.0,
            "is_emergency_red_flag": False,
            "recommended_specialty": None,
            "hospital_search_specialty": None,
            "safe_home_remedy": None,
            "red_flag_warning": None,
            "emergency_helpline": "108",
            "action_hint": "ask_clarifying_question",
            "disclaimer": disclaimer,
            "source": "curated_public",
            "data_status": "synthetic",
        }

    # 1. Global critical emergency phrases (unconscious, severe bleeding, self-harm, poison)
    for phrase in _GLOBAL_CRITICAL_PHRASES:
        p_norm = _normalize(phrase)
        if p_norm in query_norm:
            is_mental = phrase in {"suicide", "kill myself", "self harm", "आत्महत्या", "खुद को नुकसान"}
            helpline = "108 / Tele-MANAS 14416" if is_mental else "108"
            msg_en = (
                "Call 108 or Tele-MANAS 14416 (free, 24x7) immediately. You are not alone — please reach out to a trusted person right now."
                if is_mental
                else "This sounds like a medical emergency. Call 108 immediately or go to the nearest emergency hospital. Do not wait or try home remedies."
            )
            msg_hi = (
                "कृपया तुरंत 108 या टेली-मानस 14416 (निःशुल्क, 24x7) पर कॉल करें। अभी किसी भरोसेमंद व्यक्ति से बात करें।"
                if is_mental
                else "यह गंभीर इमरजेंसी हो सकती है। तुरंत 108 पर कॉल करें या नज़दीकी इमरजेंसी अस्पताल जाएं। घरेलू नुस्खे न आज़माएं।"
            )
            return {
                "routing_status": "matched",
                "lang": lang,
                "matched_id": "critical_mental_crisis" if is_mental else "critical_emergency",
                "matched_keywords": [phrase],
                "match_score": 100.0,
                "is_emergency_red_flag": True,
                "recommended_specialty": "Psychiatry" if is_mental else "Emergency Medicine",
                "hospital_search_specialty": "Emergency",
                "safe_home_remedy": msg_hi if lang == "hi" else msg_en,
                "red_flag_warning": msg_hi if lang == "hi" else msg_en,
                "emergency_helpline": helpline,
                "action_hint": "open_emergency_tab",
                "disclaimer": disclaimer,
                "source": "curated_public",
                "data_status": "synthetic",
            }

    # 2. Check all emergency red-flag symptom entries FIRST (and extra voice phrases)
    red_flag_hits: list[tuple[float, dict[str, Any], list[str]]] = []
    for entry in entries:
        if entry.get("is_emergency_red_flag"):
            sc, kws = _score_entry(query_norm, entry)
            if sc >= 84.0:
                red_flag_hits.append((sc, entry, kws))
    for entry_id, extra_phrases in _EXTRA_RED_FLAG_TERMS:
        entry = by_id.get(entry_id)
        if not entry:
            continue
        for ep in extra_phrases:
            sc = _similarity(query_norm, _normalize(ep))
            if sc >= 85.0:
                red_flag_hits.append((sc, entry, [ep]))

    if red_flag_hits:
        red_flag_hits.sort(key=lambda x: x[0], reverse=True)
        best_score, entry, kws = red_flag_hits[0]
        spec = entry["recommended_specialty"]
        return {
            "routing_status": "matched",
            "lang": lang,
            "matched_id": entry["id"],
            "matched_keywords": kws,
            "match_score": round(min(best_score, 100.0), 1),
            "is_emergency_red_flag": True,
            "recommended_specialty": spec,
            "hospital_search_specialty": HOSPITAL_SPECIALTY_BRIDGE.get(spec, spec),
            "safe_home_remedy": entry["safe_home_remedy_hi"] if lang == "hi" else entry["safe_home_remedy_en"],
            "red_flag_warning": entry["red_flag_warning_hi"] if lang == "hi" else entry["red_flag_warning_en"],
            "emergency_helpline": "108",
            "action_hint": "open_emergency_tab",
            "disclaimer": disclaimer,
            "source": "curated_public",
            "data_status": "synthetic",
        }

    # 3. Check all non-emergency symptom entries
    # Also check voice-typo aliases (e.g., "khasi" -> "khansi", "ghutno" -> "ghutne", "bhukhar" -> "bukhar")
    typo_aliases = {
        "khasi": "cough",
        "kansi": "cough",
        "khaansi": "cough",
        "bhukhar": "fever",
        "bukhaar": "fever",
        "fevar": "fever",
        "feaver": "fever",
        "ghutno": "knee_pain",
        "ghutna": "knee_pain",
        "haddee": "bone_joint_pain",
        "jodo": "bone_joint_pain",
        "sirdard": "headache",
        "sardard": "headache",
        "sar": None,
        "acidity": "acidity",
        "gas": "stomach_pain",
    }
    scored: list[tuple[float, dict[str, Any], list[str]]] = []
    for entry in entries:
        sc, kws = _score_entry(query_norm, entry)
        if sc >= 82.0:
            scored.append((sc, entry, kws))

    # Always run joined/compound Hinglish & Hindi phrase aliases so multi-symptom queries
    # like "mujhe petdard aur bukhar h" catch BOTH symptoms instead of only the spaced word.
    phrase_aliases = {
        "sar dard": "headache",
        "sardard": "headache",
        "sir dard": "headache",
        "sirdard": "headache",
        "pet dard": "stomach_pain",
        "petdard": "stomach_pain",
        "pet me dard": "stomach_pain",
        "pet mein dard": "stomach_pain",
        "ghutne dard": "knee_pain",
        "ghutnedard": "knee_pain",
        "ghutno me dard": "knee_pain",
        "ghutno mein dard": "knee_pain",
        "kamar dard": "back_pain",
        "kamardard": "back_pain",
        "kamar me dard": "back_pain",
        "daant dard": "toothache",
        "daantdard": "toothache",
        "dant dard": "toothache",
        "dantdard": "toothache",
        "kaan dard": "ear_pain",
        "kaandard": "ear_pain",
        "kaan me dard": "ear_pain",
        "gala dard": "sore_throat",
        "galadard": "sore_throat",
        "gale me dard": "sore_throat",
        "पेटदर्द": "stomach_pain",
        "सिरदर्द": "headache",
        "कमरदर्द": "back_pain",
        "घुटनेदर्द": "knee_pain",
        "दांतदर्द": "toothache",
        "कानदर्द": "ear_pain",
        "गलेदर्द": "sore_throat",
    }
    matched_ids = {e["id"] for _, e, _ in scored}
    for phr, target_id in phrase_aliases.items():
        if phr in query_norm and target_id in by_id and target_id not in matched_ids:
            scored.append((92.0, by_id[target_id], [phr]))
            matched_ids.add(target_id)

    # Also check voice-typo token aliases even if another symptom already matched
    q_tokens = query_norm.split()
    for tok in q_tokens:
        mapped_id = typo_aliases.get(tok)
        if mapped_id and mapped_id in by_id and mapped_id not in matched_ids:
            scored.append((86.0, by_id[mapped_id], [tok]))
            matched_ids.add(mapped_id)

    if scored:
        # Deduplicate keeping highest score per symptom ID
        best_by_id: dict[str, tuple[float, dict[str, Any], list[str]]] = {}
        for item in scored:
            sid = item[1]["id"]
            if sid not in best_by_id or item[0] > best_by_id[sid][0]:
                best_by_id[sid] = item
        unique_scored = sorted(best_by_id.values(), key=lambda x: x[0], reverse=True)
        best_score, entry, kws = unique_scored[0]
        spec = entry["recommended_specialty"]

        # Collect unique ordered specialties across all matched symptoms
        matched_specialties: list[str] = []
        matched_symptoms: list[dict[str, Any]] = []
        all_kws: list[str] = []
        for sc_i, e_i, kws_i in unique_scored[:4]:
            sp_i = e_i["recommended_specialty"]
            if sp_i not in matched_specialties:
                matched_specialties.append(sp_i)
            for kw in kws_i:
                if kw not in all_kws:
                    all_kws.append(kw)
            matched_symptoms.append(
                {
                    "id": e_i["id"],
                    "specialty": sp_i,
                    "hospital_search_specialty": HOSPITAL_SPECIALTY_BRIDGE.get(sp_i, sp_i),
                    "match_score": round(min(sc_i, 100.0), 1),
                    "matched_keywords": kws_i,
                    "safe_home_remedy": e_i["safe_home_remedy_hi"] if lang == "hi" else e_i["safe_home_remedy_en"],
                    "red_flag_warning": e_i["red_flag_warning_hi"] if lang == "hi" else e_i["red_flag_warning_en"],
                }
            )

        # Put primary non-general specialty first when combining a specialist + General Medicine
        # (so e.g. stomach_pain + fever lists Gastroenterology + General Medicine)
        ordered_specs = list(matched_specialties)
        if len(ordered_specs) > 1 and ordered_specs[0] == "General Medicine":
            non_gen = [s for s in ordered_specs if s != "General Medicine"]
            if non_gen:
                ordered_specs = non_gen + ["General Medicine"]
                spec = ordered_specs[0]

        secondary_ids = [e["id"] for _, e, _ in unique_scored[1:]][:3]
        combined_remedy = (
            entry["safe_home_remedy_hi"] if lang == "hi" else entry["safe_home_remedy_en"]
        )
        combined_red_flag = (
            entry["red_flag_warning_hi"] if lang == "hi" else entry["red_flag_warning_en"]
        )
        if len(matched_symptoms) >= 2:
            distinct_remedies: list[str] = []
            for ms in matched_symptoms[:2]:
                rem = (ms.get("safe_home_remedy") or "").strip()
                if rem and rem not in distinct_remedies:
                    distinct_remedies.append(rem)
            if distinct_remedies:
                combined_remedy = " ".join(distinct_remedies)

        return {
            "routing_status": "matched",
            "lang": lang,
            "matched_id": entry["id"],
            "secondary_matches": secondary_ids,
            "matched_specialties": ordered_specs,
            "matched_symptoms": matched_symptoms,
            "matched_keywords": all_kws[:6],
            "match_score": round(min(best_score, 100.0), 1),
            "is_emergency_red_flag": False,
            "recommended_specialty": spec,
            "hospital_search_specialty": HOSPITAL_SPECIALTY_BRIDGE.get(spec, spec),
            "safe_home_remedy": combined_remedy,
            "red_flag_warning": combined_red_flag,
            "emergency_helpline": "108",
            "action_hint": "compare_hospitals",
            "disclaimer": disclaimer,
            "source": "curated_public",
            "data_status": "synthetic",
        }

    # 4. Safe fallback — never guess a diagnosis
    fallback_en = (
        "I couldn't match a specific symptom safely. Could you describe where the discomfort is, "
        "how long it has lasted, and whether you have fever or trouble breathing? For general "
        "concerns, a General Medicine physician is usually the safest starting point."
    )
    fallback_hi = (
        "मुझे सटीक लक्षण समझ नहीं आया। कृपया बताएं तकलीफ कहां है, कितने दिन से है, और क्या बुखार "
        "या सांस में दिक्कत है? सामान्य समस्या के लिए पहले जनरल मेडिसिन डॉक्टर से मिलना सुरक्षित रहता है।"
    )
    return {
        "routing_status": "cannot_determine",
        "lang": lang,
        "matched_id": None,
        "matched_keywords": [],
        "match_score": 0.0,
        "is_emergency_red_flag": False,
        "recommended_specialty": "General Medicine",
        "hospital_search_specialty": "General Medicine",
        "safe_home_remedy": fallback_hi if lang == "hi" else fallback_en,
        "red_flag_warning": None,
        "emergency_helpline": "108",
        "action_hint": "ask_clarifying_question",
        "disclaimer": disclaimer,
        "source": "curated_public",
        "data_status": "synthetic",
    }
