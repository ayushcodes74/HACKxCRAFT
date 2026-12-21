# Arogya Backend — Module 1: Facility Discovery APIs

FastAPI service for discovering hospitals, doctors, diagnostic labs, and lab test prices, with an authenticated admin portal for managing the facility catalog.

## Scope

Implemented in this module:
- `GET /health`
- `GET /api/hospitals`
- `GET /api/hospitals/{hospital_id}`
- `POST /api/hospitals/compare`
- `GET /api/labs/nearby`

The admin API provides hospital and lab CRUD, lab test-price creation, doctor and registered-user listings, and read-only catalog/analytics views. User listings include account metadata and activity counts only; private medical-record contents are not exposed. PostgreSQL user listings require `DATABASE_URL`. Admin sign-in can use the configured password credentials or the existing verified Firebase/Google allowlist.

Configure `ADMIN_LOGIN_ID`, `ADMIN_PASSWORD_HASH`, and `ADMIN_SESSION_SECRET` in the private `backend/.env`. Generate a password hash and session signing secret from this directory:

```powershell
python -c "import getpass; from app.services.auth import hash_admin_password; print(hash_admin_password(getpass.getpass('New admin password: ')))"
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Set the generated outputs as `ADMIN_PASSWORD_HASH` and `ADMIN_SESSION_SECRET`, then restart the API. No default admin credentials are shipped.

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
