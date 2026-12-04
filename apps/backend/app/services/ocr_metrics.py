"""Error measures for OCR output against a human transcript. Pure functions, no OCR is run here."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from typing import Any


def normalize(text: str) -> str:
    """NFKC, lower case, whitespace collapsed. Applied to both sides so layout does not count as an error."""
    return " ".join(unicodedata.normalize("NFKC", text or "").lower().split())


def _edit_distance(a: Sequence[Any], b: Sequence[Any]) -> int:
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def cer(hypothesis: str, reference: str) -> float:
    """Character error rate against the reference (can exceed 1). Reference must not be empty."""
    ref, hyp = normalize(reference), normalize(hypothesis)
    if not ref:
        raise ValueError("Transkrip acuan kosong.")
    return _edit_distance(hyp, ref) / len(ref)


def wer(hypothesis: str, reference: str) -> float:
    ref, hyp = normalize(reference).split(), normalize(hypothesis).split()
    if not ref:
        raise ValueError("Transkrip acuan kosong.")
    return _edit_distance(hyp, ref) / len(ref)


_LABEL = re.compile(r"^\s*(?:soal|no\.?|nomor)?\s*(\d{1,3})\s*[.)]", re.IGNORECASE)


def question_labels(segments: Sequence[dict[str, Any]]) -> list[str]:
    return [s["label"] for s in segments]


def segmentation_accuracy(predicted: Sequence[str], truth: Sequence[str]) -> float:
    """Share (0-1) of question labels found in the right order.

    Longest common subsequence of predicted and true labels, divided by the longer of the two lists, so a
    missed question and an invented one both lower the score.
    """
    if not truth:
        return 1.0 if not predicted else 0.0
    prev = [0] * (len(truth) + 1)
    for p in predicted:
        cur = [0]
        for j, t in enumerate(truth, 1):
            cur.append(prev[j - 1] + 1 if p == t else max(prev[j], cur[j - 1]))
        prev = cur
    return prev[-1] / max(len(truth), len(predicted))


def calibration(rows: Sequence[tuple[float, float]], threshold: float, error_cutoff: float = 0.15) -> dict[str, Any]:
    """Does a low confidence really mean a wrong page?

    ``rows`` are (confidence 0-1, CER). A page is "wrong" when CER >= ``error_cutoff``. Reports, for pages
    below and at/above ``threshold``, how many there are and what share was wrong.
    """
    low = [c for conf, c in rows if conf < threshold]
    high = [c for conf, c in rows if conf >= threshold]

    def share_wrong(values: list[float]) -> float | None:
        return None if not values else round(sum(1 for v in values if v >= error_cutoff) / len(values), 3)

    return {
        "threshold": threshold,
        "errorCutoffCer": error_cutoff,
        "lowConfidencePages": len(low),
        "lowConfidenceWrongShare": share_wrong(low),
        "highConfidencePages": len(high),
        "highConfidenceWrongShare": share_wrong(high),
    }
