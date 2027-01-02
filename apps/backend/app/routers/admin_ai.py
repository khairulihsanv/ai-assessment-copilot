"""Administrator-only AI settings: provider and model per use case, connection test, usage, audit log."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.enums import Role
from app.models.models import User
from app.security.dependencies import require_roles
from app.security.rate_limit import rate_limit
from app.services.ai import admin as ai_admin
from app.services.ai import usage as ai_usage
from app.services.ai.config import UseCase
from app.services.observability import record_activity

require_admin = require_roles([Role.ADMIN])

admin_ai_router = APIRouter(prefix="/admin/ai", tags=["admin-ai"])


class AISettingsUpdate(BaseModel):
    """Every field is optional: ``null`` (or missing) means "use the environment default"."""

    model_config = ConfigDict(extra="forbid")

    provider: str | None = None
    model: str | None = None
    timeout_seconds: float | None = None
    max_prompt_tokens: int | None = None
    max_retries: int | None = None
    reasoning_effort: str | None = None
    enabled: bool | None = None
    fallback_enabled: bool | None = None
    fallback_model: str | None = None
    input_cost_per_mtok: float | None = None
    output_cost_per_mtok: float | None = None


def _use_case(value: str) -> UseCase:
    try:
        return UseCase(value.upper())
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Use case tidak dikenal.") from None


@admin_ai_router.get("/settings")
def get_settings(db: Session = Depends(get_db), _admin: User = Depends(require_admin)) -> dict[str, Any]:
    return {"useCases": ai_admin.describe(db)}


@admin_ai_router.put("/settings/{use_case}")
def put_settings(
    use_case: str,
    body: AISettingsUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    uc = _use_case(use_case)
    try:
        changes = ai_admin.save(db, uc, body.model_dump(), admin)
    except ai_admin.SettingsError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    if changes:
        record_activity(
            action="ADMIN_AI_SETTINGS_UPDATE",
            actor=admin,
            target_type="AI_USE_CASE",
            target_id=uc.value,
            meta={"changedFields": sorted(changes)},
        )
    return {"changed": sorted(changes), "useCases": ai_admin.describe(db)}


@admin_ai_router.delete("/settings/{use_case}")
def reset_settings(
    use_case: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    """Drop every override of this use case: the environment values apply again."""
    uc = _use_case(use_case)
    changes = ai_admin.save(db, uc, {}, admin)
    if changes:
        record_activity(
            action="ADMIN_AI_SETTINGS_RESET",
            actor=admin,
            target_type="AI_USE_CASE",
            target_id=uc.value,
            meta={"changedFields": sorted(changes)},
        )
    return {"changed": sorted(changes), "useCases": ai_admin.describe(db)}


@admin_ai_router.post(
    "/settings/{use_case}/test",
    dependencies=[Depends(rate_limit("ai-connection-test", max_requests=20, window_seconds=600))],
)
async def test_connection(use_case: str, _admin: User = Depends(require_admin)) -> dict[str, Any]:
    return await ai_admin.test_connection(_use_case(use_case))


@admin_ai_router.get("/usage")
def get_usage(
    days: int = Query(30, ge=1, le=90),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    return {"days": days, "rows": ai_usage.summarize(db, days)}


@admin_ai_router.get("/audit")
def get_audit(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    return {"entries": ai_admin.audit_log(db, limit)}
