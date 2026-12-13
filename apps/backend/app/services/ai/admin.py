"""What the administrator page needs: validate and save overrides, audit them, test a connection."""

from __future__ import annotations

import io
import logging
import time
from typing import Any

from sqlalchemy.orm import Session

from app.config import settings
from app.models.models import AISetting, AISettingAudit, User
from app.services.ai import config as ai_config
from app.services.ai.config import (
    ALLOWED_PROVIDERS,
    EXTERNAL_PROVIDERS,
    EXTERNAL_WARNINGS,
    OVERRIDABLE,
    REASONING_EFFORTS,
    USE_CASE_LABELS,
    UseCase,
    env_config,
    key_installed,
)

logger = logging.getLogger(__name__)

TIMEOUT_RANGE = (5.0, 3600.0)
MAX_PROMPT_TOKENS_LIMIT = 1_000_000
MAX_RETRIES_LIMIT = 5
MAX_COST_PER_MTOK = 100_000.0


class SettingsError(ValueError):
    """The submitted settings are not acceptable. The message is shown to the administrator."""


def _clean_model(value: Any, label: str) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if len(text) > 200 or any(c.isspace() for c in text) or not text.isprintable():
        raise SettingsError(f"{label} tidak valid.")
    return text


def validate(use_case: UseCase, raw: dict[str, Any]) -> dict[str, Any]:
    """Return the cleaned overrides (``None`` = not overridden) or raise ``SettingsError``."""
    out: dict[str, Any] = {name: None for name in OVERRIDABLE}

    provider = raw.get("provider")
    if provider is not None:
        provider = str(provider).strip().lower()
        if provider not in ALLOWED_PROVIDERS[use_case]:
            allowed = ", ".join(ALLOWED_PROVIDERS[use_case])
            raise SettingsError(f"Provider '{provider}' tidak didukung untuk use case ini. Pilihan: {allowed}.")
        out["provider"] = provider
    effective_provider = provider or env_config(use_case).provider
    if provider in EXTERNAL_PROVIDERS and not key_installed(provider):
        raise SettingsError(
            f"API key {provider} belum terpasang di server. Pasang GROQ_API_KEY atau GEMINI_API_KEY "
            "di environment backend lebih dulu (kunci tidak dapat diisi dari halaman ini)."
        )

    out["model"] = _clean_model(raw.get("model"), "Nama model")

    timeout = raw.get("timeout_seconds")
    if timeout is not None:
        timeout = float(timeout)
        if not TIMEOUT_RANGE[0] <= timeout <= TIMEOUT_RANGE[1]:
            raise SettingsError(f"Timeout harus antara {int(TIMEOUT_RANGE[0])} dan {int(TIMEOUT_RANGE[1])} detik.")
        out["timeout_seconds"] = timeout

    max_tokens = raw.get("max_prompt_tokens")
    if max_tokens is not None:
        max_tokens = int(max_tokens)
        if not 0 <= max_tokens <= MAX_PROMPT_TOKENS_LIMIT:
            raise SettingsError(f"Batas token prompt harus 0 (tanpa batas) sampai {MAX_PROMPT_TOKENS_LIMIT}.")
        out["max_prompt_tokens"] = max_tokens

    retries = raw.get("max_retries")
    if retries is not None:
        retries = int(retries)
        if not 0 <= retries <= MAX_RETRIES_LIMIT:
            raise SettingsError(f"Jumlah ulang maksimal harus 0 sampai {MAX_RETRIES_LIMIT}.")
        out["max_retries"] = retries

    effort = raw.get("reasoning_effort")
    if effort is not None:
        effort = str(effort).strip().lower()
        if effort not in REASONING_EFFORTS:
            raise SettingsError("Reasoning effort harus kosong, low, medium, atau high.")
        out["reasoning_effort"] = effort

    for flag in ("enabled", "fallback_enabled"):
        if raw.get(flag) is not None:
            out[flag] = bool(raw[flag])

    out["fallback_model"] = _clean_model(raw.get("fallback_model"), "Model cadangan")
    if out["fallback_enabled"]:
        effective_model = out["model"] or ai_config.default_model(use_case, effective_provider)
        if not out["fallback_model"]:
            raise SettingsError("Isi model cadangan bila cadangan diaktifkan.")
        if out["fallback_model"] == effective_model:
            raise SettingsError("Model cadangan harus berbeda dari model utama.")
        if use_case != UseCase.GRADING:
            raise SettingsError("Model cadangan hanya tersedia untuk draf penilaian.")

    for name in ("input_cost_per_mtok", "output_cost_per_mtok"):
        value = raw.get(name)
        if value is not None:
            value = float(value)
            if not 0 <= value <= MAX_COST_PER_MTOK:
                raise SettingsError("Tarif harus berupa angka tidak negatif.")
            out[name] = value
    return out


def stored_overrides(db: Session, use_case: UseCase) -> dict[str, Any]:
    row = db.get(AISetting, use_case.value)
    if row is None:
        return {name: None for name in OVERRIDABLE}
    return {name: getattr(row, name) for name in OVERRIDABLE}


def save(db: Session, use_case: UseCase, raw: dict[str, Any], admin: User) -> dict[str, dict[str, Any]]:
    """Store the overrides and an audit entry in one transaction. Returns what changed."""
    new = validate(use_case, raw)
    old = stored_overrides(db, use_case)
    changes = {name: {"old": old[name], "new": new[name]} for name in OVERRIDABLE if old[name] != new[name]}
    if not changes:
        return {}

    row = db.get(AISetting, use_case.value)
    if row is None:
        row = AISetting(use_case=use_case.value)
        db.add(row)
    for name in OVERRIDABLE:
        setattr(row, name, new[name])
    row.updated_by = admin.id
    db.add(
        AISettingAudit(
            use_case=use_case.value,
            changed_by=admin.id,
            changed_by_name=admin.name,
            changes=changes,
        )
    )
    db.commit()
    ai_config.invalidate()
    return changes


def describe(db: Session) -> list[dict[str, Any]]:
    """Everything the settings page shows, per use case. Never includes a key value."""
    out: list[dict[str, Any]] = []
    for use_case in UseCase:
        env = env_config(use_case)
        over = stored_overrides(db, use_case)
        effective = ai_config.apply_overrides(env, {k: v for k, v in over.items() if v is not None})
        out.append(
            {
                "useCase": use_case.value,
                "label": USE_CASE_LABELS[use_case],
                "providers": [
                    {"id": p, "external": p in EXTERNAL_PROVIDERS, "keyInstalled": key_installed(p)}
                    for p in ALLOWED_PROVIDERS[use_case]
                ],
                "externalWarning": EXTERNAL_WARNINGS[use_case],
                "effective": _public(effective),
                "environment": _public(env),
                "overrides": over,
                "supportsReasoningEffort": effective.provider == "groq",
                "supportsFallback": use_case == UseCase.GRADING,
                "anonymizesStudentData": settings.ANONYMIZE_STUDENT_DATA,
            }
        )
    return out


def _public(cfg: ai_config.AIConfig) -> dict[str, Any]:
    return {
        "provider": cfg.provider,
        "model": cfg.model,
        "timeoutSeconds": cfg.timeout_seconds,
        "maxPromptTokens": cfg.max_prompt_tokens,
        "maxRetries": cfg.max_retries,
        "reasoningEffort": cfg.reasoning_effort,
        "enabled": cfg.enabled,
        "fallbackEnabled": cfg.fallback_enabled,
        "fallbackModel": cfg.fallback_model,
        "inputCostPerMtok": cfg.input_cost_per_mtok,
        "outputCostPerMtok": cfg.output_cost_per_mtok,
        "external": cfg.external,
    }


def audit_log(db: Session, limit: int = 50) -> list[dict[str, Any]]:
    rows = db.query(AISettingAudit).order_by(AISettingAudit.changed_at.desc()).limit(limit).all()
    return [
        {
            "id": r.id,
            "useCase": r.use_case,
            "changedBy": r.changed_by_name,
            "changedAt": r.changed_at.isoformat(),
            "changes": r.changes,
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# Connection test: a tiny fixed prompt, never student data
# ---------------------------------------------------------------------------


def _redact(message: str) -> str:
    for secret in (settings.GROQ_API_KEY, settings.GEMINI_API_KEY):
        if secret and secret in message:
            message = message.replace(secret, "***")
    return message[:400]


def _test_image() -> bytes:
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (240, 80), "white")
    ImageDraw.Draw(img).text((20, 30), "TES 123", fill="black")
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


async def test_connection(use_case: UseCase) -> dict[str, Any]:
    cfg = ai_config.resolve(use_case)
    result: dict[str, Any] = {
        "useCase": use_case.value,
        "provider": cfg.provider,
        "model": cfg.model,
        "ok": False,
        "latencyMs": None,
        "error": None,
    }
    if not cfg.enabled:
        result["error"] = "Use case ini sedang dinonaktifkan."
        return result
    if cfg.provider in EXTERNAL_PROVIDERS and not key_installed(cfg.provider):
        result["error"] = f"API key {cfg.provider} belum terpasang di server."
        return result

    started = time.monotonic()
    try:
        if use_case == UseCase.GRADING:
            from app.services import llm_client

            res = await llm_client.chat_json(
                'Balas hanya dengan objek JSON {"ok": true}.', "Tes koneksi. Balas sesuai instruksi."
            )
            result["tokens"] = res.usage.get("totalTokens", 0)
        elif use_case == UseCase.OCR_VISION:
            from app.services import vision_ocr

            await vision_ocr.transcribe(_test_image())
        else:
            from app.services.embedding_service import generate_embedding

            await generate_embedding("tes koneksi", allow_mock=False)
        result["ok"] = True
    except Exception as exc:  # noqa: BLE001 - the page shows the reason; nothing here is student data
        result["error"] = _redact(str(exc) or exc.__class__.__name__)
    result["latencyMs"] = int((time.monotonic() - started) * 1000)
    return result
