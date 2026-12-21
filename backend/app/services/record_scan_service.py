"""Upload validation, temporary file cleanup, OCR invocation, and candidate extraction."""

from __future__ import annotations

import logging
import os
import re
import tempfile
from pathlib import Path

from fastapi import UploadFile

from app.exceptions import AppError, InvalidParametersError
from app.repositories.base import FacilityRepository
from app.repositories.medicine_base import MedicineStoreRepository
from app.schemas.common import ApiResponse
from app.schemas.facility import LabTestPrice
from app.schemas.records import (
    MEDICINE_CONFIRMATION_NOTICE,
    OCR_DISCLAIMER,
    LabTestReference,
    MatchConfidence,
    RecordType,
    ScannedMedicineCandidate,
    ScannedTestCandidate,
    ScanResponseData,
)
from app.services.medicine_service import (
    build_medicine_search_result,
    evaluate_medicine_match,
)
from app.services.metadata import build_response_meta
from app.services.ocr_engine import OCREngine

logger = logging.getLogger("arogya")
_ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
_ALLOWED_MIME_TYPES = {"image/jpeg", "image/jpg", "image/png"}
_JPEG_MAGIC = b"\xff\xd8\xff"
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_READ_CHUNK_SIZE = 64 * 1024

_CONFIDENCE_ORDER: dict[MatchConfidence, int] = {"exact": 3, "close": 2, "weak": 1}


def _detect_image_format(data: bytes) -> str | None:
    if data.startswith(_JPEG_MAGIC):
        return "jpeg"
    if data.startswith(_PNG_MAGIC):
        return "png"
    return None


def _validate_file_metadata(filename: str | None, content_type: str | None) -> str:
    ext = Path(filename or "").suffix.lower()
    if ext not in _ALLOWED_EXTENSIONS:
        raise AppError(
            status_code=415,
            code="unsupported_file_type",
            message="Only JPG, JPEG, and PNG image uploads are supported in this module.",
            details={
                "filename": filename,
                "extension": ext or None,
                "allowed_extensions": sorted(_ALLOWED_EXTENSIONS),
            },
        )

    if content_type:
        ct = content_type.split(";", 1)[0].strip().lower()
        if ct and ct not in _ALLOWED_MIME_TYPES and ct != "application/octet-stream":
            raise AppError(
                status_code=415,
                code="unsupported_file_type",
                message=f"Unsupported content type '{ct}'. Upload image/jpeg or image/png.",
                details={
                    "content_type": ct,
                    "allowed_content_types": ["image/jpeg", "image/png"],
                },
            )
    return ext


async def _read_bounded_upload(upload: UploadFile, max_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_READ_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise AppError(
                status_code=413,
                code="file_too_large",
                message=f"Uploaded file exceeds maximum allowed size of {max_bytes} bytes.",
                details={"max_upload_bytes": max_bytes},
            )
        chunks.append(chunk)
    data = b"".join(chunks)
    if not data:
        raise InvalidParametersError(
            code="empty_upload",
            message="Uploaded file is empty.",
            details={},
        )
    return data


def _extract_medicine_candidates(
    lines: list[str],
    med_repo: MedicineStoreRepository,
) -> list[ScannedMedicineCandidate]:
    medicines = med_repo.list_medicines()
    best_by_med_id: dict[str, ScannedMedicineCandidate] = {}

    for line in lines:
        snippet = line.strip()
        if len(snippet) < 3:
            continue
        for med in medicines:
            hit = evaluate_medicine_match(snippet, med, allow_prefix=False)
            if hit is None:
                continue
            match_type, match_confidence, explanation = hit
            med_result = build_medicine_search_result(
                med,
                match_type=match_type,
                match_confidence=match_confidence,
                explanation=explanation,
            )
            candidate = ScannedMedicineCandidate(
                confirmed=False,
                review_status="unconfirmed_candidate",
                ocr_snippet=snippet,
                match_type=match_type,
                match_confidence=match_confidence,
                explanation=explanation,
                confirmation_notice=MEDICINE_CONFIRMATION_NOTICE,
                medicine=med_result,
            )
            existing = best_by_med_id.get(med.med_id)
            if (
                existing is None
                or _CONFIDENCE_ORDER[candidate.match_confidence]
                > _CONFIDENCE_ORDER[existing.match_confidence]
            ):
                best_by_med_id[med.med_id] = candidate

    results = list(best_by_med_id.values())
    results.sort(
        key=lambda c: (-_CONFIDENCE_ORDER[c.match_confidence], c.medicine.med_id)
    )
    return results


def _build_test_phrases(test: LabTestPrice) -> tuple[str, list[str]]:
    full_norm = re.sub(r"\s+", " ", test.test_name.strip().lower())
    base = re.sub(r"\s*\([^)]*\)\s*", " ", test.test_name).strip().lower()
    base = re.sub(r"\s+", " ", base)
    aliases: list[str] = []
    if base and base != full_norm and len(base) >= 4:
        aliases.append(base)
    for paren in re.findall(r"\(([^)]+)\)", test.test_name):
        for part in re.split(r"[,/]", paren):
            token = part.strip().lower()
            if len(token) >= 3 and re.fullmatch(r"[a-z0-9]+", token):
                aliases.append(token)
    return full_norm, aliases


def _extract_test_candidates(
    lines: list[str],
    facility_repo: FacilityRepository,
) -> list[ScannedTestCandidate]:
    # Deduplicate test references by normalized test_name so each test surfaces once
    unique_tests: dict[str, LabTestPrice] = {}
    for test in facility_repo.list_lab_test_prices():
        key = re.sub(r"\s+", " ", test.test_name.strip().lower())
        if key not in unique_tests:
            unique_tests[key] = test

    best_by_test: dict[str, ScannedTestCandidate] = {}

    for line in lines:
        snippet = line.strip()
        if len(snippet) < 3:
            continue
        line_norm = re.sub(r"\s+", " ", snippet.lower())
        for key, test in unique_tests.items():
            full_norm, aliases = _build_test_phrases(test)
            confidence: MatchConfidence | None = None
            explanation = ""
            if full_norm in line_norm:
                confidence = "exact"
                explanation = (
                    f"OCR line contains full test name '{test.test_name}'. "
                    "Verify with the ordering doctor or diagnostic lab."
                )
            else:
                for alias in aliases:
                    if re.search(rf"\b{re.escape(alias)}\b", line_norm):
                        confidence = "close"
                        explanation = (
                            f"OCR line matched test term/abbreviation '{alias}' for "
                            f"'{test.test_name}'. Confirm exact test requested with "
                            "doctor or lab."
                        )
                        break

            if confidence is None:
                continue

            candidate = ScannedTestCandidate(
                confirmed=False,
                review_status="unconfirmed_candidate",
                ocr_snippet=snippet,
                match_confidence=confidence,
                explanation=explanation,
                test_reference=LabTestReference(
                    test_id=test.test_id,
                    lab_id=test.lab_id,
                    test_name=test.test_name,
                    category=test.category,
                    lab_price_inr=test.lab_price_inr,
                    avg_hospital_price_inr=test.avg_hospital_price_inr,
                    fasting_required=test.fasting_required,
                    source=test.source,
                    data_status=test.data_status,
                    last_verified=test.last_verified,
                ),
            )
            existing = best_by_test.get(key)
            if (
                existing is None
                or _CONFIDENCE_ORDER[candidate.match_confidence]
                > _CONFIDENCE_ORDER[existing.match_confidence]
            ):
                best_by_test[key] = candidate

    results = list(best_by_test.values())
    results.sort(
        key=lambda c: (-_CONFIDENCE_ORDER[c.match_confidence], c.test_reference.test_name)
    )
    return results


async def scan_record(
    *,
    upload: UploadFile,
    record_type: RecordType | None,
    max_upload_bytes: int,
    ocr_engine: OCREngine,
    med_repo: MedicineStoreRepository,
    facility_repo: FacilityRepository,
) -> ApiResponse[ScanResponseData]:
    """Validate uploaded image, run OCR using a temporary file, clean up, and extract candidates."""
    ext = _validate_file_metadata(upload.filename, upload.content_type)
    file_bytes = await _read_bounded_upload(upload, max_upload_bytes)

    detected_fmt = _detect_image_format(file_bytes)
    expected_fmt = "png" if ext == ".png" else "jpeg"
    if detected_fmt is None or detected_fmt != expected_fmt:
        raise AppError(
            status_code=415,
            code="unsupported_file_type",
            message=(
                "Uploaded file content does not match a valid JPG/JPEG or PNG image."
            ),
            details={"expected_format": expected_fmt, "detected_format": detected_fmt},
        )

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp_file:
            tmp_file.write(file_bytes)
            tmp_path = Path(tmp_file.name)

        ocr_result = ocr_engine.extract_text(tmp_path)
    finally:
        if tmp_path is not None and tmp_path.exists():
            try:
                os.unlink(tmp_path)
            except OSError as exc:
                logger.warning(
                    "Failed to delete temporary OCR file %s: %s", tmp_path, exc
                )

    lines = [ln.strip() for ln in ocr_result.raw_text.splitlines() if ln.strip()]
    medicine_candidates = _extract_medicine_candidates(lines, med_repo)
    test_candidates = _extract_test_candidates(lines, facility_repo)

    warnings = list(ocr_result.warnings)
    warnings.append(
        "All extracted medicine and test candidates are unconfirmed and require "
        "manual review against the original document."
    )
    if medicine_candidates:
        warnings.append(
            "OCR text may miss or misread strength, dosage form, or pack size. "
            + MEDICINE_CONFIRMATION_NOTICE
        )
    if record_type == "prescription":
        warnings.append(
            "Handwritten prescriptions frequently cause OCR errors; double-check every line."
        )

    provenance_records = [c.medicine for c in medicine_candidates] + [
        c.test_reference for c in test_candidates
    ]

    data = ScanResponseData(
        record_type=record_type,
        ocr_engine=ocr_result.engine_name,
        raw_text=ocr_result.raw_text,
        medicine_candidates=medicine_candidates,
        test_candidates=test_candidates,
        warnings=warnings,
        disclaimer=OCR_DISCLAIMER,
        confirmation_notice=MEDICINE_CONFIRMATION_NOTICE,
        persisted=False,
    )

    meta = build_response_meta(
        provenance_records,
        extra_notes=[OCR_DISCLAIMER],
    )
    return ApiResponse(data=data, meta=meta, error=None)
