"""Per-user / per-IP request limits for endpoints that cost money, CPU, or can be brute-forced.

Kept in process memory, like the login limiter: it resets on restart and is not shared between
workers. That fits the current deployment (one worker). With several workers or instances, move
the counters to Redis or a table; the call sites stay the same.

The key is the user id from the request's token when there is one (decoded, not looked up: the
endpoint still authenticates), otherwise the client address. Behind the BFF every request comes
from the BFF's address, so IP keys are only used where there is no user yet (registration), and
there the first X-Forwarded-For hop is used. That header can be forged by a client that reaches
the backend directly; it can only weaken the limit for that client, never grant access.
"""

from __future__ import annotations

from collections.abc import Callable

from fastapi import HTTPException, Request, status

from app.config import settings
from app.security.dependencies import RateLimiter, extract_token
from app.security.tokens import decode_access_token

_LIMITERS: dict[str, RateLimiter] = {}


def reset_all() -> None:
    """Forget every counter (tests, or an operator after an incident)."""
    for limiter in _LIMITERS.values():
        limiter.attempts.clear()


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    first = forwarded.split(",")[0].strip()
    if first:
        return first
    return request.client.host if request.client else "unknown"


def _user_key(request: Request) -> str:
    token = extract_token(request)
    payload = decode_access_token(token) if token else None
    sub = (payload or {}).get("sub")
    return f"user:{sub}" if sub else f"ip:{client_ip(request)}"


def rate_limit(name: str, max_requests: int, window_seconds: int, per: str = "user") -> Callable[[Request], None]:
    """FastAPI dependency: refuse with 429 once ``max_requests`` were made in ``window_seconds``."""
    limiter = _LIMITERS.setdefault(name, RateLimiter(max_requests=max_requests, window_seconds=window_seconds))
    minutes = max(1, round(window_seconds / 60))

    def dependency(request: Request) -> None:
        if not settings.RATE_LIMIT_ENABLED:
            return
        key = f"ip:{client_ip(request)}" if per == "ip" else _user_key(request)
        if not limiter.is_allowed(key):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Terlalu banyak permintaan. Coba lagi dalam {minutes} menit.",
                headers={"Retry-After": str(window_seconds)},
            )

    return dependency
