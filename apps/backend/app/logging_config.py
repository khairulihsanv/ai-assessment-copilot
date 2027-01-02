"""Logging for production: one JSON object per line, and one line per request without any body.

Student answers, uploaded files, tokens and form fields are never logged: the request line holds
only method, route, status, duration and a request id the caller can quote when reporting a problem.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
import time
import uuid
from datetime import UTC, datetime
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.services.observability import metrics_aggregator, reset_request_id, set_request_id

REQUEST_ID_HEADER = b"x-request-id"
_VALID_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_request_logger = logging.getLogger("dexa.request")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key in ("request_id", "method", "route", "status", "duration_ms"):
            value = getattr(record, key, None)
            if value is not None:
                entry[key] = value
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def configure_logging() -> None:
    """LOG_FORMAT=json (default) or text; LOG_LEVEL=INFO by default."""
    level = os.getenv("LOG_LEVEL", "INFO").upper()
    handler = logging.StreamHandler(sys.stdout)
    if os.getenv("LOG_FORMAT", "json").lower() == "json":
        handler.setFormatter(JsonFormatter())
    else:
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    # Our middleware logs requests; uvicorn's access log would repeat them with the client address.
    logging.getLogger("uvicorn.access").disabled = True


class RequestLogMiddleware:
    """Pure ASGI (not BaseHTTPMiddleware), so streaming responses such as AI draft progress still stream."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming_id: str | None = None
        for name, value in scope.get("headers") or ():
            if name.lower() == REQUEST_ID_HEADER:
                candidate = value.decode("latin-1").strip()
                if _VALID_REQUEST_ID_RE.match(candidate):
                    incoming_id = candidate
                break

        request_id = incoming_id or uuid.uuid4().hex[:16]
        ctx_token = set_request_id(request_id)
        started = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                message.setdefault("headers", [])
                message["headers"] = [*message["headers"], (REQUEST_ID_HEADER, request_id.encode())]
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            route = scope.get("route")
            route_path = getattr(route, "path", None) or "(unmatched)"
            duration_ms = round((time.perf_counter() - started) * 1000, 1)
            method = scope.get("method") or "GET"
            _request_logger.info(
                "request",
                extra={
                    "request_id": request_id,
                    "method": method,
                    # The route template (".../{assignment_id}/submissions"), not the raw URL: no ids, no query.
                    "route": route_path,
                    "status": status_code,
                    "duration_ms": duration_ms,
                },
            )
            metrics_aggregator.record(method, route_path, status_code, duration_ms)
            reset_request_id(ctx_token)
