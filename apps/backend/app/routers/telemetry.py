"""Ingest endpoint for frontend client/BFF errors so FE and BE issues share one monitor."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.security.dependencies import extract_token
from app.security.rate_limit import rate_limit
from app.security.tokens import decode_access_token
from app.services.observability import get_request_id, record_error, sanitize_text

telemetry_router = APIRouter(prefix="/telemetry", tags=["telemetry"])

_ALLOWED_META_KEYS = frozenset({"browser", "viewport", "component", "digest", "backendStatus", "method"})


class ClientErrorPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Literal["FRONTEND_CLIENT", "FRONTEND_BFF"] = "FRONTEND_CLIENT"
    severity: Literal["WARNING", "ERROR", "CRITICAL"] = "ERROR"
    requestId: str | None = Field(default=None, max_length=64)
    route: str = Field(min_length=1, max_length=256)
    httpStatus: int | None = Field(default=None, ge=100, le=599)
    errorType: str = Field(default="ClientError", min_length=1, max_length=120)
    message: str = Field(min_length=1, max_length=1000)
    meta: dict[str, Any] | None = None


def _clean_client_meta(meta: dict[str, Any] | None) -> dict[str, Any] | None:
    if not meta:
        return None
    cleaned: dict[str, Any] = {}
    for key, value in meta.items():
        if key not in _ALLOWED_META_KEYS:
            continue
        if isinstance(value, (bool, int)):
            cleaned[key] = value
        elif isinstance(value, str):
            cleaned[key] = sanitize_text(value, 200)
    return cleaned or None


def _optional_user_from_request(request: Request) -> tuple[str | None, str | None]:
    token = extract_token(request)
    if not token:
        return None, None
    payload = decode_access_token(token)
    if not payload:
        return None, None
    user_id = payload.get("sub") or payload.get("id")
    role = payload.get("role")
    return (str(user_id) if user_id else None, str(role) if role else None)


@telemetry_router.post(
    "/client-error",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("telemetry-client-error", max_requests=30, window_seconds=60, per="ip"))],
)
def ingest_client_error(payload: ClientErrorPayload, request: Request) -> dict[str, Any]:
    """Record a sanitized frontend or BFF error event without requiring a session."""
    user_id, user_role = _optional_user_from_request(request)
    event_id = record_error(
        source=payload.source,
        severity=payload.severity,
        request_id=payload.requestId or get_request_id(),
        method=str(payload.meta.get("method"))[:16] if payload.meta and payload.meta.get("method") else None,
        route=payload.route,
        http_status=payload.httpStatus,
        error_type=payload.errorType,
        message=payload.message,
        user_id=user_id,
        user_role=user_role,
        meta=_clean_client_meta(payload.meta),
    )
    return {"recorded": event_id is not None, "id": event_id}
