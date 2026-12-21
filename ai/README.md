# Arogya AI/ML Track — Integration & Run Guide

Standalone Python package (`ai/`) wired into FastAPI via [ai.py](file:///c:/hackxcraft/backend/app/routers/ai.py) using the backend's standard `{ data, meta, error }` response envelope. Zero breaking changes to Backend Modules 1–5.

## Quick Start (Python 3.12 Only)

```powershell
# From c:\hackxcraft\backend
Copy-Item .env.example .env   # Add GROQ_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY (optional!)
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

- OpenAPI Swagger Docs: `http://127.0.0.1:8000/docs`
- AI/ML Readiness Check: `GET http://127.0.0.1:8000/api/ai/health`
- **All endpoints work 100% offline** via deterministic fallbacks if API keys are blank or venue Wi-Fi drops.
- Set `PREWARM_AI=true` in `backend/.env` to load `cost_model.joblib` and `RapidOCR` once at startup (avoids cold latency on stage).

## API Endpoints Ready for Frontend

| Method & Route | Purpose | Key Inputs |
|---|---|---|
| `GET /api/ai/health` | Model metrics, RapidOCR status, LLM/Vision config flags (no secrets) | — |
| `POST /api/ai/cost/predict` | Multi-target ML gross cost estimate + itemized split + uncertainty range | `city_tier`, `hospital_category`, `specialty`, `treatment_type`, `room_category`, `stay_days`, `num_tests`, `include_addons` |
| `POST /api/ai/symptoms/route` | Fuzzy EN/HI/Hinglish symptom routing + safe remedies + red-flag priority | `message`, `lang` (`en`\|`hi`\|null) |
| `POST /api/ai/records/analyze` | Local RapidOCR (+ opt-in Gemini→OpenRouter Vision) + Jan Aushadhi & lab savings + report summarizer + bill overcharge guard + FHIR bundle + `plan_cost_delta` | multipart `file` (PNG/JPG/PDF p.1), `record_type` (`prescription`\|`lab_report`\|`bill`), `lang`, `lat`, `lng`, `allow_cloud_vision` |
| `POST /api/ai/report/summarize` | Deterministic 16-marker lab parser + EN/HI 3-bullet summary | `ocr_text`, `lang` |
| `POST /api/ai/guard/check` | Health-myth/unsafe-remedy detector + bill line-item overcharge checker | `text`, `lang`, `line_items` |
| `POST /api/chat` | Multilingual EN/HI/Hinglish assistant orchestrating safety, hospitals, ML costs, policy rules, 5-step journey & `plan_update_payload` | `message`, `member_id`, `lang`, `lat`, `lng`, `preference`, `member_policies` |

## Frontend Tips for Live Demo
- **GPS Demo Preset (optional button):** If indoor venue Wi-Fi blocks geolocation, offer a one-click *"Use Bhopal Center"* button passing `lat=23.2338, lng=77.4195` (do not silently fake GPS when omitted).
- **Voice Input:** Use browser Web Speech API (`en-IN` / `hi-IN`) and feed transcripts directly into `POST /api/chat`—`symptom_router.py` tolerates phonetic Hinglish typos (`khasi`, `bhukhar`, `ghutno`, etc.).
- **Demo Upload Files (`data/demo_docs/`):**
  - `rx_ortho_printed.png` — Zerodol-P, Pan 40, Calpol 500 + CBC, Vitamin D (25-OH)
  - `rx_general_printed.png` — Augmentin 625, Dolo 650, Azee 500 + Dengue NS1, CRP
  - `lab_report_cbc_lipid.png` — 9 markers (4 normal, 5 abnormal)
  - `bill_inflated_sample.png` — 6 line items triggering 4 overcharge alerts
  - `rx_handwritten_stress.png` — Blurry/slanted note triggering `low_quality_warning: true`

## Public / Synthetic Data Credits & Notices
- **Reference anchors:** PMBJP (Pradhan Mantri Bhartiya Janaushadhi Pariyojana) generic pricing structure, PM-JAY / CGHS public benchmark patterns, OpenStreetMap/public Bhopal hospital & Kendra listings.
- **Labeling:** Cost estimates are clearly marked synthetic/indicative (`source="synthetic_demo"`, `data_status="synthetic"`), and every medical response carries a non-diagnosis disclaimer.
- **Retrain ML model:** `backend\.venv\Scripts\python.exe ai\train_cost_model.py` (writes compressed `ai/models/cost_model.joblib` and `ai/models/cost_model_metrics.json`).
