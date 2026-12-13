"""Groq (hosted, OpenAI-compatible): JSON chat, vision transcription."""

from __future__ import annotations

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
from app.services.ai.config import AIConfig, key_installed

MAX_TRANSCRIPT_TOKENS = 2048

# Groq accepts reasoning_effort only on its reasoning models; other models reject the field.
REASONING_MODELS = ("openai/gpt-oss", "qwen/qwen3")


def reasoning_effort(model: str, configured: str | None = None) -> str | None:
    effort = (settings.GROQ_REASONING_EFFORT if configured is None else configured or "").strip().lower()
    if not effort or not model.lower().startswith(REASONING_MODELS):
        return None
    return effort


async def chat(client: httpx.AsyncClient, system: str, user: str, cfg: AIConfig) -> LLMResult:
    if not key_installed("groq"):
        raise LLMUnavailableError("GROQ_API_KEY belum dikonfigurasi.")
    model = cfg.model
    payload: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": settings.LLM_TEMPERATURE,
        "seed": settings.LLM_SEED,
        "response_format": {"type": "json_object"},
    }
    effort = reasoning_effort(model, cfg.reasoning_effort)
    if effort:
        payload["reasoning_effort"] = effort
    url = f"{settings.GROQ_BASE_URL.rstrip('/')}/chat/completions"
    headers = {"Authorization": f"Bearer {settings.GROQ_API_KEY}"}
    try:
        res = await client.post(url, headers=headers, json=payload)
        if res.status_code == 400 and effort and "reasoning" in (res.text or "").lower():
            # This model does not take reasoning_effort after all: ask again without it.
            payload.pop("reasoning_effort", None)
            res = await client.post(url, headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise LLMUnavailableError("Groq tidak merespons tepat waktu.", retriable=True) from exc
    except httpx.HTTPError as exc:
        raise LLMUnavailableError(f"Tidak dapat terhubung ke Groq: {exc}", retriable=True) from exc

    if res.status_code != 200:
        raise status_error("Groq", res)
    data = res.json()
    try:
        content = parse_json_object(data["choices"][0]["message"]["content"])
    except (KeyError, IndexError, ValueError) as exc:
        raise LLMUnavailableError(f"Groq: respons tidak valid ({exc})", retriable=True) from exc
    usage = data.get("usage") or {}
    return LLMResult(
        content=content,
        provider="groq",
        model=model,
        usage={
            "promptTokens": int(usage.get("prompt_tokens") or 0),
            "completionTokens": int(usage.get("completion_tokens") or 0),
            "totalTokens": int(usage.get("total_tokens") or 0),
        },
        raw={"id": data.get("id"), "model": data.get("model")},
    )


async def vision(client: httpx.AsyncClient, b64: str, prompt: str, cfg: AIConfig, clean: Any) -> VisionTranscript:
    model = cfg.model
    res = await client.post(
        f"{settings.GROQ_BASE_URL.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {settings.GROQ_API_KEY}"},
        json={
            "model": model,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                    ],
                }
            ],
            "temperature": 0,
            "max_completion_tokens": MAX_TRANSCRIPT_TOKENS,
        },
    )
    if res.status_code != 200:
        raise VisionOCRError(f"Groq vision HTTP {res.status_code}: {(res.text or '')[:200]}")
    data = res.json()
    try:
        text = data["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError) as exc:
        raise VisionOCRError(f"Groq vision: respons tidak valid ({exc})") from exc
    usage = data.get("usage") or {}
    return VisionTranscript(
        clean(text), "groq", model, int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0)
    )
