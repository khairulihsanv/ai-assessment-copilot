"""Readiness checks for ``GET /ready``: database, migrations and the AI model.

The answer is for a platform health probe, so it only says ok / not ok per part. It never
returns revisions, hosts, URLs, versions or error text.
"""

from __future__ import annotations

import asyncio
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.services.ai.config import UseCase, key_installed, resolve
from app.services.llm_client import check_health

logger = logging.getLogger(__name__)

AI_CHECK_TIMEOUT_SECONDS = 3.0
_BACKEND_DIR = Path(__file__).resolve().parents[2]


@lru_cache(maxsize=1)
def migration_head() -> str | None:
    """The newest Alembic revision in the code (the one this build expects)."""
    try:
        config = Config(str(_BACKEND_DIR / "alembic.ini"))
        config.set_main_option("script_location", str(_BACKEND_DIR / "alembic"))
        return ScriptDirectory.from_config(config).get_current_head()
    except Exception:  # noqa: BLE001
        logger.exception("Could not read the Alembic head")
        return None


def database_revision(db: Session) -> str | None:
    row = db.execute(text("SELECT version_num FROM alembic_version")).first()
    return str(row[0]) if row else None


def check_database_and_migrations(db: Session) -> dict[str, str]:
    """``database``: connected | disconnected. ``migrations``: current | outdated | unknown."""
    try:
        db.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001
        return {"database": "disconnected", "migrations": "unknown"}
    try:
        head = migration_head()
        current = database_revision(db)
    except Exception:  # noqa: BLE001 - e.g. alembic_version missing: migrations never ran
        db.rollback()
        return {"database": "connected", "migrations": "outdated"}
    if head is None:
        return {"database": "connected", "migrations": "unknown"}
    return {"database": "connected", "migrations": "current" if current == head else "outdated"}


async def check_ai() -> str:
    """ready | unavailable. Informational: a model that is down must not take the API out of service,
    because lecturers can still grade by hand (NFR-04)."""
    cfg = resolve(UseCase.GRADING)
    if cfg.provider == "mock":
        return "ready"
    if not cfg.enabled:
        return "unavailable"
    if cfg.provider != "ollama":
        return "ready" if key_installed(cfg.provider) else "unavailable"
    try:
        status: dict[str, Any] = await asyncio.wait_for(check_health(), timeout=AI_CHECK_TIMEOUT_SECONDS)
    except Exception:  # noqa: BLE001
        return "unavailable"
    return "ready" if status.get("ready") else "unavailable"
