"""Observability helpers for admin monitoring: errors, activity log book, and HTTP metrics.

All writes are best-effort and swallow internal storage failures so logging never breaks
user-facing requests. Student answers, passwords, tokens, and scan images are never stored.
"""

from __future__ import annotations

import contextlib
import hashlib
import logging
import re
import threading
import time
from contextvars import ContextVar, Token
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

import app.database as app_db
from app.models.models import ActivityLog, ErrorEvent, HttpMetricHourly, User, generate_id, utc_now

logger = logging.getLogger("dexa.observability")

request_id_ctx: ContextVar[str | None] = ContextVar("request_id", default=None)

_BEARER_RE = re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE)
_SECRET_KV_RE = re.compile(r"(?i)\b(password|passwd|secret|token|api[_-]?key|authorization)\s*([:=])\s*([^\s,;'\"]+)")
_UUID_OR_ID_RE = re.compile(
    r"\b(?:c[0-9a-f]{20,32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b", re.IGNORECASE
)
_LONG_NUM_RE = re.compile(r"\b\d{3,}\b")


def get_request_id() -> str | None:
    return request_id_ctx.get()


def set_request_id(value: str | None) -> Token[str | None]:
    return request_id_ctx.set(value)


def reset_request_id(token: Token[str | None]) -> None:
    request_id_ctx.reset(token)


def sanitize_text(value: str | None, max_len: int = 1000) -> str | None:
    if value is None:
        return None
    cleaned = _BEARER_RE.sub("Bearer [REDACTED]", str(value))
    cleaned = _SECRET_KV_RE.sub(lambda m: f"{m.group(1)}{m.group(2)}[REDACTED]", cleaned)
    if len(cleaned) > max_len:
        return cleaned[: max_len - 3] + "..."
    return cleaned


def mask_ip(ip: str | None) -> str | None:
    if not ip:
        return None
    raw = ip.strip()
    if "." in raw:
        parts = raw.split(".")
        if len(parts) == 4:
            return f"{parts[0]}.{parts[1]}.{parts[2]}.0"
    if ":" in raw:
        segments = raw.split(":")
        return ":".join(segments[:3]) + "::" if len(segments) > 3 else raw
    return raw[:45]


def make_fingerprint(
    source: str,
    route: str | None,
    http_status: int | None,
    error_type: str | None,
    message: str | None,
) -> str:
    norm_msg = (message or "").strip().lower()
    norm_msg = _UUID_OR_ID_RE.sub("<id>", norm_msg)
    norm_msg = _LONG_NUM_RE.sub("<n>", norm_msg)
    norm_msg = norm_msg[:240]
    raw = f"{source}|{route or ''}|{http_status or ''}|{error_type or ''}|{norm_msg}"
    return hashlib.sha256(raw.encode("utf-8", errors="ignore")).hexdigest()[:24]


def _role_value(role: Any) -> str | None:
    if role is None:
        return None
    return str(role.value) if hasattr(role, "value") else str(role)


def _sanitize_meta(meta: dict[str, Any] | None) -> dict[str, Any] | None:
    if not meta:
        return None
    safe: dict[str, Any] = {}
    for key, val in meta.items():
        key_str = str(key)[:64]
        lowered = key_str.lower()
        if any(s in lowered for s in ("password", "secret", "token", "authorization", "cookie", "content", "answer")):
            continue
        if isinstance(val, str):
            safe[key_str] = sanitize_text(val, 240)
        elif isinstance(val, (int, float, bool)) or val is None:
            safe[key_str] = val
        elif isinstance(val, list):
            safe[key_str] = [sanitize_text(str(item), 120) for item in val[:20]]
        elif isinstance(val, dict):
            nested = _sanitize_meta(val)
            if nested is not None:
                safe[key_str] = nested
        else:
            safe[key_str] = sanitize_text(str(val), 240)
    return safe or None


def record_error(
    *,
    source: str,
    message: str,
    severity: str = "ERROR",
    request_id: str | None = None,
    method: str | None = None,
    route: str | None = None,
    http_status: int | None = None,
    error_type: str | None = None,
    stack_trace: str | None = None,
    user_id: str | None = None,
    user_role: str | None = None,
    meta: dict[str, Any] | None = None,
    db: Session | None = None,
) -> str | None:
    """Persist an error event with 24h fingerprint deduplication. Never raises."""
    owns_session = db is None
    session: Session | None = db
    try:
        if session is None:
            session = app_db.SessionLocal()

        clean_msg = sanitize_text(message, 2000) or "Unknown error"
        clean_stack = sanitize_text(stack_trace, 6000)
        clean_route = sanitize_text(route, 256)
        clean_req_id = sanitize_text(request_id or get_request_id(), 64)
        clean_meta = _sanitize_meta(meta)
        fp = make_fingerprint(source, clean_route, http_status, error_type, clean_msg)
        now = utc_now()
        window_start = now - timedelta(hours=24)

        existing = (
            session.query(ErrorEvent)
            .filter(
                ErrorEvent.fingerprint == fp,
                ErrorEvent.status.in_(("OPEN", "ACKNOWLEDGED")),
                ErrorEvent.lastSeenAt >= window_start,
            )
            .order_by(ErrorEvent.lastSeenAt.desc())
            .first()
        )
        if existing is not None:
            existing.occurrences = int(existing.occurrences or 1) + 1  # type: ignore[assignment]
            existing.lastSeenAt = now  # type: ignore[assignment]
            if clean_req_id:
                existing.requestId = clean_req_id  # type: ignore[assignment]
            if clean_meta:
                existing.meta = clean_meta  # type: ignore[assignment]
            if user_id and not existing.userId:
                existing.userId = user_id  # type: ignore[assignment]
            if user_role and not existing.userRole:
                existing.userRole = user_role  # type: ignore[assignment]
            event_id = str(existing.id)
        else:
            event = ErrorEvent(
                fingerprint=fp,
                source=source,
                severity=severity,
                status="OPEN",
                requestId=clean_req_id,
                method=method[:16] if method else None,
                route=clean_route,
                httpStatus=http_status,
                errorType=error_type[:120] if error_type else None,
                message=clean_msg,
                stackTrace=clean_stack,
                userId=user_id,
                userRole=_role_value(user_role),
                meta=clean_meta,
                occurrences=1,
                firstSeenAt=now,
                lastSeenAt=now,
            )
            session.add(event)
            session.flush()
            event_id = str(event.id)

        if owns_session:
            session.commit()
        return event_id
    except Exception as exc:
        if owns_session and session is not None:
            with contextlib.suppress(Exception):
                session.rollback()
        logger.warning("Failed to record error event: %s", exc)
        return None
    finally:
        if owns_session and session is not None:
            session.close()


def record_activity(
    *,
    action: str,
    status: str = "SUCCESS",
    actor: User | None = None,
    actor_id: str | None = None,
    actor_name: str | None = None,
    actor_role: str | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
    request_id: str | None = None,
    ip_address: str | None = None,
    meta: dict[str, Any] | None = None,
    db: Session | None = None,
) -> str | None:
    """Persist an activity log entry. Never raises."""
    owns_session = db is None
    session: Session | None = db
    try:
        if session is None:
            session = app_db.SessionLocal()

        resolved_actor_id = actor_id if actor_id is not None else (str(actor.id) if actor else None)
        resolved_actor_name = actor_name if actor_name is not None else (str(actor.name) if actor else None)
        resolved_actor_role = _role_value(actor_role if actor_role is not None else (actor.role if actor else None))

        entry = ActivityLog(
            actorId=resolved_actor_id,
            actorName=sanitize_text(resolved_actor_name, 120),
            actorRole=resolved_actor_role,
            action=action[:80],
            targetType=target_type[:60] if target_type else None,
            targetId=target_id[:120] if target_id else None,
            status=status[:20],
            requestId=sanitize_text(request_id or get_request_id(), 64),
            ipAddress=mask_ip(ip_address),
            meta=_sanitize_meta(meta),
            createdAt=utc_now(),
        )
        session.add(entry)
        session.flush()
        entry_id = str(entry.id)
        if owns_session:
            session.commit()
        return entry_id
    except Exception as exc:
        if owns_session and session is not None:
            with contextlib.suppress(Exception):
                session.rollback()
        logger.warning("Failed to record activity log '%s': %s", action, exc)
        return None
    finally:
        if owns_session and session is not None:
            session.close()


@dataclass
class _BucketCounts:
    total: int = 0
    error_4xx: int = 0
    error_5xx: int = 0
    total_duration_ms: float = 0.0
    max_duration_ms: float = 0.0


class MetricsAggregator:
    """In-memory hourly aggregator flushed periodically to http_metrics_hourly."""

    def __init__(self, flush_interval_seconds: float = 30.0, flush_threshold: int = 100) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[tuple[datetime, str, str], _BucketCounts] = {}
        self._pending_count = 0
        self._last_flush = time.monotonic()
        self._flush_interval = flush_interval_seconds
        self._flush_threshold = flush_threshold

    def record(self, method: str, route: str, status_code: int, duration_ms: float) -> None:
        clean_route = (route or "(unmatched)")[:200]
        if clean_route.startswith("/health") or clean_route == "/ready":
            return
        clean_method = (method or "GET").upper()[:16]
        now = datetime.now(UTC)
        bucket_start = now.replace(minute=0, second=0, microsecond=0)
        key = (bucket_start, clean_method, clean_route)

        should_flush = False
        with self._lock:
            counts = self._buckets.get(key)
            if counts is None:
                counts = _BucketCounts()
                self._buckets[key] = counts
            counts.total += 1
            if 400 <= status_code < 500:
                counts.error_4xx += 1
            elif status_code >= 500:
                counts.error_5xx += 1
            dur = max(0.0, float(duration_ms))
            counts.total_duration_ms += dur
            if dur > counts.max_duration_ms:
                counts.max_duration_ms = dur
            self._pending_count += 1

            elapsed = time.monotonic() - self._last_flush
            if self._pending_count >= self._flush_threshold or elapsed >= self._flush_interval:
                should_flush = True

        if should_flush:
            self.flush()

    def flush(self, db: Session | None = None) -> int:
        with self._lock:
            if not self._buckets:
                self._last_flush = time.monotonic()
                return 0
            snapshot = self._buckets
            self._buckets = {}
            self._pending_count = 0
            self._last_flush = time.monotonic()

        owns_session = db is None
        session: Session | None = db
        try:
            if session is None:
                session = app_db.SessionLocal()

            bind = session.get_bind()
            dialect_name = bind.dialect.name if bind is not None else ""

            for (bucket_start, method, route), counts in snapshot.items():
                naive_bucket = (
                    bucket_start.astimezone(UTC).replace(tzinfo=None) if bucket_start.tzinfo else bucket_start
                )
                if dialect_name == "postgresql":
                    stmt = pg_insert(HttpMetricHourly).values(
                        id=generate_id(),
                        bucketStart=naive_bucket,
                        method=method,
                        route=route,
                        totalCount=counts.total,
                        error4xxCount=counts.error_4xx,
                        error5xxCount=counts.error_5xx,
                        totalDurationMs=counts.total_duration_ms,
                        maxDurationMs=counts.max_duration_ms,
                    )
                    from sqlalchemy import func as sa_func

                    stmt = stmt.on_conflict_do_update(
                        constraint="http_metrics_hourly_bucket_method_route_key",
                        set_={
                            "totalCount": HttpMetricHourly.totalCount + stmt.excluded.totalCount,
                            "error4xxCount": HttpMetricHourly.error4xxCount + stmt.excluded.error4xxCount,
                            "error5xxCount": HttpMetricHourly.error5xxCount + stmt.excluded.error5xxCount,
                            "totalDurationMs": HttpMetricHourly.totalDurationMs + stmt.excluded.totalDurationMs,
                            "maxDurationMs": sa_func.greatest(
                                HttpMetricHourly.maxDurationMs, stmt.excluded.maxDurationMs
                            ),
                        },
                    )
                    session.execute(stmt)
                else:
                    existing = (
                        session.query(HttpMetricHourly)
                        .filter(
                            HttpMetricHourly.bucketStart == naive_bucket,
                            HttpMetricHourly.method == method,
                            HttpMetricHourly.route == route,
                        )
                        .first()
                    )
                    if existing is None:
                        session.add(
                            HttpMetricHourly(
                                bucketStart=naive_bucket,
                                method=method,
                                route=route,
                                totalCount=counts.total,
                                error4xxCount=counts.error_4xx,
                                error5xxCount=counts.error_5xx,
                                totalDurationMs=counts.total_duration_ms,
                                maxDurationMs=counts.max_duration_ms,
                            )
                        )
                    else:
                        existing.totalCount = int(existing.totalCount or 0) + counts.total  # type: ignore[assignment]
                        existing.error4xxCount = int(existing.error4xxCount or 0) + counts.error_4xx  # type: ignore[assignment]
                        existing.error5xxCount = int(existing.error5xxCount or 0) + counts.error_5xx  # type: ignore[assignment]
                        existing.totalDurationMs = float(existing.totalDurationMs or 0.0) + counts.total_duration_ms  # type: ignore[assignment]
                        existing.maxDurationMs = max(float(existing.maxDurationMs or 0.0), counts.max_duration_ms)  # type: ignore[assignment]

            if owns_session:
                session.commit()
            else:
                session.flush()
            return len(snapshot)
        except Exception as exc:
            if owns_session and session is not None:
                with contextlib.suppress(Exception):
                    session.rollback()
            logger.warning("Failed to flush HTTP metrics: %s", exc)
            return 0
        finally:
            if owns_session and session is not None:
                session.close()


metrics_aggregator = MetricsAggregator()


def prune_old_records(db: Session, retention_days: int = 60) -> dict[str, int]:
    """Delete old logs, resolved errors, and year-old hourly metrics."""
    now = utc_now()
    cutoff = now - timedelta(days=retention_days)
    old_error_cutoff = now - timedelta(days=retention_days * 2)
    metrics_cutoff = now - timedelta(days=365)

    deleted_activities = db.query(ActivityLog).filter(ActivityLog.createdAt < cutoff).delete(synchronize_session=False)
    deleted_resolved_errors = (
        db.query(ErrorEvent)
        .filter(ErrorEvent.status == "RESOLVED", ErrorEvent.lastSeenAt < cutoff)
        .delete(synchronize_session=False)
    )
    deleted_stale_errors = (
        db.query(ErrorEvent).filter(ErrorEvent.lastSeenAt < old_error_cutoff).delete(synchronize_session=False)
    )
    deleted_metrics = (
        db.query(HttpMetricHourly)
        .filter(HttpMetricHourly.bucketStart < metrics_cutoff)
        .delete(synchronize_session=False)
    )
    db.commit()
    return {
        "activityLogs": int(deleted_activities or 0),
        "errorEvents": int((deleted_resolved_errors or 0) + (deleted_stale_errors or 0)),
        "httpMetricsHourly": int(deleted_metrics or 0),
    }
