"""FastAPI application entrypoint for Arogya Backend (Modules 1-5 + AI/ML Track)."""

from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import Settings, get_settings
from app.exceptions import register_exception_handlers
from app.routers import (
    admin,
    ai,
    cost,
    coverage,
    emergency,
    family,
    health,
    hospitals,
    labs,
    medicines,
    plans,
    records,
    reminders,
    shares,
    symptoms,
)

logger = logging.getLogger("arogya")


def _probe_optional_database() -> bool:
    """Best-effort liveness check when DATABASE_URL is configured (never logs secrets)."""
    db_url = (os.getenv("DATABASE_URL") or "").strip()
    if not db_url:
        return False
    try:
        from sqlalchemy import text

        from app.db import engine

        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        logger.info("Optional PostgreSQL/Supabase connection verified.")
        return True
    except Exception as exc:
        logger.warning("Optional database check failed (%s); continuing with %s.", type(exc).__name__, "demo/local repos")
        return False


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        app_instance.state.ai_prewarmed = False
        app_instance.state.db_connected = False

        if cfg.prewarm_ai:
            try:
                from ai import cost_predictor, ocr_pipeline

                cost_predictor._load_bundle()
                ocr_pipeline._get_rapidocr()
                app_instance.state.ai_prewarmed = True
                logger.info("AI/ML assets pre-warmed (cost model + RapidOCR).")
            except Exception as exc:
                logger.warning("AI/ML pre-warm skipped (%s).", type(exc).__name__)

        if cfg.app_env != "test":
            app_instance.state.db_connected = _probe_optional_database()

        yield

    application = FastAPI(
        title=cfg.app_name,
        version=cfg.app_version,
        lifespan=lifespan,
        description=(
            "Arogya Backend (HackXCraft — Bhopal, MP) — Modules 1-5 + AI/ML Track:\n"
            "- **Modules 1-3:** Facility Discovery & Comparison, Cost Estimation & "
            "Deterministic Coverage Rules, Local OCR & Jan Aushadhi Store Discovery.\n"
            "- **Modules 4-5:** Firebase Auth (Email/Password JWT & Google) + Google OAuth-authenticated "
            "Family Profiles, Healthcare Plans, Reminders, Safe Admin APIs, Emergency Services, and "
            "Deterministic Symptom Routing.\n"
            "- **AI/ML Track (`/api/ai/*`, `/api/chat`):** Multi-target ExtraTrees ML Cost "
            "Estimator, Fuzzy EN/HI/Hinglish Symptom Router, Local RapidOCR (+ opt-in "
            "Gemini/OpenRouter Vision), Report Summarizer, Myth & Bill Overcharge Guard, "
            "and Multilingual Chatbot Orchestrator (`Groq` -> `OpenRouter` -> offline fallback).\n\n"
            "**Important notices:**\n"
            "- Demo/CSV datasets are clearly labeled (`source='synthetic_demo'` or "
            "`'curated_public'`). Live insurer, PM-JAY, ABDM, and dispatch APIs are not connected.\n"
            "- Optional Supabase PostgreSQL is configured via `DATABASE_URL` in `backend/.env` "
            "(readiness probed on startup when set).\n"
            "- Distances are approximate **straight-line Haversine** distances (not driving "
            "distances) and are included only when valid `lat` and `lng` are supplied.\n"
            "- Unknown prices and attributes remain `null` and are never guessed or "
            "derived from PM-JAY/CGHS package rates.\n"
            "- `abdm_enabled` is only a stored facility field unless externally "
            "verified; it does not prove live record-sharing integration.\n"
            "- OCR output, medicine matches, and chatbot guidance are unconfirmed candidates "
            "only — NOT medical diagnoses or substitution advice. Confirm changes with a "
            "qualified doctor or pharmacist.\n"
            "- Module 4/Admin endpoints require `Authorization: Bearer <Firebase or Google ID token>` and "
            "return HTTP 503 if neither `FIREBASE_PROJECT_ID` nor `GOOGLE_CLIENT_ID` (or admin allowlist) "
            "is configured. In-memory user data is local demo-only and blocked when `APP_ENV=production`."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )

    if cfg.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=list(cfg.cors_origins),
            allow_credentials=cfg.cors_allow_credentials,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Content-Type", "Accept", "Authorization"],
        )

    if settings is not None:
        application.dependency_overrides[get_settings] = lambda: cfg

    register_exception_handlers(application)

    @application.middleware("http")
    async def share_security_headers(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/shares") or request.url.path.startswith("/api/records"):
            response.headers.setdefault(
                "Cache-Control", "no-store, no-cache, must-revalidate, private"
            )
            response.headers.setdefault("Pragma", "no-cache")
            response.headers.setdefault("Referrer-Policy", "no-referrer")
            response.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
            response.headers.setdefault("X-Content-Type-Options", "nosniff")
            response.headers.setdefault("X-Frame-Options", "DENY")
        return response

    application.include_router(health.router)
    application.include_router(hospitals.router)
    application.include_router(labs.router)
    application.include_router(cost.router)
    application.include_router(coverage.router)
    application.include_router(records.router)
    application.include_router(shares.router)
    application.include_router(medicines.router)
    application.include_router(family.router)
    application.include_router(plans.router)
    application.include_router(reminders.router)
    application.include_router(admin.router)
    application.include_router(emergency.router)
    application.include_router(symptoms.router)
    application.include_router(ai.router)

    @application.get("/favicon.ico", include_in_schema=False)
    def favicon() -> Response:
        return Response(status_code=204)

    repo_root = Path(__file__).resolve().parents[2]
    data_dir = repo_root / "data"
    frontend_dist = repo_root / "frontend" / "dist"
    if data_dir.is_dir():
        application.mount("/data", StaticFiles(directory=str(data_dir)), name="data")
    # Never fall back to mounting raw frontend/ (it contains frontend/.env).
    if frontend_dist.is_dir():
        application.mount(
            "/", StaticFiles(directory=str(frontend_dist), html=True), name="frontend"
        )

    return application


app = create_app()
