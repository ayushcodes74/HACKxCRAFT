"""AI Medical Report Summarizer + Fraud / Overcharge / Health Myth Guard.

Covers two key HackXCraft PDF Advanced Innovation Challenges:
1. **Medical Report Summarization:** Deterministic reference-range parsing for
   16 common lab markers first (no LLM math errors!), then a 3-bullet EN/HI
   plain-language non-diagnostic summary (Groq/OpenRouter with offline template).
2. **Fraudulent / Unreliable Healthcare Information Detection:**
   - Bill overcharge / inflated-quote detector comparing scanned line items
     against Bhopal ``lab_test_prices.csv``, ``medicines_jan_aushadhi.csv``, and
     ``treatment_costs.csv`` benchmarks (``>1.5x`` caution, ``>2.0x`` high_alert).
   - Health myth & unsafe self-medication detector catching fake cures,
     stopping prescribed medicines, leftover antibiotics, and unsafe remedies.
"""

from __future__ import annotations

import re
from typing import Any

from ai.data_loader import load_lab_test_prices, load_medicines, load_treatment_costs

try:
    from rapidfuzz import fuzz as _rf_fuzz
except ImportError:  # pragma: no cover
    _rf_fuzz = None

SUMMARY_DISCLAIMER_EN = (
    "Indicative plain-language summary only — NOT a medical diagnosis. Reference "
    "ranges vary by lab, age, and sex. Always review reports with a qualified doctor."
)
SUMMARY_DISCLAIMER_HI = (
    "यह केवल सामान्य भाषा में सारांश है — चिकित्सकीय निदान नहीं। सामान्य सीमाएं लैब, उम्र और "
    "लिंग के अनुसार बदल सकती हैं। रिपोर्ट हमेशा योग्य डॉक्टर से जांचवाएं।"
)
MYTH_DISCLAIMER_EN = (
    "Safety guidance only — NOT a medical diagnosis. Always consult a qualified doctor "
    "before changing prescribed treatment or trying home remedies."
)
MYTH_DISCLAIMER_HI = (
    "यह केवल सामान्य सुरक्षा जानकारी है — चिकित्सकीय निदान नहीं। किसी भी दवा को बदलने या "
    "घरेलू नुस्खा अपनाने से पहले योग्य डॉक्टर से सलाह लें।"
)

# Indicative adult reference ranges (marker_name, regex_aliases, low, high, unit)
LAB_REFERENCE_RANGES: list[dict[str, Any]] = [
    {"marker": "Hemoglobin", "patterns": [r"ha?emoglobin", r"\bhb\b"], "low": 12.0, "high": 17.5, "unit": "g/dL"},
    {"marker": "WBC Count", "patterns": [r"wbc(?:\s+count)?", r"total\s+leukocyte", r"\btlc\b"], "low": 4000.0, "high": 11000.0, "unit": "/uL"},
    {"marker": "Platelets", "patterns": [r"platelet(?:s|\s+count)?", r"\bplt\b"], "low": 150000.0, "high": 450000.0, "unit": "/uL"},
    {"marker": "Fasting Blood Sugar", "patterns": [r"fasting\s+blood\s+(?:sugar|glucose)", r"\bfbs\b"], "low": 70.0, "high": 100.0, "unit": "mg/dL"},
    {"marker": "HbA1c", "patterns": [r"hba1c", r"glycated\s+ha?emoglobin"], "low": 4.0, "high": 5.6, "unit": "%"},
    {"marker": "Total Cholesterol", "patterns": [r"total\s*cholesterol"], "low": 125.0, "high": 200.0, "unit": "mg/dL"},
    {"marker": "LDL Cholesterol", "patterns": [r"\bldl\b(?:\s+cholesterol)?"], "low": 0.0, "high": 100.0, "unit": "mg/dL"},
    {"marker": "HDL Cholesterol", "patterns": [r"\bhdl\b(?:\s+cholesterol)?"], "low": 40.0, "high": 100.0, "unit": "mg/dL"},
    {"marker": "Triglycerides", "patterns": [r"triglycerides?"], "low": 0.0, "high": 150.0, "unit": "mg/dL"},
    {"marker": "Creatinine", "patterns": [r"(?:serum\s+)?creatinine"], "low": 0.6, "high": 1.3, "unit": "mg/dL"},
    {"marker": "Blood Urea", "patterns": [r"blood\s+urea", r"\bbun\b"], "low": 7.0, "high": 20.0, "unit": "mg/dL"},
    {"marker": "TSH", "patterns": [r"thyroid\s+stimulating\s+hormone", r"\btsh\b"], "low": 0.4, "high": 4.0, "unit": "uIU/mL"},
    {"marker": "Total Bilirubin", "patterns": [r"(?:total\s+)?bilirubin"], "low": 0.1, "high": 1.2, "unit": "mg/dL"},
    {"marker": "SGOT (AST)", "patterns": [r"\bsgot\b", r"\bast\b"], "low": 5.0, "high": 40.0, "unit": "U/L"},
    {"marker": "SGPT (ALT)", "patterns": [r"\bsgpt\b", r"\balt\b"], "low": 7.0, "high": 56.0, "unit": "U/L"},
    {"marker": "Vitamin D (25-OH)", "patterns": [r"vitamin\s*d(?:\s*\(?25-?oh\)?)?", r"25-?oh\s+vit(?:amin)?\s*d"], "low": 30.0, "high": 100.0, "unit": "ng/mL"},
]

MYTH_RULES: list[dict[str, Any]] = [
    {
        "id": "miracle_cure",
        "severity": "high",
        "keywords": [
            "guaranteed cure", "100% cure", "cure in 24 hours", "cure in 2 days",
            "miracle cure", "secret remedy", "cure cancer", "cure dengue", "cure diabetes",
            "garlic cure", "papaya cures dengue", "cow urine cures", "gomutra cures",
            "pakka ilaj", "chamatkari", "100% ilaj", "गारंटी से ठीक", "चमत्कारी इलाज",
            "लहसुन से डेंगू", "कैंसर का घरेलू इलाज", "शुगर जड़ से खत्म",
        ],
        "patterns": [
            r"\b(?:garlic|papaya(?:\s+leaf)?|cow\s+urine|gomutra|haldi|turmeric|lemon)\b.{0,24}\bcures?\b.{0,18}\b(?:dengue|cancer|diabetes|sugar|covid|heart\s+disease|asthma|tb)\b",
            r"\bcures?\s+(?:dengue|cancer|diabetes|heart\s+disease|covid|tb)\b",
            r"\b(?:100%|guaranteed|instant|miracle)\s+(?:permanent\s+)?cure\b",
            r"\bcures?\s+(?:it\s+|this\s+|everything\s+)?in\s+\d+\s*(?:hours?|hrs?|days?|minutes?)\b",
        ],
        "warning_en": "Be cautious: claims of guaranteed, instant, or home-remedy cures for serious illnesses (like dengue, diabetes, heart disease, or cancer) are medically unverified. Do not delay qualified medical evaluation.",
        "warning_hi": "सावधान: डेंगू, डायबिटीज़, हृदय रोग या कैंसर जैसी गंभीर बीमारियों के लिए 'गारंटी' या तुरंत घरेलू इलाज के दावे चिकित्सकीय रूप से प्रमाणित नहीं होते। योग्य डॉक्टर से जांच में देरी न करें।",
    },
    {
        "id": "stop_prescribed_meds",
        "severity": "high",
        "keywords": [
            "stop insulin", "stop bp medicine", "stop my bp", "stop bp tablet",
            "stop diabetes pill", "stop taking medicine", "quit my medicine",
            "replace insulin", "dawai band kar", "dawa band",
            "insuline band", "bp ki goli band", "दवा बंद कर", "इंसुलिन बंद",
        ],
        "patterns": [
            r"\b(?:stop|quit|skip|replace)\s+(?:taking\s+)?(?:my\s+|your\s+|the\s+)?insulin\b",
            r"\b(?:stop|quit|skip|replace)\s+(?:taking\s+)?(?:my\s+|your\s+|the\s+)?(?:bp|blood\s+pressure|diabetes|sugar|thyroid|heart|prescribed)\s+(?:tablets?|pills?|meds?|medicines?|drugs?|goli)\b",
            r"\b(?:bp|blood\s+pressure|diabetes|sugar|thyroid|heart)\s+(?:tablets?|pills?|meds?|medicines?|ki\s+goli)\s+band\b",
        ],
        "warning_en": "Do not stop, skip, or replace doctor-prescribed medicines (such as insulin, BP, thyroid, or heart tablets) on your own. Always discuss changes with your prescribing doctor.",
        "warning_hi": "डॉक्टर की दी हुई दवाइयां (जैसे इंसुलिन, बीपी, थायरॉइड या दिल की गोली) अपनी मर्ज़ी से बंद या बदलें नहीं। किसी भी बदलाव से पहले अपने डॉक्टर से सलाह लें।",
    },
    {
        "id": "self_antibiotics",
        "severity": "medium",
        "keywords": [
            "leftover antibiotic", "old antibiotic", "take augmentin without", "take azithromycin without",
            "take azee without", "antibiotic for viral", "antibiotic for cold",
            "purani antibiotic", "bina doctor antibiotic", "पुरानी एंटीबायोटिक", "बिना डॉक्टर एंटीबायोटिक",
        ],
        "patterns": [
            r"\b(?:leftover|old|remaining|extra|previous)\s+(?:course\s+of\s+)?antibiotics?\b",
            r"\b(?:take|use|start)\s+(?:augmentin|azithromycin|azee|amoxicillin|cipro\w*|antibiotics?)\s+without\s+(?:a\s+)?(?:doctor|prescription)\b",
            r"\bantibiotics?\s+for\s+(?:a\s+|my\s+)?(?:viral|cold|flu|cough)\b",
        ],
        "warning_en": "Avoid taking leftover or unprescribed antibiotics. Antibiotics do not treat viral infections (like most colds/coughs) and self-medication can cause resistance or side effects.",
        "warning_hi": "पुरानी बची हुई या बिना डॉक्टर की सलाह के एंटीबायोटिक न लें। अधिकतर सर्दी-खांसी वायरल होती है और एंटीबायोटिक से ठीक नहीं होती; इससे साइड इफेक्ट व रेज़िस्टेंस का खतरा बढ़ता है।",
    },
    {
        "id": "unsafe_home_remedy",
        "severity": "medium",
        "keywords": [
            "toothpaste on burn", "ice on burn", "butter on burn", "ghee on burn",
            "haldi on burn", "oil in ear", "garlic oil in ear", "rose water in eye",
            "urine in eye", "drop leftover eye", "जले पर टूथपेस्ट", "जले पर बर्फ",
            "कान में तेल", "आंख में गुलाबजल", "बची हुई आई ड्रॉप",
        ],
        "patterns": [
            r"\b(?:toothpaste|colgate|ice(?:\s+cubes?)?|butter|ghee|haldi|turmeric|oil|baking\s+soda|ink|onion|potato)\s+on\s+(?:a\s+|an\s+|the\s+|my\s+|your\s+|minor\s+|small\s+|fresh\s+){0,3}burns?\b",
            r"\b(?:oil|garlic\s+oil|mustard\s+oil|sarson\s+ka\s+tel)\s+in\s+(?:my\s+|your\s+|the\s+|a\s+)?ears?\b",
            r"\b(?:rose\s+water|gulab\s*jal|urine|leftover\s+eye\s*drops?)\s+in\s+(?:my\s+|your\s+|the\s+|a\s+)?eyes?\b",
            r"\b(?:cut|suck|tie\s+tight|tourniquet)\b.{0,20}\bsnake\s*bite\b",
            r"जले\s+पर\s+(?:टूथपेस्ट|बर्फ|घी|मक्खन|हल्दी|तेल)",
            r"कान\s+में\s+(?:गर्म\s+|सरसों\s+का\s+)?तेल",
        ],
        "warning_en": "This home remedy can cause irritation, infection, or tissue damage. For minor burns use cool running tap water only; keep oil/objects out of ears and unprescribed liquids out of eyes.",
        "warning_hi": "यह घरेलू नुस्खा जलन, संक्रमण या नुकसान पहुंचा सकता है। हल्के जलने पर केवल ठंडा बहता पानी डालें; कान में तेल या कुछ भी न डालें और आंखों में बिना सलाह की ड्रॉप/गुलाबजल न डालें।",
    },
]


def _extract_number_near(text: str, end_idx: int) -> float | None:
    """Grab the first realistic numeric value shortly after a lab marker name, honoring Indian/lab units."""
    window = text[end_idx : end_idx + 45]
    # Remove parenthesized marker tags like (25-OH) before reading numeric value
    window = re.sub(r"\([^)]*\)", " ", window)
    match = re.search(
        r"[:=\-\s]{0,6}(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(lakhs?|lacs?|thousands?|k/u?l|x\s*10\^?3|×\s*10\^?3|x10³|×10³)?",
        window,
        re.IGNORECASE,
    )
    if not match:
        return None
    raw_num = match.group(1).replace(",", "")
    try:
        val = float(raw_num)
    except ValueError:
        return None
    unit_hint = (match.group(2) or "").lower().replace(" ", "")
    if unit_hint in {"lakh", "lakhs", "lac", "lacs"}:
        val *= 100000.0
    elif unit_hint in {"thousand", "thousands", "k/ul", "k/l", "x10^3", "x103", "×10^3", "×103", "x10³", "×10³"}:
        val *= 1000.0
    return val


def parse_lab_markers(ocr_text: str) -> list[dict[str, Any]]:
    """Deterministically extract & flag lab marker values against reference ranges."""
    findings: list[dict[str, Any]] = []
    seen_markers: set[str] = set()
    lines = ocr_text.splitlines() if ocr_text else []

    for line in lines:
        line_low = line.lower()
        for ref in LAB_REFERENCE_RANGES:
            if ref["marker"] in seen_markers:
                continue
            for pat in ref["patterns"]:
                m = re.search(pat, line_low)
                if not m:
                    continue
                val = _extract_number_near(line, m.end())
                if val is None:
                    continue
                # Guard against matching age/date fragments like "2026" on Hemoglobin line
                if ref["marker"] == "Hemoglobin" and val > 30:
                    continue
                if ref["marker"] == "HbA1c" and val > 25:
                    continue
                if val < ref["low"]:
                    flag = "low"
                elif val > ref["high"]:
                    flag = "high"
                else:
                    flag = "normal"
                findings.append(
                    {
                        "marker": ref["marker"],
                        "value": val,
                        "unit": ref["unit"],
                        "ref_low": ref["low"],
                        "ref_high": ref["high"],
                        "status": flag,
                        "source_line": line.strip(),
                    }
                )
                seen_markers.add(ref["marker"])
                break
    return findings


def _summarize_narrative_report(
    ocr_text: str,
    lang: str = "en",
    llm_client=None,
) -> dict[str, Any]:
    """Summarize non-tabular clinical/imaging/endoscopy/discharge reports safely."""
    clean_text = (ocr_text or "").strip()
    if llm_client is not None and len(clean_text) >= 40:
        lang_name = "Hindi (Devanagari)" if lang == "hi" else "simple English"
        prompt = (
            f"Summarize this medical report OCR text in EXACTLY 3 concise, plain-language bullets in {lang_name}.\n"
            "Rules:\n"
            "- Bullet 1: Report type and key findings/impression ONLY from the text (ignore garbled tokens, do not invent missing text).\n"
            "- Bullet 2: Possible conditions/items mentioned in the report for doctor review (explicitly state they are NOT a confirmed diagnosis).\n"
            "- Bullet 3: Recommended follow-up tests/advice mentioned in the report + which specialist to consult + 1-2 questions to ask the doctor.\n"
            'Return JSON: {"bullets": ["...", "...", "..."]}.\n'
            f"OCR text:\n{clean_text[:5000]}"
        )
        llm_res = llm_client.complete_json(
            system_prompt="You are a careful healthcare report summarizer. Never diagnose, prescribe, or fabricate missing findings.",
            user_prompt=prompt,
        )
        if llm_res and isinstance(llm_res.get("bullets"), list) and len(llm_res["bullets"]) == 3:
            return {
                "lang": lang,
                "report_kind": "narrative_clinical",
                "parsed_markers": [],
                "normal_count": 0,
                "abnormal_count": 0,
                "summary_bullets": [str(b).strip() for b in llm_res["bullets"]],
                "summary_engine": f"llm_{llm_res.get('_provider', 'cloud')}",
                "disclaimer": SUMMARY_DISCLAIMER_HI if lang == "hi" else SUMMARY_DISCLAIMER_EN,
                "data_status": "ocr_narrative_summary",
            }

    # Offline fallback: pull key finding / advice lines instead of claiming "no markers detected"
    lines = [ln.strip() for ln in clean_text.splitlines() if ln.strip()]
    key_lines = [
        ln for ln in lines
        if re.search(
            r"(impression|summary|possibilit|finding|ulcer|bleed|normal|cross|adv|recommend|x-?ray|xray|endoscop|biopsy|ct|mri|ultrasound|ibd|ischemic)",
            ln,
            re.I,
        )
    ]
    adv_lines = [
        ln for ln in lines
        if re.search(r"(adv|recommend|x-?ray|xray|review|follow|repeat|biopsy|consult)", ln, re.I)
    ]
    excerpt = " | ".join(key_lines[:4]) if key_lines else (lines[0][:220] if lines else "")
    adv_excerpt = " | ".join(adv_lines[:3]) if adv_lines else ""

    if lang == "hi":
        b1 = (
            f"यह एक नैदानिक / इमेजिंग रिपोर्ट लगती है (सामान्य ब्लड-पैनल मानक नहीं)। मुख्य पंक्तियां: {excerpt}"
            if excerpt
            else "यह एक नैदानिक रिपोर्ट है, लेकिन स्पष्ट पाठ नहीं निकाला जा सका।"
        )
        b2 = (
            f"रिपोर्ट में दिए गए संभावित अगले कदम / सलाह: {adv_excerpt}"
            if adv_excerpt
            else "कोई स्पष्ट टेस्ट सलाह नहीं पढ़ी गई — पूरी रिपोर्ट (और यदि धुंधली हो तो Gemini विज़न विकल्प) डॉक्टर को दिखाएं।"
        )
        b3 = "डॉक्टर से पूछने योग्य सवाल: रिपोर्ट के मुख्य निष्कर्षों का क्या अर्थ है और कौन-सा अगला टेस्ट या विशेषज्ञ परामर्श आवश्यक है?"
        disclaimer = SUMMARY_DISCLAIMER_HI
    else:
        b1 = (
            f"This appears to be a narrative/imaging report (not a numeric blood panel). Key extracted lines: {excerpt}"
            if excerpt
            else "This appears to be a clinical report, though key lines could not be clearly parsed."
        )
        b2 = (
            f"Advice / follow-up items detected: {adv_excerpt}"
            if adv_excerpt
            else "No specific follow-up test line was cleanly parsed — enable opt-in Cloud Vision fallback if text looks compressed or handwritten."
        )
        b3 = "Suggested question for your doctor: What do these findings mean for my next step, and which specialist review or follow-up test should be prioritized?"
        disclaimer = SUMMARY_DISCLAIMER_EN

    return {
        "lang": lang,
        "report_kind": "narrative_clinical",
        "parsed_markers": [],
        "normal_count": 0,
        "abnormal_count": 0,
        "summary_bullets": [b1, b2, b3],
        "summary_engine": "narrative_section_extractor",
        "disclaimer": disclaimer,
        "data_status": "ocr_narrative_excerpt",
    }


def summarize_lab_report(
    ocr_text: str,
    lang: str = "en",
    llm_client=None,
) -> dict[str, Any]:
    """Produce a safe 3-bullet EN/HI summary from numeric lab panels OR narrative clinical reports."""
    findings = parse_lab_markers(ocr_text)
    if not findings and len((ocr_text or "").strip()) >= 40:
        return _summarize_narrative_report(ocr_text, lang=lang, llm_client=llm_client)

    normal = [f for f in findings if f["status"] == "normal"]
    abnormal = [f for f in findings if f["status"] in {"low", "high"}]

    if lang == "hi":
        b1 = (
            "सामान्य सीमा के भीतर: "
            + (", ".join(f"{f['marker']} ({f['value']} {f['unit']})" for f in normal) if normal else "कोई स्पष्ट सामान्य मानक पहचाना नहीं गया।")
        )
        b2 = (
            "सामान्य सीमा से बाहर (डॉक्टर से चर्चा योग्य): "
            + (
                ", ".join(
                    f"{f['marker']} {f['value']} {f['unit']} ({'कम' if f['status']=='low' else 'ज़्यादा'}, सीमा {f['ref_low']}-{f['ref_high']})"
                    for f in abnormal
                )
                if abnormal
                else "पहचाने गए मानकों में कोई असामान्य वैल्यू नहीं मिली।"
            )
        )
        b3 = (
            "डॉक्टर से पूछने योग्य सवाल: क्या इन मानकों के आधार पर जीवनशैली बदलाव, दोहराने वाला टेस्ट, या किसी विशेषज्ञ से मिलना ज़रूरी है?"
        )
        disclaimer = SUMMARY_DISCLAIMER_HI
    else:
        b1 = (
            "Within indicative reference range: "
            + (", ".join(f"{f['marker']} ({f['value']} {f['unit']})" for f in normal) if normal else "No clearly normal markers detected.")
        )
        b2 = (
            "Outside indicative reference range (discuss with doctor): "
            + (
                ", ".join(
                    f"{f['marker']} {f['value']} {f['unit']} ({f['status']}, ref {f['ref_low']}-{f['ref_high']})"
                    for f in abnormal
                )
                if abnormal
                else "No flagged values detected among parsed markers."
            )
        )
        b3 = (
            "Suggested question for your doctor: Should any of these values be re-checked or followed up with lifestyle changes or a specialist review?"
        )
        disclaimer = SUMMARY_DISCLAIMER_EN

    bullets = [b1, b2, b3]
    summary_engine = "deterministic_template"

    # Optional LLM polish (strictly grounded in deterministic parsed findings!)
    if llm_client is not None and findings:
        lang_name = "Hindi (Devanagari)" if lang == "hi" else "simple English"
        prompt = (
            f"Summarize these already-verified lab findings in EXACTLY 3 concise bullets in {lang_name}. "
            "Rule 1: What is normal. Rule 2: What is low/high (do NOT diagnose any disease or invent numbers). "
            "Rule 3: 1-2 questions to ask a doctor. Return JSON: {\"bullets\": [\"...\", \"...\", \"...\"]}.\n"
            f"Findings: {findings}"
        )
        llm_res = llm_client.complete_json(
            system_prompt="You are a careful healthcare report summarizer. Never diagnose or prescribe.",
            user_prompt=prompt,
        )
        if llm_res and isinstance(llm_res.get("bullets"), list) and len(llm_res["bullets"]) == 3:
            bullets = [str(b).strip() for b in llm_res["bullets"]]
            summary_engine = f"llm_{llm_res.get('_provider', 'cloud')}"

    return {
        "lang": lang,
        "parsed_markers": findings,
        "normal_count": len(normal),
        "abnormal_count": len(abnormal),
        "summary_bullets": bullets,
        "summary_engine": summary_engine,
        "disclaimer": disclaimer,
        "data_status": "synthetic_reference_ranges",
    }


def detect_health_myths(text: str, lang: str = "en") -> dict[str, Any]:
    """Detect viral miracle-cure claims, unsafe remedies, or stopping-med advice (negation-aware)."""
    low = (text or "").strip().lower()
    neg_re = re.compile(
        r"(?:\b(?:never|don'?t|do\s+not|should\s+not|shouldn'?t|avoid|not\s+to|kabhi\s+mat|mat)|कभी\s+न|न\s+करें)\s+(?:(?:ever|try|put|apply|use|take|rub|pour|drop|stop|quit)\s+){0,2}$"
    )
    flags: list[dict[str, Any]] = []
    for rule in MYTH_RULES:
        hits: list[str] = []
        for kw in rule["keywords"]:
            idx = low.find(kw)
            if idx == -1:
                continue
            prefix = low[max(0, idx - 32) : idx]
            if neg_re.search(prefix):
                continue
            hits.append(kw)
        for pat in rule.get("patterns", []):
            m = re.search(pat, low)
            if not m:
                continue
            prefix = low[max(0, m.start() - 32) : m.start()]
            if neg_re.search(prefix):
                continue
            matched = m.group(0)
            if matched not in hits:
                hits.append(matched)
        if hits:
            flags.append(
                {
                    "rule_id": rule["id"],
                    "severity": rule["severity"],
                    "matched_phrases": hits[:3],
                    "warning": rule["warning_hi"] if lang == "hi" else rule["warning_en"],
                }
            )
    return {
        "flagged": bool(flags),
        "flags": flags,
        "disclaimer": MYTH_DISCLAIMER_HI if lang == "hi" else MYTH_DISCLAIMER_EN,
    }


def _extract_billed_items_from_text(text: str) -> list[dict[str, Any]]:
    """Parse lines containing a name and a rupee price (e.g. 'CBC ... Rs. 1,400')."""
    items: list[dict[str, Any]] = []
    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        # Ignore total / subtotal summary rows
        if re.search(r"\b(grand\s+total|sub\s*total|net\s+payable|amount\s+paid|gst|tax|balance)\b", line, re.I):
            continue
        m = re.search(r"(?:₹|rs\.?|inr)\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,2})?)", line, re.I)
        if not m:
            # Fallback: trailing integer amount at end of tabular line
            m = re.search(r"\s(\d{2,6}(?:\.\d{1,2})?)\s*$", line)
        if not m:
            continue
        price = float(m.group(1).replace(",", ""))
        if price <= 0 or price > 500000:
            continue
        label = line[: m.start()].strip(" :-|\t.")
        if len(label) < 2:
            continue
        items.append({"item_name": label, "billed_inr": price, "source_line": line})
    return items


def _best_benchmark_for_item(item_name: str) -> dict[str, Any] | None:
    """Match a billed line item against labs, medicines, and treatment benchmarks."""
    low = item_name.lower()

    # 1. Check lab tests (deduplicated by test_name)
    seen_tests: dict[str, dict[str, Any]] = {}
    for t in load_lab_test_prices():
        key = t["test_name"]
        if key not in seen_tests or (t["lab_price_inr"] or 1e9) < (seen_tests[key]["lab_price_inr"] or 1e9):
            seen_tests[key] = t

    best_score, best_match = 0.0, None
    for t_name, t in seen_tests.items():
        # Match full name or clinically meaningful acronym in parentheses (skip view labels like "PA View")
        acronym_m = re.search(r"\(([^)]+)\)", t_name)
        t_low = t_name.lower()
        candidates = [t_low]
        if acronym_m:
            ac = acronym_m.group(1).strip().lower()
            if ac not in {"pa view", "ap view", "plain", "contrast", "fasting", "random", "whole abdomen"} and len(ac) >= 3:
                candidates.append(ac)
        base_name = re.sub(r"\([^)]*\)", "", t_low).strip()
        if len(base_name) >= 5:
            candidates.append(base_name)
        for cand in candidates:
            sc = 100.0 if (len(cand) >= 3 and re.search(rf"\b{re.escape(cand)}\b", low)) else (
                float(_rf_fuzz.partial_ratio(cand, low))
                if (_rf_fuzz and len(cand) >= 5 and len(low) >= int(len(cand) * 0.72))
                else 0.0
            )
            if sc >= 84.0 and sc > best_score:
                best_score = sc
                best_match = {
                    "benchmark_type": "diagnostic_lab",
                    "matched_name": t_name,
                    "benchmark_expected_inr": t["avg_hospital_price_inr"],
                    "low_cost_alternative_inr": t["lab_price_inr"],
                    "alternative_label": "Nearby independent lab (Bhopal demo price)",
                    "score": sc,
                }

    # 2. Check medicines (brand names + generic salt, with numeric strength guard)
    item_strengths = set(re.findall(r"\b(\d+(?:\.\d+)?)\s*(?:mg|mcg|g|ml)\b", low))
    item_plain_nums = set(re.findall(r"\b(500|650|625|400|325|100|75|40|10)\b", low))
    for m in load_medicines():
        cands = [b.lower() for b in m["common_brands"]] + [m["generic_salt"].lower()]
        for cand in cands:
            base = cand.split()[0]
            if len(base) < 3:
                continue
            cand_strengths = set(re.findall(r"\b(\d+(?:\.\d+)?)\s*(?:mg|mcg|g|ml)\b", cand))
            cand_plain_nums = set(re.findall(r"\b(500|650|625|400|325|100|75|40|10)\b", cand))
            if item_strengths and cand_strengths and not item_strengths.intersection(cand_strengths):
                continue
            # If item specifies no strength at all (e.g., plain "Dolo"), avoid blind strength-specific match
            if not item_strengths and not item_plain_nums and cand_plain_nums and len(cand.split()) > 1:
                continue
            sc = 100.0 if re.search(rf"\b{re.escape(base)}\b", low) else (
                float(_rf_fuzz.partial_ratio(cand, low))
                if (_rf_fuzz and len(cand) >= 5 and len(low) >= int(len(cand) * 0.72))
                else 0.0
            )
            # Slight bonus when numeric strength matches verbatim (e.g., 650 vs 500)
            if sc >= 85.0 and item_strengths and cand_strengths and item_strengths == cand_strengths:
                sc = min(100.5, sc + 0.5)
            if sc >= 85.0 and sc > best_score:
                best_score = sc
                best_match = {
                    "benchmark_type": "medicine",
                    "matched_name": f"{m['common_brands'][0] if m['common_brands'] else m['generic_salt']} ({m['generic_salt']})",
                    "benchmark_expected_inr": m["avg_retail_brand_price_inr"],
                    "low_cost_alternative_inr": m["jan_aushadhi_price_inr"],
                    "alternative_label": "Jan Aushadhi Kendra generic equivalent",
                    "score": sc,
                }

    # 3. Check hospital treatment upper bounds (if no lab/med hit)
    if best_match is None:
        for tc in load_treatment_costs():
            t_low = tc["treatment_name"].lower()
            sc = float(_rf_fuzz.token_set_ratio(t_low, low)) if _rf_fuzz else 0.0
            if sc >= 80.0 and sc > best_score:
                best_score = sc
                best_match = {
                    "benchmark_type": "treatment",
                    "matched_name": tc["treatment_name"],
                    "benchmark_expected_inr": tc["cost_max_inr"],
                    "low_cost_alternative_inr": tc["cost_expected_inr"],
                    "alternative_label": f"Indicative {tc['hospital_category']} benchmark",
                    "score": sc,
                }

    return best_match


def audit_bill_items(
    ocr_text: str | None = None,
    line_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Flag hospital bill line items sharply above indicative Bhopal benchmarks."""
    items = list(line_items or [])
    if not items and ocr_text:
        items = _extract_billed_items_from_text(ocr_text)

    alerts: list[dict[str, Any]] = []
    checked: list[dict[str, Any]] = []
    total_potential_savings = 0.0

    for item in items:
        name = str(item.get("item_name", "")).strip()
        billed = float(item.get("billed_inr", 0.0))
        if not name or billed <= 0:
            continue
        bench = _best_benchmark_for_item(name)
        if not bench or not bench.get("benchmark_expected_inr"):
            checked.append({"item_name": name, "billed_inr": billed, "status": "no_benchmark"})
            continue

        qty = 1
        qty_m = re.search(r"\b(?:qty[:\s]*|x\s*)(\d{1,2})\b|\b(\d{1,2})\s*(?:strips?|packs?|bottles?|tabs?|vials?)\b", name, re.I)
        if qty_m:
            raw_q = int(qty_m.group(1) or qty_m.group(2) or "1")
            if 1 <= raw_q <= 20:
                qty = raw_q

        expected_ref = float(bench["benchmark_expected_inr"]) * qty
        alt_price = float(bench["low_cost_alternative_inr"]) * qty if bench.get("low_cost_alternative_inr") is not None else None
        ratio = round(billed / expected_ref, 2)
        if ratio >= 2.0:
            severity = "high_alert"
        elif ratio >= 1.5:
            severity = "caution"
        else:
            severity = "within_range"

        potential_saving = round(billed - float(alt_price), 2) if (alt_price is not None and billed > float(alt_price)) else 0.0
        entry = {
            "item_name": name,
            "billed_inr": billed,
            "matched_benchmark": bench["matched_name"],
            "benchmark_type": bench["benchmark_type"],
            "benchmark_ref_inr": expected_ref,
            "ratio_vs_benchmark": ratio,
            "low_cost_alternative_inr": alt_price,
            "alternative_label": bench["alternative_label"],
            "potential_savings_inr": potential_saving,
            "severity": severity,
            "explanation": (
                f"Billed ₹{billed:.0f} vs indicative benchmark ₹{expected_ref:.0f} ({ratio}×). "
                + (
                    f"Possible saving ₹{potential_saving:.0f} via {bench['alternative_label']}."
                    if potential_saving > 0
                    else ""
                )
            ).strip(),
        }
        checked.append(entry)
        if severity in {"caution", "high_alert"}:
            alerts.append(entry)
            total_potential_savings += potential_saving

    return {
        "items_checked": len(checked),
        "alert_count": len(alerts),
        "has_overcharge_alert": len(alerts) > 0,
        "total_potential_savings_inr": round(total_potential_savings, 2),
        "alerts": alerts,
        "all_items": checked,
        "disclaimer": (
            "Overcharge flags compare billed items against indicative synthetic/public "
            "benchmarks only — NOT proof of fraud. Verify itemized invoices with the hospital billing desk."
        ),
    }
