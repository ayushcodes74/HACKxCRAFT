# Arogya Backend — Module 1: Facility Discovery APIs

Read-only FastAPI service for discovering hospitals, doctors, diagnostic labs, and lab test prices.

## Scope

Implemented in this module:
- `GET /health`
- `GET /api/hospitals`
- `GET /api/hospitals/{hospital_id}`
- `POST /api/hospitals/compare`
- `GET /api/labs/nearby`

Not included in this module (intentionally out of scope): frontend/UI, database tables/migrations, cost estimation, OCR, authentication, user plans, emergency services, chatbot, admin CRUD.

## Data Status Notice

No external database or live provider feed is connected in this repository yet. All current records come from `app/repositories/demo_data.py`, which is explicitly tagged:
- `source`: `"synthetic_demo"`
- `data_status`: `"synthetic"`
- `last_verified`: `null`

All ratings, fees, doctor schedules, coordinates, phone numbers, and availability values in the demo dataset are synthetic placeholders. `abdm_enabled` is strictly a stored facility field unless externally verified and does not prove live ABDM record-sharing integration.

## Setup & Run Commands

From `d:\Github\Arogya\backend`:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Copy-Item .env.example .env  # optional; adjust CORS_ORIGINS as needed
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

Run tests:

```powershell
.\.venv\Scripts\pytest.exe -v
```

## Integration Notes

### For Frontend Teammates
- All success responses use `{ data, meta, error: null }`.
- All error responses use `{ data: null, meta: null, error: { code, message, details } }`.
- Always check `meta.data_status` and per-record `data_status` / `source` / `last_verified` to badge synthetic or unverified data accurately.
- `distance_km` is omitted when `lat`/`lng` are not supplied and labeled via `meta.distance_method` as approximate straight-line (Haversine) distance, never driving distance.
- `savings_inr` and `savings_percent` are `null` unless both `lab_price_inr` and `avg_hospital_price_inr` are present.
- Comparison results always use `"best match for selected preferences"` (never `"best hospital"`).
- `CORS_ORIGINS` is comma-separated and defaults to `http://localhost:3000,http://localhost:5173`. Wildcard `*` combined with `CORS_ALLOW_CREDENTIALS=true` raises a startup error.

### For Database Teammates
Implement `FacilityRepository` (`app/repositories/base.py`) against your database tables without changing any routers or services, then wire it in `app/repositories/provider.py` under a new `REPOSITORY_BACKEND` value.

Required record-level provenance fields on every returned entity:
- `source`: `"synthetic_demo" | "curated_public" | "provider_supplied"`
- `data_status`: `"synthetic" | "unverified" | "verified"`
- `last_verified`: ISO date (`YYYY-MM-DD`) or `null`

Keep unknown numeric/boolean fields as `null` rather than imputing defaults or deriving private cash prices from PM-JAY/CGHS rates.
