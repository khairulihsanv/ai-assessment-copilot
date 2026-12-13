"""Google Gemini (hosted): JSON chat."""

from __future__ import annotations

import httpx

from app.config import settings
from app.services.ai.common import LLMResult, LLMUnavailableError, parse_json_object, status_error
from app.services.ai.config import AIConfig, key_installed


async def chat(client: httpx.AsyncClient, system: str, user: str, cfg: AIConfig) -> LLMResult:
    if not key_installed("gemini"):
        raise LLMUnavailableError("GEMINI_API_KEY belum dikonfigurasi.")
    model = cfg.model
    try:
        res = await client.post(
            f"{settings.GEMINI_BASE_URL.rstrip('/')}/models/{model}:generateContent",
            headers={"x-goog-api-key": settings.GEMINI_API_KEY},
            json={
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": user}]}],
                "generationConfig": {
                    "temperature": settings.LLM_TEMPERATURE,
                    "responseMimeType": "application/json",
                },
            },
        )
    except httpx.TimeoutException as exc:
        raise LLMUnavailableError("Gemini tidak merespons tepat waktu.", retriable=True) from exc
    except httpx.HTTPError as exc:
        raise LLMUnavailableError(f"Tidak dapat terhubung ke Gemini: {exc}", retriable=True) from exc

    if res.status_code != 200:
        raise status_error("Gemini", res)
    data = res.json()
    try:
        parts = data["candidates"][0]["content"]["parts"]
        content = parse_json_object("".join(p.get("text", "") for p in parts))
    except (KeyError, IndexError, ValueError) as exc:
        raise LLMUnavailableError(f"Gemini: respons tidak valid ({exc})", retriable=True) from exc
    usage = data.get("usageMetadata") or {}
    return LLMResult(
        content=content,
        provider="gemini",
        model=model,
        usage={
            "promptTokens": int(usage.get("promptTokenCount") or 0),
            "completionTokens": int(usage.get("candidatesTokenCount") or 0),
            "totalTokens": int(usage.get("totalTokenCount") or 0),
        },
        raw={"modelVersion": data.get("modelVersion")},
    )
