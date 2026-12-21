"""Unified LLM & Vision client with automatic provider fallback.

Routing order (all configurable via environment variables):
- Text / Chat / Summarization:  **Groq** (primary) -> **OpenRouter** (fallback) -> offline
- Opt-in Vision (handwritten):  **Gemini Vision** (primary) -> **OpenRouter Vision** (fallback) -> None

Never leaks API keys, never raises unhandled exceptions on network/quota failures
so callers seamlessly degrade to deterministic offline logic.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from typing import Any

import httpx

logger = logging.getLogger("arogya.llm")


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _parse_json_obj(raw: str) -> dict[str, Any] | None:
    cleaned = _strip_json_fences(raw)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        pass
    decoder = json.JSONDecoder()
    idx = cleaned.find("{")
    while idx != -1:
        try:
            obj, _ = decoder.raw_decode(cleaned[idx:])
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
        idx = cleaned.find("{", idx + 1)
    return None


class LLMClient:
    """Thin, dependency-minimal HTTP client for Groq, OpenRouter, and Gemini Vision."""

    def __init__(
        self,
        groq_api_key: str | None = None,
        groq_model: str | None = None,
        openrouter_api_key: str | None = None,
        openrouter_model: str | None = None,
        openrouter_vision_model: str | None = None,
        gemini_api_key: str | None = None,
        gemini_vision_model: str | None = None,
        text_provider_order: list[str] | None = None,
        vision_provider_order: list[str] | None = None,
        timeout_sec: float = 20.0,
    ) -> None:
        self.groq_api_key = (groq_api_key if groq_api_key is not None else os.getenv("GROQ_API_KEY", "")).strip() or None
        self.groq_model = (groq_model or os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")).strip()
        self.openrouter_api_key = (
            openrouter_api_key if openrouter_api_key is not None else os.getenv("OPENROUTER_API_KEY", "")
        ).strip() or None
        self.openrouter_model = (
            openrouter_model or os.getenv("OPENROUTER_MODEL", "google/gemma-4-31b-it:free")
        ).strip()
        self.openrouter_vision_model = (
            openrouter_vision_model or os.getenv("OPENROUTER_VISION_MODEL", "google/gemini-2.0-flash-001")
        ).strip()
        self.gemini_api_key = (
            gemini_api_key if gemini_api_key is not None else os.getenv("GEMINI_API_KEY", "")
        ).strip() or None
        self.gemini_vision_model = (
            gemini_vision_model or os.getenv("GEMINI_VISION_MODEL", "gemini-2.5-flash")
        ).strip()
        raw_text_order = os.getenv("LLM_PROVIDER_ORDER", "groq,openrouter")
        raw_vis_order = os.getenv("VISION_PROVIDER_ORDER", "gemini,openrouter")
        self.text_provider_order = text_provider_order or [
            p.strip().lower() for p in raw_text_order.split(",") if p.strip()
        ]
        self.vision_provider_order = vision_provider_order or [
            p.strip().lower() for p in raw_vis_order.split(",") if p.strip()
        ]
        self.timeout_sec = timeout_sec
        self.last_error_note: str | None = None

    def provider_status(self) -> dict[str, Any]:
        """Return safe configuration status without revealing secrets."""
        return {
            "groq_configured": bool(self.groq_api_key),
            "groq_model": self.groq_model,
            "openrouter_configured": bool(self.openrouter_api_key),
            "openrouter_model": self.openrouter_model,
            "gemini_vision_configured": bool(self.gemini_api_key),
            "gemini_vision_model": self.gemini_vision_model,
            "openrouter_vision_model": self.openrouter_vision_model,
            "text_provider_order": self.text_provider_order,
            "vision_provider_order": self.vision_provider_order,
        }

    def _call_openai_compat(
        self,
        url: str,
        api_key: str,
        model: str,
        messages: list[dict[str, Any]],
        json_mode: bool = False,
        extra_headers: dict[str, str] | None = None,
        temperature: float = 0.2,
    ) -> str | None:
        headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
        if extra_headers:
            headers.update(extra_headers)
        body: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": 900,
        }
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        try:
            with httpx.Client(timeout=self.timeout_sec) as client:
                resp = client.post(url, headers=headers, json=body)
                if resp.status_code != 200:
                    logger.warning("LLM provider returned HTTP %s for model %s.", resp.status_code, model)
                    self._record_error(url, resp.status_code)
                    return None
                data = resp.json()
                return data["choices"][0]["message"]["content"]
        except Exception as exc:
            logger.warning("LLM provider call failed (%s) for model %s.", type(exc).__name__, model)
            provider_label = "Groq" if "groq.com" in url else ("OpenRouter" if "openrouter.ai" in url else "Cloud AI")
            self._append_error(f"{provider_label} unavailable ({type(exc).__name__})")
            return None

    def _record_error(self, url: str, status_code: int) -> None:
        provider_label = "Groq" if "groq.com" in url else ("OpenRouter" if "openrouter.ai" in url else "Cloud AI")
        reason = "rate-limited (HTTP 429)" if status_code == 429 else f"HTTP {status_code}"
        self._append_error(f"{provider_label} {reason}")

    def _append_error(self, note: str) -> None:
        if self.last_error_note:
            if note not in self.last_error_note:
                self.last_error_note = f"{self.last_error_note}; {note}"
        else:
            self.last_error_note = note

    def complete_json(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.2,
    ) -> dict[str, Any] | None:
        """Try Groq -> OpenRouter to produce a parsed JSON object; else None."""
        self.last_error_note = None
        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]
        for provider in self.text_provider_order:
            raw: str | None = None
            if provider == "groq" and self.groq_api_key:
                raw = self._call_openai_compat(
                    url="https://api.groq.com/openai/v1/chat/completions",
                    api_key=self.groq_api_key,
                    model=self.groq_model,
                    messages=messages,
                    json_mode=True,
                    temperature=temperature,
                )
            elif provider == "openrouter" and self.openrouter_api_key:
                raw = self._call_openai_compat(
                    url="https://openrouter.ai/api/v1/chat/completions",
                    api_key=self.openrouter_api_key,
                    model=self.openrouter_model,
                    messages=messages,
                    json_mode=False,
                    extra_headers={"X-Title": "Arogya HackXCraft"},
                    temperature=temperature,
                )
            if raw:
                parsed = _parse_json_obj(raw)
                if parsed is not None:
                    parsed["_provider"] = provider
                    return parsed
        return None

    def extract_document_vision(
        self,
        image_bytes: bytes,
        mime_type: str = "image/png",
    ) -> dict[str, Any] | None:
        """Opt-in cloud vision extraction (Gemini Vision primary -> OpenRouter fallback)."""
        b64 = base64.b64encode(image_bytes).decode("ascii")
        prompt = (
            "Extract visible text from this medical document (prescription, lab report, or bill) "
            "accurately WITHOUT diagnosing or guessing unreadable drug names. Return STRICT JSON only:\n"
            '{"raw_text": "...", "medicines": [{"name": "...", "dosage": "...", "duration": "..."}], '
            '"tests": ["..."], "billed_items": [{"item_name": "...", "billed_inr": 0}], '
            '"uncertain_notes": ["..."]}'
        )
        for provider in self.vision_provider_order:
            raw: str | None = None
            if provider == "gemini" and self.gemini_api_key:
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{self.gemini_vision_model}:generateContent"
                )
                payload = {
                    "contents": [
                        {
                            "parts": [
                                {"text": prompt},
                                {"inline_data": {"mime_type": mime_type, "data": b64}},
                            ]
                        }
                    ],
                    "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
                }
                try:
                    with httpx.Client(timeout=self.timeout_sec) as client:
                        resp = client.post(
                            url,
                            headers={"x-goog-api-key": self.gemini_api_key},
                            json=payload,
                        )
                        if resp.status_code == 200:
                            data = resp.json()
                            raw = data["candidates"][0]["content"]["parts"][0]["text"]
                        else:
                            logger.warning("Gemini Vision returned HTTP %s.", resp.status_code)
                except Exception as exc:
                    logger.warning("Gemini Vision call failed (%s).", type(exc).__name__)
                    raw = None
            elif provider == "openrouter" and self.openrouter_api_key:
                messages = [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64}"}},
                        ],
                    }
                ]
                raw = self._call_openai_compat(
                    url="https://openrouter.ai/api/v1/chat/completions",
                    api_key=self.openrouter_api_key,
                    model=self.openrouter_vision_model,
                    messages=messages,
                    extra_headers={"X-Title": "Arogya HackXCraft"},
                    temperature=0.1,
                )
            if raw:
                parsed = _parse_json_obj(raw)
                if parsed is not None:
                    parsed["_provider"] = f"{provider}_vision"
                    return parsed
        return None
