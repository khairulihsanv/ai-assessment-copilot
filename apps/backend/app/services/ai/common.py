"""Shared types and helpers for every AI provider adapter."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

import httpx


class LLMUnavailableError(Exception):
    """The language model could not produce a usable JSON answer."""

    def __init__(
        self,
        message: str,
        *,
        retriable: bool = False,
        retry_after: float | None = None,
        too_large: bool = False,
    ):
        super().__init__(message)
        self.retriable = retriable
        # The prompt did not fit the model or its per-minute quota: a shorter prompt may succeed.
        self.too_large = too_large
        # Seconds the provider asked us to wait (HTTP 429 Retry-After), if any.
        self.retry_after = retry_after


@dataclass
class LLMResult:
    content: dict[str, Any]
    provider: str
    model: str
    usage: dict[str, int] = field(default_factory=lambda: {"promptTokens": 0, "completionTokens": 0, "totalTokens": 0})
    raw: Any = None


_FENCE_RE = re.compile(r"```(?:json|JSON)?\s*(.*?)\s*```", re.DOTALL)


def parse_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object from model output, tolerating ```json fences and chatter."""
    if text is None:
        raise ValueError("Respons model kosong")
    candidate = text.strip()
    if not candidate:
        raise ValueError("Respons model kosong")

    fence = _FENCE_RE.search(candidate)
    if fence:
        candidate = fence.group(1).strip()

    try:
        parsed = json.loads(candidate)
    except json.JSONDecodeError:
        start = candidate.find("{")
        end = candidate.rfind("}")
        if start == -1 or end <= start:
            raise ValueError("Respons model bukan JSON yang valid") from None
        try:
            parsed = json.loads(candidate[start : end + 1])
        except json.JSONDecodeError as exc:
            raise ValueError(f"Respons model bukan JSON yang valid: {exc.msg}") from exc

    if not isinstance(parsed, dict):
        raise ValueError("Respons model harus berupa objek JSON")  # noqa: TRY004 - callers catch ValueError
    return parsed


def status_error(provider: str, res: httpx.Response) -> LLMUnavailableError:
    code = res.status_code
    body = (res.text or "")[:300]
    retriable = code == 429 or code >= 500
    retry_after = retry_after_seconds(res) if code == 429 else None
    lowered = body.lower()
    too_large = code == 413 or (
        code == 400
        and any(
            s in lowered
            for s in ("context_length", "context length", "too large", "reduce the length", "maximum context")
        )
    )
    if code == 429:
        if retry_after is not None and retry_after > RATE_LIMIT_MAX_WAIT_SECONDS:
            retriable = False
            msg = f"{provider}: kuota model untuk hari ini habis (HTTP 429). Coba lagi nanti atau nilai secara manual."
        else:
            msg = f"{provider}: batas permintaan per menit tercapai (HTTP 429). Coba lagi sebentar lagi."
    elif too_large:
        msg = (
            f"{provider}: jawaban dan rubrik terlalu panjang untuk kuota model (HTTP {code}), "
            "bahkan setelah dipersingkat. Kecilkan LLM_MAX_PROMPT_TOKENS atau pakai model dengan kuota lebih besar."
        )
    elif code in (401, 403):
        msg = f"{provider}: API key ditolak (HTTP {code}). Periksa konfigurasi."
    else:
        msg = f"{provider}: HTTP {code} — {body}"
    return LLMUnavailableError(msg, retriable=retriable, retry_after=retry_after, too_large=too_large)


RATE_LIMIT_MAX_WAIT_SECONDS = 60.0


def retry_after_seconds(res: httpx.Response) -> float | None:
    value = res.headers.get("retry-after")
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        return None


class VisionOCRError(Exception):
    """The vision model could not transcribe the page."""


@dataclass
class VisionTranscript:
    text: str
    provider: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
