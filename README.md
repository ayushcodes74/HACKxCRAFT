# Arogya

**Multilingual healthcare cost, coverage, diagnostics, OCR, and care navigation platform** — piloted with a curated/synthetic **Bhopal, Madhya Pradesh** dataset.

Arogya helps patients compare hospitals and diagnostic labs, estimate itemized treatment costs with and without stacked insurance/scheme policies, scan prescriptions and hospital bills via upload or live camera, detect medical misinformation and potential bill overcharges, manage family care plans with temporary QR-based doctor sharing, and access emergency directories — all backed by deterministic offline fallbacks when cloud AI keys or live connectivity are unavailable.

> **Data & Medical Disclaimer:** Facility listings, ratings, fees, drug prices, insurance rules, and cost estimates in this repository use **synthetic or curated illustrative data** (pilot city: Bhopal). All hospital exterior images under `frontend/public/images/` are **generated illustrative photos**, not photographs of the named buildings. Live insurer, PM-JAY, ABDM, and ambulance dispatch APIs are **not** connected. Nothing in Arogya constitutes a medical diagnosis, prescription, or proof of billing fraud — always consult a qualified doctor and verify bills directly with providers.

---

## Key Features

### Navigation Tabs (React Frontend)

| Tab | Component | What It Does |
| --- | --- | --- |
| **1. Hospitals** | `HospitalsDiscoveryPage.jsx` | Search and filter Bhopal hospitals (category, specialty, room tier, facility, cashless scheme, max fee, doctor day), interactive Leaflet map (`FacilityMap.jsx`), unique illustrative photo per hospital (`HOSP_001`–`HOSP_010`), straight-line Haversine distance, doctor listings, and side-by-side comparison. |
| **2. Diagnostic Labs** | `DiagnosticLabsPage.jsx` | Compare nearby independent diagnostic labs and test prices against average hospital rates with calculated savings. |
| **3. Family & Plans** | `FamilyPlansPage.jsx` | Firebase Email/Password JWT & Google Sign-In, PostgreSQL-backed family profiles, active healthcare plans, reminders, report vault, consent tracking, and **Temporary QR Doctor Sharing** (`DoctorSharePanel.jsx` / `DoctorSharePage.jsx` with 256-bit SHA-256-hashed tokens, configurable expiry, access logs, and instant revocation). |
| **4. Cost & Coverage** | `CostCoveragePage.jsx` | Image-backed **Multi-Policy Hospital Comparison cards** (defaults: *Orthopedics · OPD · Lowest Out-of-Pocket · PM-JAY*), stacking government/employer policies before private top-ups with itemized cost breakdowns and room-limit warnings; dual **Rule-based vs. ML Treatment Cost Estimator**; standalone **Coverage Checker**. |
| **5. Upload & Meds** | `MedicinesOcrPage.jsx` | Branded-to-generic **Jan Aushadhi** medicine matcher & Kendra store finder; upload PNG/JPG/WebP/PDF (≤ 5 MB) **or capture live via webcam/mobile camera** (`getUserMedia` with front/rear camera toggle + `capture="environment"` fallback); local RapidOCR extraction with optional opt-in cloud vision/AI summary fallback. |
| **6. Safety & Bill Guard** | `SafetyGuardPage.jsx` | Live `/api/ai/guard/check` tool for detecting viral health myths, miracle cures, stopping-medicine advice, and unsafe home remedies (EN/HI/Hinglish with flexible regex rules & negation awareness), plus manual/sample **hospital bill overcharge auditing** against Bhopal benchmarks. |
| **7. Emergency** | `EmergencyPage.jsx` | Quick directory for ambulances, 24×7 emergency hospitals, and blood banks. |

### Cross-App Capabilities

- **Voice AI & Chat Assistant** (`FloatingChatbot.jsx` + `ResultsPopout.jsx`): Floating assistant calling `/api/chat` and `/api/ai/guard/check` for EN/HI/Hinglish queries (supports Web Speech API voice input), surfacing safety/myth banners, bill overcharge audits, symptom routing, 5-step care journeys, and hospital comparison cards.
- **Admin Dashboard** (`AdminPage.jsx`): Password- or allowlist-authenticated portal with separate tabs for the overview, registered hospitals, adding hospitals, diagnostic labs and their test prices, doctors, registered-user account summaries, and the rest of the catalog. User medical-record contents remain private.
- **PWA-Ready Assets**: Web app manifest (`frontend/public/manifest.webmanifest`), service worker (`sw.js`), app icons, and `Noto Sans Devanagari` font support for Hindi UI.

---

## Tech Stack

- **Frontend:** React 19, Vite 6, Leaflet (`leaflet`), QR generation (`qrcode`), Firebase Auth (`firebase`), custom scoped CSS (`@scope (.arogya-app)`).
- **Backend:** FastAPI, Pydantic v2, SQLAlchemy 2 + `psycopg` v3 (PostgreSQL / Supabase), `google-auth` (Firebase JWT & Google ID token verification), per-IP sliding-window rate limiter.
- **AI/ML & OCR (`ai/`):** `scikit-learn` (`ExtraTreesRegressor`), `joblib`, `pandas`, `numpy`, `RapidOCR` (`rapidocr-onnxruntime`), `PyMuPDF`, `Pillow`, `rapidfuzz`.
- **Optional Cloud Providers:** Groq → OpenRouter for text LLM summaries/chat; Gemini → OpenRouter Vision for opt-in blurry/handwritten OCR fallback. Every endpoint works offline via deterministic fallbacks when API keys are omitted.

---

## ML Cost Model Metrics

Trained by `ai/train_cost_model.py` on `data/ml_cost_training.csv` (1,800 rows) and saved to `ai/models/cost_model.joblib` (summary from `ai/models/cost_model_metrics.json`):

| Metric | Value |
| --- | --- |
| Selected model | `ExtraTreesRegressor` (multi-target itemized output) |
| Holdout test `R²` / `MAE` / `RMSE` / `MAPE` | `0.9289` / `₹5,914.10` / `₹17,431.73` / `23.17%` |
| Train `R²` / `MAE` | `0.9736` / `₹3,948.46` |
| 5-fold CV `R²` | `0.9292 ± 0.0239` (`MAE ₹6,484.46`, `MAPE 22.57%`) |
| Component holdout `R²` | Base `0.9254` · Diagnostics `0.8212` · Medicines `0.9442` · Follow-up `0.9185` |
| Conformal relative half-width (`p75`) | `0.2908` |

Retrain with:

```powershell
# From repository root
.\backend\.venv\Scripts\python.exe ai\train_cost_model.py
```

---

## Repository Structure

```text
HACKxCRAFT/
├── ai/                         # Standalone ML, OCR, chatbot, myth & bill guard package
│   ├── models/                 # cost_model.joblib & cost_model_metrics.json
│   ├── chatbot.py              # Multilingual EN/HI/Hinglish orchestrator
│   ├── cost_predictor.py       # Itemized ML inference & prediction intervals
│   ├── data_loader.py          # CSV/JSON loaders for Bhopal dataset
│   ├── llm_client.py           # Optional Groq/OpenRouter/Gemini client wrapper
│   ├── ocr_pipeline.py         # RapidOCR + opt-in cloud vision + Jan Aushadhi matcher
│   ├── policy_calculator.py    # Multi-policy stacking & room-cap warning logic
│   ├── report_guard.py         # 16-marker lab parser, myth guard & bill audit
│   ├── symptom_router.py       # Fuzzy EN/HI/Hinglish symptom routing
│   ├── train_cost_model.py     # Model training & evaluation script
│   └── README.md               # AI/ML track integration guide
├── backend/                    # FastAPI service
│   ├── app/
│   │   ├── routers/            # REST endpoints (health, hospitals, labs, cost, coverage,
│   │   │                       # medicines, emergency, symptoms, ai, family, plans,
│   │   │                       # records, reminders, shares, admin)
│   │   ├── repositories/       # CSV/JSON data repos, demo fixtures, PostgreSQL user repo
│   │   ├── schemas/            # Pydantic request/response models
│   │   └── services/           # Business logic & rate limiter
│   ├── sql/                    # PostgreSQL migrations (001_record_shares.sql, 002_health_records_vault.sql)
│   ├── tests/                  # Pytest test suite (15 test modules)
│   ├── .env.example            # Backend environment template
│   └── requirements.txt        # Runtime Python dependencies
├── data/                       # Curated/synthetic Bhopal CSV/JSON datasets
│   └── demo_docs/              # 5 sample prescription, lab report & inflated bill images
├── docs/
│   └── HACKATHON PROBLEM STATEMENT.pdf
├── frontend/                   # React 19 + Vite 6 application
│   ├── public/images/          # Unique hospital exterior photos + lab image
│   ├── public/                 # PWA manifest, service worker & icons
│   ├── src/components/         # All 7 tab pages, chat popout, QR share, auth & admin UI
│   ├── src/state/healthStore.js# Client state store & HOSPITAL_IMAGE_MAP
│   ├── src/styles/arogya.css# Scoped theme & responsive card styles
│   ├── .env.example            # Frontend environment template
│   └── vite.config.js          # Dev server (:5173) proxying /api, /health, /data -> :8000
└── README.md
```

---

## Dataset Inventory (`data/`)

| File | Rows / Rules | Purpose |
| --- | ---: | --- |
| `hospitals.csv` | 10 | Bhopal govt, trust, private & corporate hospitals (`HOSP_001`–`HOSP_010`) |
| `doctors.csv` | 20 | Doctor schedules, specialties & indicative fees |
| `diagnostic_labs.csv` | 11 | Independent diagnostic labs |
| `lab_test_prices.csv` | 40 | Lab vs. average hospital test price benchmarks |
| `treatment_costs.csv` | 29 | Rule-based treatment cost records |
| `medicines_jan_aushadhi.csv` | 14 | Branded-to-generic Jan Aushadhi mappings |
| `jan_aushadhi_stores.csv` | 12 | PMBJP Kendra store locations in Bhopal |
| `ambulances.csv` | 7 | Ambulance directory entries |
| `blood_banks.csv` | 7 | Blood bank directory entries |
| `ml_cost_training.csv` | 1,800 | Synthetic training rows for itemized ML cost model |
| `insurance_rules.json` | 5 | Demo rules (PM-JAY, CGHS, BHEL, LIC Health, Private Floater) |
| `symptom_routing.json` | 25 | EN/HI/Hinglish symptom routing & red-flag rules |
| `demo_docs/` | 5 files | Sample prescription, lab report, inflated bill & handwritten stress-test PNGs |

---

## Quick Start (Local Development)

### Prerequisites
- **Python 3.12** (recommended for pinned `scikit-learn` & `rapidocr-onnxruntime` compatibility)
- **Node.js 18+** and `npm`
- **Optional:** PostgreSQL / Supabase database (`DATABASE_URL`) for persistent family profiles, health plans, reminders, record vault, and temporary QR doctor shares
- **Optional:** Firebase project for Email/Password JWT & Google Sign-In

### 1. Backend Setup (FastAPI on `:8000`)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Copy-Item .env.example .env
# Optional: configure DATABASE_URL, FIREBASE_PROJECT_ID, GOOGLE_CLIENT_ID,
# GROQ_API_KEY, OPENROUTER_API_KEY, GEMINI_API_KEY, and ADMIN_* in backend/.env
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

- OpenAPI Swagger UI: `http://127.0.0.1:8000/docs`
- Health check: `GET http://127.0.0.1:8000/health`
- AI/ML readiness: `GET http://127.0.0.1:8000/api/ai/health`

If using PostgreSQL for records vault and temporary QR doctor shares, apply the SQL scripts in `backend/sql/` against your database:
- `backend/sql/001_record_shares.sql`
- `backend/sql/002_health_records_vault.sql`

### 2. Frontend Setup (Vite on `:5173`)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
# Optional: fill VITE_FIREBASE_* keys (and VITE_GOOGLE_CLIENT_ID / VITE_PUBLIC_APP_URL)
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api`, `/health`, and `/data` to `http://127.0.0.1:8000` (see `frontend/vite.config.js`).

### 3. Production Frontend Build

```powershell
cd frontend
npm run build
```

---

## Environment Variables

Copy templates and never commit real `.env` files or service account credentials.

### `backend/.env` (from `backend/.env.example`)
- **Core:** `APP_NAME`, `APP_ENV`, `APP_VERSION`, `CORS_ORIGINS`, `CORS_ALLOW_CREDENTIALS`, `REPOSITORY_BACKEND` (`data` or `demo`), `DATABASE_URL`
- **Limits & OCR:** `RATE_LIMIT_ENABLED`, `RATE_LIMIT_OCR_PER_MINUTE`, `RATE_LIMIT_CHAT_PER_MINUTE`, `RATE_LIMIT_AI_PER_MINUTE`, `MAX_UPLOAD_BYTES` (default 5 MB), `OCR_BACKEND` (`rapidocr`), `PREWARM_AI`
- **Optional LLM / Vision:** `GROQ_API_KEY`, `GROQ_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `LLM_PROVIDER_ORDER`, `GEMINI_API_KEY`, `GEMINI_VISION_MODEL`, `OPENROUTER_VISION_MODEL`, `VISION_PROVIDER_ORDER`
- **Auth & Admin:** `FIREBASE_PROJECT_ID`, `GOOGLE_CLIENT_ID`, `ADMIN_FIREBASE_UIDS`, `ADMIN_GOOGLE_SUBS`, `ADMIN_EMAILS` *(leave all three empty to disable admin routes)*

### `frontend/.env` (from `frontend/.env.example`)
- **Firebase Auth:** `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`
- **Optional:** `VITE_GOOGLE_CLIENT_ID`, `VITE_PUBLIC_APP_URL` *(used when generating QR share URLs; defaults to current browser origin)*

---

## API Overview

All backend responses use a standard envelope:
- Success: `{ "data": ..., "meta": ..., "error": null }`
- Error: `{ "data": null, "meta": null, "error": { "code", "message", "details" } }`

| Group | Routes |
| --- | --- |
| **Health** | `GET /health`, `GET /api/ai/health` |
| **Hospitals & Doctors** | `GET /api/hospitals`, `GET /api/hospitals/doctors`, `GET /api/hospitals/{hospital_id}`, `POST /api/hospitals/compare` |
| **Labs & Medicines** | `GET /api/labs/nearby`, `GET /api/medicines/search`, `GET /api/medicines/jan-aushadhi/stores` |
| **Cost, Coverage & Symptoms** | `POST /api/cost/estimate`, `POST /api/coverage/check`, `POST /api/symptoms/route` |
| **Emergency** | `GET /api/emergency/ambulances`, `GET /api/emergency/hospitals`, `GET /api/emergency/blood-banks` |
| **AI / ML & Guard** | `POST /api/ai/cost/predict`, `POST /api/ai/symptoms/route`, `POST /api/ai/records/analyze`, `POST /api/ai/report/summarize`, `POST /api/ai/guard/check`, `POST /api/ai/compare`, `POST /api/chat` |
| **Auth-Scoped Family, Plans & Reminders** | `GET /api/family/me`, `PATCH /api/family/me/preferences`, CRUD on `/api/family/members`, `/api/plans`, `/api/reminders` |
| **Records Vault** | `POST /api/records/scan`, CRUD & file download on `/api/records`, `GET /api/records/{record_id}/file` |
| **Temporary QR Doctor Shares** | `POST/GET /api/shares`, `POST /api/shares/revoke-all`, `POST /api/shares/{share_id}/revoke`, `GET /api/shares/{share_id}/access-logs`, public viewer `GET /api/shares/public/{token}` & `.../records/{record_id}/file` |
| **Admin** | `POST /api/admin/login`, `GET /api/admin/session`, `GET /api/admin/overview`, `GET/POST /api/admin/hospitals`, `PUT /api/admin/hospitals/{hospital_id}`, `GET/POST /api/admin/labs`, `PUT /api/admin/labs/{lab_id}`, `POST /api/admin/labs/{lab_id}/tests`, `GET /api/admin/doctors`, `GET /api/admin/users`, `GET/PUT /api/admin/costs`, `GET /api/admin/catalog`, `GET /api/admin/analytics` |

### Admin Portal Credentials

Configure admin credentials in the untracked `backend/.env`; there are no shared/default credentials. Set `ADMIN_LOGIN_ID`, a PBKDF2 hash in `ADMIN_PASSWORD_HASH`, and a stable random `ADMIN_SESSION_SECRET`. From `backend/`, generate the hash and signing secret without printing or storing the plaintext password:

```powershell
python -c "import getpass; from app.services.auth import hash_admin_password; print(hash_admin_password(getpass.getpass('New admin password: ')))"
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Copy the outputs into `ADMIN_PASSWORD_HASH` and `ADMIN_SESSION_SECRET`. Keep `backend/.env` private and restart the API after changing credentials.

---

## Testing

Run the backend pytest suite from `backend/`:

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q
```

Run targeted suites, e.g. AI/guard or sharing/auth:

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_ai_modules.py tests/test_major_minor_fixes.py -q
.\.venv\Scripts\python.exe -m pytest tests/test_doctor_shares.py tests/test_family_plans_auth.py -q
```

---

## Privacy & Security Notes

- **Local-first OCR:** Uploaded prescriptions, lab reports, and bills are processed locally with `RapidOCR`. External cloud vision (`Gemini` / `OpenRouter`) and cloud AI summary calls run **only when explicitly opted in** on the request.
- **No wildcard credentials:** Startup rejects `CORS_ORIGINS=*` when `CORS_ALLOW_CREDENTIALS=true`.
- **Rate limiting:** Per-IP sliding-window limits protect OCR, chat, and AI endpoints.
- **Safe doctor sharing:** Share links use 256-bit random tokens stored only as SHA-256 hashes, expire automatically, record access logs, and can be revoked individually or all at once.
- **Secrets hygiene:** Never commit `.env` files or `backend/firebase-service-account.json`.

---

## Additional Docs

- [ai/README.md](ai/README.md) — AI/ML track endpoints, demo docs, and offline fallback notes
- [backend/README.md](backend/README.md) — Original Module 1 backend overview & repository provenance contract
- [docs/HACKATHON PROBLEM STATEMENT.pdf](docs/HACKATHON%20PROBLEM%20STATEMENT.pdf) — Hackathon problem statement reference
