"""Agreement between AI drafts and human grades: pure functions, no model call."""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any


def mae(ai: Sequence[float], human: Sequence[float]) -> float:
    if not ai or len(ai) != len(human):
        raise ValueError("Daftar nilai harus sama panjang dan tidak kosong.")
    return sum(abs(a - h) for a, h in zip(ai, human, strict=True)) / len(ai)


def pearson(ai: Sequence[float], human: Sequence[float]) -> float | None:
    """Correlation, or None when it is undefined (fewer than two pairs or no spread)."""
    if len(ai) != len(human) or len(ai) < 2:
        return None
    ma, mh = sum(ai) / len(ai), sum(human) / len(human)
    va = sum((a - ma) ** 2 for a in ai)
    vh = sum((h - mh) ** 2 for h in human)
    if va == 0 or vh == 0:
        return None
    cov = sum((a - ma) * (h - mh) for a, h in zip(ai, human, strict=True))
    return cov / math.sqrt(va * vh)


def within(ai: Sequence[float], human: Sequence[float], points: float = 10.0) -> float:
    """Share (0-100) of cases where the AI total differs from the human total by at most ``points``."""
    if not ai or len(ai) != len(human):
        raise ValueError("Daftar nilai harus sama panjang dan tidak kosong.")
    return 100.0 * sum(1 for a, h in zip(ai, human, strict=True) if abs(a - h) <= points) / len(ai)


def summarize(pairs: Sequence[tuple[float, float]]) -> dict[str, Any]:
    """``pairs`` are (AI total, human total) on a 0-100 scale."""
    ai = [p[0] for p in pairs]
    human = [p[1] for p in pairs]
    corr = pearson(ai, human)
    return {
        "cases": len(pairs),
        "mae": round(mae(ai, human), 2),
        "correlation": None if corr is None else round(corr, 3),
        "within10Percent": round(within(ai, human, 10.0), 1),
    }
