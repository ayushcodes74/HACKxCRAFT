"""Strict file signature, MIME type, size limit, and structural document validation."""

from __future__ import annotations

import hashlib
import io
import re
from dataclasses import dataclass
from pathlib import Path

from fastapi import UploadFile

from app.exceptions import AppError, InvalidParametersError

_READ_CHUNK_SIZE = 64 * 1024
_MAX_IMAGE_PIXELS = 25_000_000

_EXT_TO_FORMAT: dict[str, str] = {
    ".png": "png",
    ".jpg": "jpeg",
    ".jpeg": "jpeg",
    ".webp": "webp",
    ".pdf": "pdf",
}

_FORMAT_TO_MIME: dict[str, str] = {
    "png": "image/png",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "pdf": "application/pdf",
}

_ALLOWED_MIMES_BY_FORMAT: dict[str, set[str]] = {
    "png": {"image/png"},
    "jpeg": {"image/jpeg", "image/jpg"},
    "webp": {"image/webp"},
    "pdf": {"application/pdf"},
}

_ALL_ALLOWED_MIMES = frozenset(
    {"image/png", "image/jpeg", "image/jpg", "image/webp", "application/pdf"}
)


@dataclass(frozen=True)
class ValidatedUpload:
    """Result of validating an uploaded medical document."""

    raw_bytes: bytes
    detected_format: str
    mime_type: str
    size_bytes: int
    sha256_hex: str
    safe_filename: str


def detect_document_magic(data: bytes) -> str | None:
    """Inspect magic bytes to determine canonical format ('png'|'jpeg'|'webp'|'pdf')."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "webp"
    if data.lstrip()[:5] == b"%PDF-" and data.startswith(b"%PDF-"):
        return "pdf"
    return None


def sanitize_filename(filename: str | None, fallback_ext: str) -> str:
    """Produce a safe ASCII-ish filename with no path traversal or header injection."""
    base = Path(filename or "").name.strip()
    cleaned = re.sub(r"[^A-Za-z0-9._\-() ]+", "_", base).strip(" ._")
    if not cleaned:
        cleaned = f"medical_document.{fallback_ext}"
    if len(cleaned) > 120:
        stem = Path(cleaned).stem[:100]
        ext = Path(cleaned).suffix[:12] or f".{fallback_ext}"
        cleaned = f"{stem}{ext}"
    return cleaned


def _verify_document_structure(data: bytes, fmt: str) -> None:
    """Verify the payload is structurally valid and within safe pixel limits."""
    if fmt in {"png", "jpeg", "webp"}:
        try:
            from PIL import Image, UnidentifiedImageError  # type: ignore[import-untyped]
        except ImportError:
            return
        try:
            with Image.open(io.BytesIO(data)) as img:
                w, h = img.size
                if w <= 0 or h <= 0 or (w * h) > _MAX_IMAGE_PIXELS:
                    raise AppError(
                        status_code=415,
                        code="unsupported_file_type",
                        message="Image dimensions are invalid or exceed safe resolution limits.",
                        details={"width": w, "height": h, "max_pixels": _MAX_IMAGE_PIXELS},
                    )
                actual_fmt = (img.format or "").lower()
                if actual_fmt and actual_fmt != fmt:
                    raise AppError(
                        status_code=415,
                        code="unsupported_file_type",
                        message="Image content does not match its file signature.",
                        details={"expected": fmt, "detected": actual_fmt},
                    )
                img.verify()
        except AppError:
            raise
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
            raise AppError(
                status_code=415,
                code="unsupported_file_type",
                message="Uploaded image could not be decoded or appears corrupted.",
                details={"format": fmt},
            ) from exc
        return

    if fmt == "pdf":
        try:
            import pymupdf as fitz  # type: ignore[import-untyped]
        except ImportError:
            return
        try:
            with fitz.open(stream=data, filetype="pdf") as doc:
                if doc.page_count < 1:
                    raise AppError(
                        status_code=415,
                        code="unsupported_file_type",
                        message="Uploaded PDF contains no pages.",
                        details={},
                    )
        except AppError:
            raise
        except Exception as exc:
            raise AppError(
                status_code=415,
                code="unsupported_file_type",
                message="Uploaded PDF is corrupted or unsupported.",
                details={},
            ) from exc


async def validate_medical_document_upload(
    upload: UploadFile,
    *,
    max_upload_bytes: int,
    verify_structure: bool = True,
) -> ValidatedUpload:
    """Validate extension, declared MIME, size bounds, magic signature, and structure."""
    ext = Path(upload.filename or "").suffix.lower()
    expected_fmt = _EXT_TO_FORMAT.get(ext)
    if expected_fmt is None:
        raise AppError(
            status_code=415,
            code="unsupported_file_type",
            message="Only PNG, JPG, JPEG, WebP, and PDF documents are supported.",
            details={
                "extension": ext or None,
                "allowed_extensions": sorted(_EXT_TO_FORMAT.keys()),
            },
        )

    declared_mime = ""
    if upload.content_type:
        declared_mime = upload.content_type.split(";", 1)[0].strip().lower()
        if (
            declared_mime
            and declared_mime not in _ALL_ALLOWED_MIMES
            and declared_mime != "application/octet-stream"
        ):
            raise AppError(
                status_code=415,
                code="unsupported_file_type",
                message=(
                    f"Unsupported content type '{declared_mime}'. "
                    "Upload image/png, image/jpeg, image/webp, or application/pdf."
                ),
                details={
                    "content_type": declared_mime,
                    "allowed_content_types": sorted(_ALL_ALLOWED_MIMES),
                },
            )
        if (
            declared_mime
            and declared_mime != "application/octet-stream"
            and declared_mime not in _ALLOWED_MIMES_BY_FORMAT[expected_fmt]
        ):
            raise AppError(
                status_code=415,
                code="unsupported_file_type",
                message=(
                    f"File extension '{ext}' does not match declared content type '{declared_mime}'."
                ),
                details={"extension": ext, "content_type": declared_mime},
            )

    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_READ_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_upload_bytes:
            raise AppError(
                status_code=413,
                code="file_too_large",
                message=f"Uploaded file exceeds maximum allowed size of {max_upload_bytes} bytes.",
                details={"max_upload_bytes": max_upload_bytes},
            )
        chunks.append(chunk)

    raw_bytes = b"".join(chunks)
    if not raw_bytes:
        raise InvalidParametersError(
            code="empty_upload",
            message="Uploaded file is empty.",
            details={},
        )

    detected_fmt = detect_document_magic(raw_bytes)
    if detected_fmt is None:
        raise AppError(
            status_code=415,
            code="unsupported_file_type",
            message="File signature does not match a valid PNG, JPEG, WebP, or PDF document.",
            details={"allowed_extensions": sorted(_EXT_TO_FORMAT.keys())},
        )
    if detected_fmt != expected_fmt:
        raise AppError(
            status_code=415,
            code="unsupported_file_type",
            message=(
                f"File signature ('{detected_fmt}') does not match file extension ('{ext}')."
            ),
            details={"extension": ext, "detected_format": detected_fmt},
        )

    if verify_structure:
        _verify_document_structure(raw_bytes, detected_fmt)

    canonical_mime = _FORMAT_TO_MIME[detected_fmt]
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    safe_name = sanitize_filename(upload.filename, detected_fmt)
    return ValidatedUpload(
        raw_bytes=raw_bytes,
        detected_format=detected_fmt,
        mime_type=canonical_mime,
        size_bytes=len(raw_bytes),
        sha256_hex=sha256_hex,
        safe_filename=safe_name,
    )
