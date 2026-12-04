"""Which provider and model serve each AI use case, and how that can be changed at run time.

Defaults come from environment variables (``app.config.settings``). An administrator can
override them from the website; an override is a row in ``ai_settings`` and wins over the
environment for the fields it fills. API keys are never stored here: they stay in the
environment, and this module only reports whether one is installed.

Overrides are cached for a short time and the cache is dropped when an administrator saves,
so a change applies without a restart.
"""

from __future__ import annotations

import enum
import logging
import threading
import time
from dataclasses import dataclass, fields, replace
from typing import Any

from app.config import settings

logger = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 15.0


class UseCase(str, enum.Enum):
    GRADING = "GRADING"  # structured JSON draft per rubric criterion
    OCR_VISION = "OCR_VISION"  # page photo -> text
    EMBEDDING = "EMBEDDING"  # text -> vector for evidence retrieval


ALLOWED_PROVIDERS: dict[UseCase, tuple[str, ...]] = {
    UseCase.GRADING: ("ollama", "groq", "gemini"),
    UseCase.OCR_VISION: ("ollama", "groq"),
    UseCase.EMBEDDING: ("ollama",),
}
# Providers that run outside the institution's server.
EXTERNAL_PROVIDERS = ("groq", "gemini")

USE_CASE_LABELS = {
    UseCase.GRADING: "Draf penilaian",
    UseCase.OCR_VISION: "OCR model vision (foto halaman)",
    UseCase.EMBEDDING: "Embedding (pencarian bukti)",
}

EXTERNAL_WARNINGS = {
    UseCase.GRADING: (
        "Provider ini berjalan di luar server Anda. Jawaban mahasiswa dikirim ke layanan tersebut "
        "setelah identitas (nama, NIM, e-mail, telepon) disamarkan."
    ),
    UseCase.OCR_VISION: (
        "Provider ini berjalan di luar server Anda. FOTO halaman jawaban mahasiswa dikirim apa adanya "
        "ke layanan tersebut: identitas yang tertulis di kertas TIDAK dapat disamarkan."
    ),
    UseCase.EMBEDDING: "Provider ini berjalan di luar server Anda.",
}

REASONING_EFFORTS = ("", "low", "medium", "high")

# Fields an administrator may override. Each is None in the database when not overridden.
OVERRIDABLE = (
    "provider",
    "model",
    "timeout_seconds",
    "max_prompt_tokens",
    "max_retries",
    "reasoning_effort",
    "enabled",
    "fallback_enabled",
    "fallback_model",
    "input_cost_per_mtok",
    "output_cost_per_mtok",
)


@dataclass(frozen=True)
class AIConfig:
    use_case: UseCase
    provider: str
    model: str
    timeout_seconds: float
    # None = let the grader pick a budget from the provider; 0 = no limit.
    max_prompt_tokens: int | None
    max_retries: int
    reasoning_effort: str
    enabled: bool
    # Another model of the SAME provider, tried once when the main one fails. Off unless an admin turns it on.
    fallback_enabled: bool
    fallback_model: str
    # Price per one million tokens, filled by the admin, only to estimate cost.
    input_cost_per_mtok: float | None
    output_cost_per_mtok: float | None

    @property
    def external(self) -> bool:
        return self.provider in EXTERNAL_PROVIDERS


def _key_ok(value: str) -> bool:
    return bool(value) and not value.startswith(("your-", "gsk_your"))


def key_installed(provider: str) -> bool:
    """Whether the environment holds an API key for the provider (Ollama needs none)."""
    if provider == "groq":
        return _key_ok(settings.GROQ_API_KEY)
    if provider == "gemini":
        return _key_ok(settings.GEMINI_API_KEY)
    return True


def default_model(use_case: UseCase, provider: str) -> str:
    if use_case == UseCase.GRADING:
        return {"groq": settings.GROQ_MODEL, "gemini": settings.GEMINI_MODEL}.get(provider, settings.OLLAMA_MODEL)
    if use_case == UseCase.OCR_VISION:
        return settings.GROQ_VISION_MODEL if provider == "groq" else settings.OLLAMA_VISION_MODEL
    return settings.OLLAMA_EMBED_MODEL


def env_config(use_case: UseCase) -> AIConfig:
    """The configuration the environment alone describes, read at call time."""
    if use_case == UseCase.GRADING:
        provider = settings.LLM_PROVIDER
        return AIConfig(
            use_case=use_case,
            provider=provider,
            model=default_model(use_case, provider),
            timeout_seconds=settings.LLM_TIMEOUT_SECONDS,
            max_prompt_tokens=settings.LLM_MAX_PROMPT_TOKENS,
            max_retries=max(0, settings.LLM_MAX_RETRIES),
            reasoning_effort=(settings.GROQ_REASONING_EFFORT or "").strip().lower(),
            enabled=True,
            fallback_enabled=False,
            fallback_model="",
            input_cost_per_mtok=None,
            output_cost_per_mtok=None,
        )
    if use_case == UseCase.OCR_VISION:
        configured = settings.OCR_VISION_PROVIDER
        provider = configured if configured != "none" else "ollama"
        return AIConfig(
            use_case=use_case,
            provider=provider,
            model=default_model(use_case, provider),
            timeout_seconds=120.0,
            max_prompt_tokens=None,
            max_retries=0,
            reasoning_effort="",
            enabled=configured != "none",
            fallback_enabled=False,
            fallback_model="",
            input_cost_per_mtok=None,
            output_cost_per_mtok=None,
        )
    return AIConfig(
        use_case=use_case,
        provider="ollama",
        model=settings.OLLAMA_EMBED_MODEL,
        timeout_seconds=60.0,
        max_prompt_tokens=None,
        max_retries=0,
        reasoning_effort="",
        enabled=True,
        fallback_enabled=False,
        fallback_model="",
        input_cost_per_mtok=None,
        output_cost_per_mtok=None,
    )


# ---------------------------------------------------------------------------
# Overrides stored in the database, cached
# ---------------------------------------------------------------------------

_lock = threading.Lock()
_cache: dict[UseCase, dict[str, Any]] = {}
_loaded_at: float | None = None


def invalidate() -> None:
    """Drop the cache so the next call reads the database again (called after an admin saves)."""
    global _loaded_at
    with _lock:
        _cache.clear()
        _loaded_at = None


def _load_overrides() -> dict[UseCase, dict[str, Any]]:
    from app import database
    from app.models.models import AISetting

    loaded: dict[UseCase, dict[str, Any]] = {}
    db = database.SessionLocal()
    try:
        for row in db.query(AISetting).all():
            try:
                uc = UseCase(row.use_case)
            except ValueError:
                continue
            loaded[uc] = {name: getattr(row, name) for name in OVERRIDABLE if getattr(row, name) is not None}
    finally:
        db.close()
    return loaded


def overrides(use_case: UseCase) -> dict[str, Any]:
    global _loaded_at
    now = time.monotonic()
    with _lock:
        fresh = _loaded_at is not None and now - _loaded_at < CACHE_TTL_SECONDS
        if fresh:
            return dict(_cache.get(use_case, {}))
    try:
        loaded = _load_overrides()
    except Exception as exc:  # noqa: BLE001 - table missing or database down: environment defaults apply
        logger.warning("AI settings could not be read, using environment defaults: %s", exc)
        loaded = {}
    with _lock:
        _cache.clear()
        _cache.update(loaded)
        _loaded_at = now
        return dict(_cache.get(use_case, {}))


def apply_overrides(base: AIConfig, over: dict[str, Any]) -> AIConfig:
    values = {k: v for k, v in over.items() if k in {f.name for f in fields(AIConfig)}}
    cfg = replace(base, **values)
    if "provider" in values and "model" not in values:
        # A provider chosen without a model: use that provider's default model, not the old one's.
        cfg = replace(cfg, model=default_model(base.use_case, cfg.provider))
    if cfg.provider not in ALLOWED_PROVIDERS.get(cfg.use_case, ()) and cfg.provider != "mock":
        logger.warning("Provider %s is not allowed for %s, using environment default", cfg.provider, cfg.use_case)
        return base
    return cfg


def resolve(use_case: UseCase) -> AIConfig:
    """Effective configuration: environment defaults, then administrator overrides."""
    return apply_overrides(env_config(use_case), overrides(use_case))
