"""Provider-agnostic JSON chat client for the grading use case.

Which provider and model answer is decided by ``app.services.ai.config`` (environment defaults,
overridden by an administrator without a restart); the HTTP details live in
``app.services.ai.providers``. Every failure mode is surfaced as ``LLMUnavailableError`` with a
human-readable Indonesian message so the caller can fail cleanly (no silent fallback scores, NFR-04).

There is no automatic fallback to another provider. A second MODEL of the same provider is tried
only when an administrator turned that on explicitly.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from contextvars import ContextVar
from dataclasses import replace
from typing import Any

import httpx

from app.config import settings
from app.services.ai import usage
from app.services.ai.common import (  # noqa: F401 - re-exported: callers and tests import them from here
    RATE_LIMIT_MAX_WAIT_SECONDS,
    LLMResult,
    LLMUnavailableError,
    parse_json_object,
    retry_after_seconds as _retry_after_seconds,
    status_error as _status_error,
)
from app.services.ai.config import AIConfig, UseCase, key_installed, resolve
from app.services.ai.providers import gemini as gemini_provider
from app.services.ai.providers import groq as groq_provider
from app.services.ai.providers import ollama as ollama_provider

logger = logging.getLogger(__name__)

# Set by a caller that wants to follow a long generation; receives the tokens written so far.
llm_progress: ContextVar[Callable[[int], None] | None] = ContextVar("llm_progress", default=None)

# The configuration pinned for the call in progress, so every attempt of one call uses the same model.
_call_config: ContextVar[AIConfig | None] = ContextVar("llm_call_config", default=None)


def _cfg() -> AIConfig:
    return _call_config.get() or resolve(UseCase.GRADING)


async def _chat_ollama(
    client: httpx.AsyncClient, system: str, user: str, schema: dict[str, Any] | None
) -> LLMResult:
    return await ollama_provider.chat(client, system, user, schema, _cfg(), llm_progress.get())


async def _chat_groq(client: httpx.AsyncClient, system: str, user: str) -> LLMResult:
    return await groq_provider.chat(client, system, user, _cfg())


async def _chat_gemini(client: httpx.AsyncClient, system: str, user: str) -> LLMResult:
    return await gemini_provider.chat(client, system, user, _cfg())


def groq_reasoning_effort(model: str) -> str | None:
    return groq_provider.reasoning_effort(model, resolve(UseCase.GRADING).reasoning_effort)


def active_model_name() -> str:
    return resolve(UseCase.GRADING).model


class AIDisabledError(LLMUnavailableError):
    """An administrator switched this use case off."""


async def _attempt(
    cfg: AIConfig, client: httpx.AsyncClient, system: str, user: str, schema: dict[str, Any] | None
) -> LLMResult:
    if cfg.provider == "groq":
        return await _chat_groq(client, system, user)
    if cfg.provider == "gemini":
        return await _chat_gemini(client, system, user)
    return await _chat_ollama(client, system, user, schema)


async def _run_with_retries(
    cfg: AIConfig, system: str, user: str, schema: dict[str, Any] | None
) -> LLMResult:
    """Retries retriable failures up to ``cfg.max_retries`` extra times with a growing, capped pause.

    A per-minute rate limit (429 with Retry-After) is waited out separately, up to
    ``RATE_LIMIT_MAX_WAIT_SECONDS`` in total, because on a free tier the next draft often only
    needs a few seconds for the token window to refill.
    """
    attempts = max(0, cfg.max_retries) + 1
    timeout = httpx.Timeout(cfg.timeout_seconds, connect=10.0)
    last_error: LLMUnavailableError | None = None
    failures = 0
    waited = 0.0
    token = _call_config.set(cfg)
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            while True:
                try:
                    return await _attempt(cfg, client, system, user, schema)
                except LLMUnavailableError as exc:
                    last_error = exc
                    if exc.retriable and exc.retry_after is not None:
                        delay = max(exc.retry_after, 1.0) + 0.5
                        if waited + delay <= RATE_LIMIT_MAX_WAIT_SECONDS:
                            logger.warning("LLM rate limited (%s), waiting %.1fs: %s", cfg.provider, delay, exc)
                            waited += delay
                            await asyncio.sleep(delay)
                            continue
                    failures += 1
                    logger.warning("LLM attempt %s/%s failed (%s): %s", failures, attempts, cfg.provider, exc)
                    if not exc.retriable or failures >= attempts:
                        break
                    await asyncio.sleep(min(2.0 * failures, 5.0))
    finally:
        _call_config.reset(token)

    assert last_error is not None
    raise last_error


async def chat_json(system: str, user: str, schema: dict[str, Any] | None = None) -> LLMResult:
    """Send one system+user exchange to the grading model and return the parsed JSON object."""
    cfg = resolve(UseCase.GRADING)
    if not cfg.enabled:
        raise AIDisabledError("Draf AI dinonaktifkan oleh admin. Nilai secara manual.")

    started = time.monotonic()
    try:
        try:
            result = await _run_with_retries(cfg, system, user, schema)
        except LLMUnavailableError as exc:
            # Only a different model of the SAME provider, and only when an admin enabled it.
            if not (cfg.fallback_enabled and cfg.fallback_model and cfg.fallback_model != cfg.model):
                raise
            logger.warning("Model %s failed (%s), trying fallback model %s", cfg.model, exc, cfg.fallback_model)
            await usage.record(
                UseCase.GRADING, cfg.provider, cfg.model, success=False,
                latency_ms=int((time.monotonic() - started) * 1000),
            )
            started = time.monotonic()
            cfg = replace(cfg, model=cfg.fallback_model, fallback_enabled=False, max_retries=0)
            result = await _run_with_retries(cfg, system, user, schema)
    except LLMUnavailableError:
        await usage.record(
            UseCase.GRADING, cfg.provider, cfg.model, success=False,
            latency_ms=int((time.monotonic() - started) * 1000),
        )
        raise

    await usage.record(
        UseCase.GRADING,
        result.provider,
        result.model,
        prompt_tokens=result.usage.get("promptTokens", 0),
        completion_tokens=result.usage.get("completionTokens", 0),
        latency_ms=int((time.monotonic() - started) * 1000),
    )
    return result


async def check_health() -> dict[str, Any]:
    """Report whether the configured provider can serve chat + embeddings."""
    cfg = resolve(UseCase.GRADING)
    embed = resolve(UseCase.EMBEDDING)
    status: dict[str, Any] = {
        "provider": cfg.provider,
        "model": cfg.model,
        "embedModel": embed.model,
        "local": cfg.provider == "ollama",
        "anonymized": settings.ANONYMIZE_STUDENT_DATA,
        "enabled": cfg.enabled,
        "reachable": False,
        "chatModelReady": False,
        "embedModelReady": False,
        "ready": False,
        "message": "",
    }

    base = ollama_provider.base_url()
    models: list[str] = []
    ollama_error: str | None = None
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get(f"{base}/api/tags")
        if res.status_code == 200:
            models = [m.get("name", "") for m in (res.json().get("models") or [])]
        else:
            ollama_error = f"Ollama HTTP {res.status_code}"
    except httpx.HTTPError:
        ollama_error = "Server model lokal (Ollama) tidak dapat dihubungi"  # no internal URL in replies (SEC-08)

    def has_model(name: str) -> bool:
        wanted = name if ":" in name else f"{name}:latest"
        return any(m == name or m == wanted for m in models)

    status["embedModelReady"] = ollama_error is None and has_model(embed.model)

    if not cfg.enabled:
        status["message"] = "Draf AI dinonaktifkan oleh admin. Dosen menilai secara manual."
        return status

    if cfg.provider == "ollama":
        status["reachable"] = ollama_error is None
        status["chatModelReady"] = status["reachable"] and has_model(cfg.model)
        if ollama_error:
            status["message"] = f"{ollama_error}. Dosen tetap dapat menilai secara manual."
        elif not status["chatModelReady"]:
            status["message"] = f"Model belum tersedia. Jalankan: ollama pull {cfg.model}"
        elif not status["embedModelReady"]:
            status["message"] = (
                f"Model embedding belum tersedia (ollama pull {embed.model}); "
                "pencarian bukti memakai mode leksikal."
            )
        else:
            status["message"] = "Siap"
    else:
        has_key = key_installed(cfg.provider)
        status["reachable"] = has_key
        status["chatModelReady"] = has_key
        status["message"] = "Siap" if has_key else f"API key {cfg.provider} belum dikonfigurasi."

    status["ready"] = bool(status["chatModelReady"])
    return status
