"""Ollama (local server): JSON chat, vision transcription."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx

from app.config import settings
from app.services.ai.common import (
    LLMResult,
    LLMUnavailableError,
    VisionOCRError,
    VisionTranscript,
    parse_json_object,
    status_error,
)
from app.services.ai.config import AIConfig

MAX_TRANSCRIPT_TOKENS = 2048


def base_url() -> str:
    return settings.OLLAMA_BASE_URL.rstrip("/")


def model_missing(res: httpx.Response, model: str) -> bool:
    if res.status_code != 404:
        return False
    text = (res.text or "").lower()
    return "not found" in text or "pull" in text or model.lower() in text


async def _stream(
    client: httpx.AsyncClient, url: str, payload: dict[str, Any], progress: Any
) -> tuple[httpx.Response, str, dict[str, Any]]:
    """Run one streaming chat. Returns (response, answer text, final stats chunk)."""
    parts: list[str] = []
    tokens = 0
    final: dict[str, Any] = {}
    async with client.stream("POST", url, json=payload) as res:
        if res.status_code != 200:
            await res.aread()
            return res, "", final
        async for line in res.aiter_lines():
            if not line.strip():
                continue
            try:
                chunk = json.loads(line)
            except json.JSONDecodeError as exc:
                raise LLMUnavailableError("Ollama: aliran jawaban rusak.", retriable=True) from exc
            if chunk.get("error"):
                raise LLMUnavailableError(f"Ollama: {chunk['error']}", retriable=True)
            parts.append((chunk.get("message") or {}).get("content") or "")
            tokens += 1  # Ollama sends one token per chunk
            if progress:
                progress(tokens)
            if chunk.get("done"):
                final = chunk
    return res, "".join(parts), final


async def chat(
    client: httpx.AsyncClient,
    system: str,
    user: str,
    schema: dict[str, Any] | None,
    cfg: AIConfig,
    progress: Any = None,
) -> LLMResult:
    model = cfg.model
    base = base_url()
    url = f"{base}/api/chat"
    payload: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "stream": True,
        "format": schema if schema else "json",
        "keep_alive": settings.OLLAMA_KEEP_ALIVE,
        # Reasoning models (qwen3, deepseek-r1, …) otherwise spend minutes "thinking" on CPU.
        "think": settings.OLLAMA_THINK,
        "options": {
            "num_ctx": settings.OLLAMA_NUM_CTX,
            "temperature": settings.LLM_TEMPERATURE,
            "seed": settings.LLM_SEED,
        },
    }

    # Timeouts are not retried: on CPU a retry would only repeat a wait of many minutes.
    try:
        async with asyncio.timeout(settings.LLM_TOTAL_TIMEOUT_SECONDS):
            res, content_text, final = await _stream(client, url, payload, progress)
            if res.status_code == 400 and "think" in (res.text or "").lower():
                payload.pop("think", None)
                res, content_text, final = await _stream(client, url, payload, progress)
            # Older Ollama builds reject JSON-schema formats: retry with plain JSON mode.
            if res.status_code == 400 and schema:
                payload["format"] = "json"
                res, content_text, final = await _stream(client, url, payload, progress)
    except TimeoutError as exc:
        raise LLMUnavailableError(
            f"Ollama belum selesai setelah {int(settings.LLM_TOTAL_TIMEOUT_SECONDS / 60)} menit. "
            "Coba model yang lebih ringan atau nilai secara manual."
        ) from exc
    except httpx.TimeoutException as exc:
        raise LLMUnavailableError(f"Ollama tidak mengirim jawaban selama {int(cfg.timeout_seconds)} detik.") from exc
    except httpx.HTTPError as exc:
        raise LLMUnavailableError(
            f"Tidak dapat terhubung ke Ollama di {base}. Pastikan layanan Ollama berjalan.",
            retriable=True,
        ) from exc

    if model_missing(res, model):
        raise LLMUnavailableError(f"Model '{model}' belum tersedia di Ollama. Jalankan: ollama pull {model}")
    if res.status_code != 200:
        raise status_error("Ollama", res)

    try:
        content = parse_json_object(content_text)
    except ValueError as exc:
        raise LLMUnavailableError(f"Ollama: {exc}", retriable=True) from exc

    prompt_tokens = int(final.get("prompt_eval_count") or 0)
    completion_tokens = int(final.get("eval_count") or 0)
    return LLMResult(
        content=content,
        provider="ollama",
        model=model,
        usage={
            "promptTokens": prompt_tokens,
            "completionTokens": completion_tokens,
            "totalTokens": prompt_tokens + completion_tokens,
        },
        raw={k: final.get(k) for k in ("model", "created_at", "total_duration", "eval_count", "done_reason")},
    )


async def vision(client: httpx.AsyncClient, b64: str, prompt: str, cfg: AIConfig, clean: Any) -> VisionTranscript:
    model = cfg.model
    res = await client.post(
        f"{base_url()}/api/chat",
        json={
            "model": model,
            "messages": [{"role": "user", "content": prompt, "images": [b64]}],
            "stream": False,
            "keep_alive": settings.OLLAMA_KEEP_ALIVE,
            "options": {"temperature": 0, "num_predict": MAX_TRANSCRIPT_TOKENS},
        },
    )
    if res.status_code == 404:
        raise VisionOCRError(f"Model '{model}' belum tersedia di Ollama. Jalankan: ollama pull {model}")
    if res.status_code != 200:
        raise VisionOCRError(f"Ollama vision HTTP {res.status_code}: {(res.text or '')[:200]}")
    data = res.json()
    return VisionTranscript(
        clean((data.get("message") or {}).get("content") or ""),
        "ollama",
        model,
        int(data.get("prompt_eval_count") or 0),
        int(data.get("eval_count") or 0),
    )
