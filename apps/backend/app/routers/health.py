"""Liveness and readiness probes.

``/health``  the process answers (Docker HEALTHCHECK, Render, uptime monitors).
``/ready``   it can serve traffic: database reachable and on the latest Alembic migration.
             The AI model is reported too, but an unavailable model does not make the
             backend unready: lecturers can still grade manually (NFR-04).

Responses carry only coarse states (ok / unavailable / outdated), never versions, hosts,
error text or configuration, because the backend is reachable from the internet.
"""

import logging
import time
from functools import lru_cache
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.llm_client import check_health

logger = logging.getLogger(__name__)

health_router = APIRouter(tags=["health"])

_BACKEND_DIR = Path(__file__).resolve().parents[2]
AI_STATUS_TTL_SECONDS = 30.0
_ai_cache: dict[str, float | bool] = {}


@lru_cache(maxsize=1)
def _migration_heads() -> frozenset[str]:
    config = Config(str(_BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(_BACKEND_DIR / "alembic"))
    return frozenset(ScriptDirectory.from_config(config).get_heads())


async def _ai_ready() -> bool:
    """Whether the configured model can serve drafts, cached briefly (probes are frequent)."""
    now = time.monotonic()
    if now - float(_ai_cache.get("at", 0.0)) < AI_STATUS_TTL_SECONDS:
        return bool(_ai_cache.get("ready", False))
    try:
        ready = bool((await check_health()).get("ready"))
    except Exception:
        ready = False
    _ai_cache.update(at=now, ready=ready)
    return ready


@health_router.get("/health")
def health_check():
    """Liveness probe: verifies the HTTP API is accepting requests."""
    return {"status": "ok", "service": "dexa-assessment-fastapi"}


@health_router.get("/ready")
@health_router.get("/health/ready")
async def readiness_check(db: Session = Depends(get_db)):
    checks = {"database": "ok", "migrations": "ok", "ai": "ok"}

    try:
        versions = {row[0] for row in db.execute(text("SELECT version_num FROM alembic_version")).fetchall()}
    except Exception:
        logger.warning("Readiness: database check failed", exc_info=True)
        checks["database"] = "unavailable"
        checks["migrations"] = "unknown"
        versions = None
    if versions is not None:
        try:
            if versions != set(_migration_heads()):
                checks["migrations"] = "outdated"
        except Exception:
            logger.warning("Readiness: migration check failed", exc_info=True)
            checks["migrations"] = "unknown"

    if not await _ai_ready():
        checks["ai"] = "unavailable"

    if checks["database"] != "ok" or checks["migrations"] != "ok":
        return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content={"status": "unavailable", "checks": checks})
    return {"status": "ready" if checks["ai"] == "ok" else "degraded", "checks": checks}
