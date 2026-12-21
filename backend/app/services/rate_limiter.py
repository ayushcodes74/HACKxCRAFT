"""Lightweight in-memory sliding-window rate limiter for expensive endpoints."""

from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque

from fastapi import Depends, Request

from app.config import Settings, get_settings
from app.exceptions import AppError


class SlidingWindowRateLimiter:
    """Thread-safe per-key sliding-window rate limiter."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._events: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def check(self, scope: str, client_key: str, *, limit: int, window_seconds: int = 60) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        bucket_key = (scope, client_key)
        with self._lock:
            dq = self._events[bucket_key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, math.ceil(dq[0] + window_seconds - now))
                raise AppError(
                    status_code=429,
                    code="rate_limited",
                    message=(
                        f"Rate limit exceeded for {scope} endpoint "
                        f"({limit} requests per {window_seconds}s). Please retry shortly."
                    ),
                    details={
                        "scope": scope,
                        "limit": limit,
                        "window_seconds": window_seconds,
                        "retry_after_seconds": retry_after,
                    },
                )
            dq.append(now)
            # Periodic cleanup to prevent unbounded growth in long-running processes
            if len(self._events) > 2048:
                stale_keys = [k for k, q in self._events.items() if not q or q[-1] <= cutoff]
                for k in stale_keys:
                    del self._events[k]

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


_RATE_LIMITER = SlidingWindowRateLimiter()


def reset_rate_limiter() -> None:
    """Clear all in-memory rate limiter buckets (useful for tests)."""
    _RATE_LIMITER.reset()


def _client_key(request: Request) -> str:
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def enforce_rate_limit(
    request: Request,
    *,
    scope: str,
    limit: int,
    settings: Settings,
    window_seconds: int = 60,
) -> None:
    """Apply the shared limiter directly from a route that needs a custom scope."""
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check(
        scope,
        _client_key(request),
        limit=limit,
        window_seconds=window_seconds,
    )


def rate_limit_ocr(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check("ocr", _client_key(request), limit=settings.rate_limit_ocr_per_minute)


def rate_limit_chat(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check("chat", _client_key(request), limit=settings.rate_limit_chat_per_minute)


def rate_limit_ai(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check("ai", _client_key(request), limit=settings.rate_limit_ai_per_minute)


def rate_limit_share_public(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check("share_public", _client_key(request), limit=30)


def rate_limit_share_file(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check("share_file", _client_key(request), limit=60)


def rate_limit_share_create(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    if not settings.rate_limit_enabled:
        return
    _RATE_LIMITER.check("share_create", _client_key(request), limit=20)
