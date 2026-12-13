"""Counts of AI calls, for the administrator's usage summary and cost estimate.

Only numbers are stored: use case, provider, model, token counts, outcome, latency. Never a prompt,
an answer or an image. Writing is best effort: a failure here must never fail a grading call.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from starlette.concurrency import run_in_threadpool

from app import database
from app.models.models import AIUsage, utc_now
from app.services.ai.config import UseCase, resolve

logger = logging.getLogger(__name__)


def _insert(use_case: str, provider: str, model: str, prompt: int, completion: int, ok: bool, latency_ms: int) -> None:
    db = database.SessionLocal()
    try:
        db.add(
            AIUsage(
                use_case=use_case,
                provider=provider,
                model=model[:200],
                prompt_tokens=max(0, int(prompt)),
                completion_tokens=max(0, int(completion)),
                success=ok,
                latency_ms=max(0, int(latency_ms)),
            )
        )
        db.commit()
    finally:
        db.close()


async def record(
    use_case: UseCase,
    provider: str,
    model: str,
    *,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    success: bool = True,
    latency_ms: int = 0,
) -> None:
    try:
        await run_in_threadpool(
            _insert, use_case.value, provider, model, prompt_tokens, completion_tokens, success, latency_ms
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("AI usage not recorded: %s", exc)


def summarize(db: Any, days: int = 30) -> list[dict[str, Any]]:
    """Per use case + provider + model over the last ``days`` days, with a cost estimate when a tariff is set."""
    from sqlalchemy import case, func

    since = utc_now() - timedelta(days=days)
    rows = (
        db.query(
            AIUsage.use_case,
            AIUsage.provider,
            AIUsage.model,
            func.count(AIUsage.id),
            func.coalesce(func.sum(AIUsage.prompt_tokens), 0),
            func.coalesce(func.sum(AIUsage.completion_tokens), 0),
            func.coalesce(func.sum(case((AIUsage.success.is_(True), 1), else_=0)), 0),
        )
        .filter(AIUsage.created_at >= since)
        .group_by(AIUsage.use_case, AIUsage.provider, AIUsage.model)
        .order_by(AIUsage.use_case, AIUsage.provider, AIUsage.model)
        .all()
    )
    out: list[dict[str, Any]] = []
    for use_case, provider, model, calls, prompt, completion, ok in rows:
        entry: dict[str, Any] = {
            "useCase": use_case,
            "provider": provider,
            "model": model,
            "calls": int(calls),
            "failedCalls": int(calls) - int(ok),
            "promptTokens": int(prompt),
            "completionTokens": int(completion),
            "estimatedCost": None,
        }
        try:
            cfg = resolve(UseCase(use_case))
        except ValueError:
            cfg = None
        if cfg and (cfg.input_cost_per_mtok is not None or cfg.output_cost_per_mtok is not None):
            entry["estimatedCost"] = round(
                int(prompt) / 1_000_000 * (cfg.input_cost_per_mtok or 0.0)
                + int(completion) / 1_000_000 * (cfg.output_cost_per_mtok or 0.0),
                4,
            )
        out.append(entry)
    return out
