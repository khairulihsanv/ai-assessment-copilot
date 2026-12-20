"""Split a transcribed answer by question number, and say what could not be read.

Dexa grades per rubric CRITERION, not per question. This module only reads the structure the
student wrote ("1.", "2)", "a.", "Soal 3"), so the student can check it and the lecturer can map
question numbers to criteria when they choose to. Nothing here guesses a mapping.

The reading is heuristic. A bare numeral ("2.") starts a new question only when it continues the
sequence (the next number, or at most two ahead); numbered items inside an answer ("1. langkah
pertama" under question 3) therefore do not split it. An explicit "Soal 1" / "No. 1" always does.
Gaps and repeats are reported as issues instead of being repaired quietly.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

_EXPLICIT = re.compile(r"^\s*(?:soal|no\.?|nomor)\s*(\d{1,3})\b\s*[.):\-]?\s*(.*)$", re.IGNORECASE)
_NUMBERED = re.compile(r"^\s*(\d{1,3})\s*([a-e])?\s*[.)](?!\d)\s*(.*)$", re.IGNORECASE)
_LETTERED = re.compile(r"^\s*\(?([a-e])\s*[.)]\s+(.*)$", re.IGNORECASE)
MAX_JUMP = 2
BLANK_PAGE_MIN_CHARS = 5


@dataclass
class Segment:
    label: str  # "1", "2a"
    number: int
    sub: str  # "" or "a"
    text: str
    pages: list[int] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {"label": self.label, "number": self.number, "sub": self.sub, "text": self.text, "pages": self.pages}


def segment_pages(pages: list[dict[str, Any]]) -> dict[str, Any]:
    """``pages``: [{"pageNumber": int, "text": str}] in reading order.

    Returns {"segments": [...], "preamble": str, "issues": [...], "blankPages": [...]}.
    """
    issues: list[dict[str, Any]] = []
    blank_pages = [int(p["pageNumber"]) for p in pages if len((p.get("text") or "").strip()) < BLANK_PAGE_MIN_CHARS]
    for n in blank_pages:
        issues.append(
            {"type": "blank_page", "page": n, "detail": f"Halaman {n} tampak kosong (tidak ada teks terbaca)."}
        )

    segments: list[Segment] = []
    preamble: list[str] = []
    current: Segment | None = None
    seen_numbers: list[int] = []
    last_sub = ""

    for page in pages:
        page_no = int(page["pageNumber"])
        for line in (page.get("text") or "").splitlines():
            number: int | None = None
            sub = ""
            rest = line
            explicit = _EXPLICIT.match(line)
            numbered = _NUMBERED.match(line)
            lettered = _LETTERED.match(line)
            expected = (seen_numbers[-1] + 1) if seen_numbers else 1
            if explicit:
                number, rest = int(explicit.group(1)), explicit.group(2)
            elif numbered:
                n = int(numbered.group(1))
                letter = (numbered.group(2) or "").lower()
                # first question, a continuation of the sequence, or a "2a." sub-question of the current number;
                # anything else is a list item inside an answer
                starts_sequence = (not seen_numbers and n == 1) or (
                    seen_numbers and expected <= n <= expected + MAX_JUMP
                )
                if starts_sequence or (letter and seen_numbers and n == seen_numbers[-1]):
                    number, sub, rest = n, letter, numbered.group(3)
            elif lettered and current is not None:
                letter = lettered.group(1).lower()
                if letter == chr(ord(last_sub or "`") + 1):
                    number, sub, rest = current.number, letter, lettered.group(2)

            if number is not None:
                if number in seen_numbers:
                    if sub == "":
                        issues.append(
                            {
                                "type": "duplicate_number",
                                "number": number,
                                "page": page_no,
                                "detail": f"Nomor {number} muncul lebih dari sekali.",
                            }
                        )
                else:
                    if seen_numbers and number > expected:
                        missing = ", ".join(str(m) for m in range(expected, number))
                        issues.append(
                            {
                                "type": "missing_number",
                                "number": expected,
                                "page": page_no,
                                "detail": f"Nomor {missing} tidak ditemukan sebelum nomor {number}. Periksa apakah tertulis di kertas.",
                            }
                        )
                    seen_numbers.append(number)
                last_sub = sub
                current = Segment(f"{number}{sub}", number, sub, rest.strip(), [page_no])
                segments.append(current)
                continue

            if current is None:
                if line.strip():
                    preamble.append(line)
                continue
            current.text = f"{current.text}\n{line}" if current.text else line
            if page_no not in current.pages:
                current.pages.append(page_no)

    for seg in segments:
        seg.text = seg.text.strip()
    # "Soal 1" followed only by "a." / "b." parts: the parent has no answer of its own, so it is not an empty answer.
    segments = [
        seg
        for i, seg in enumerate(segments)
        if not (
            not seg.text
            and not seg.sub
            and i + 1 < len(segments)
            and segments[i + 1].number == seg.number
            and segments[i + 1].sub
        )
    ]
    for seg in segments:
        if not seg.text:
            issues.append(
                {
                    "type": "empty_answer",
                    "label": seg.label,
                    "detail": f"Jawaban nomor {seg.label} kosong atau tidak terbaca.",
                }
            )
    if preamble and segments:
        text = "\n".join(preamble).strip()
        if text:
            issues.append(
                {
                    "type": "text_before_first_number",
                    "detail": "Ada teks sebelum nomor pertama (mungkin identitas atau judul).",
                }
            )

    return {
        "segments": [s.as_dict() for s in segments],
        "preamble": "\n".join(preamble).strip(),
        "issues": issues,
        "blankPages": blank_pages,
    }


# ---------------------------------------------------------------------------
# Optional mapping from question numbers to rubric criteria (only what the lecturer wrote)
# ---------------------------------------------------------------------------

_REF_SPLIT = re.compile(r"[,;\s]+")


def parse_refs(raw: str | None) -> list[str]:
    """ "1, 2a; 3" -> ["1", "2a", "3"]. Anything that is not a question label is ignored."""
    if not raw:
        return []
    refs = []
    for token in _REF_SPLIT.split(raw.strip().lower()):
        if re.fullmatch(r"\d{1,3}[a-e]?", token) and token not in refs:
            refs.append(token)
    return refs


def clean_refs(raw: str | None) -> str | None:
    """Normalised text for storage, or None when nothing valid was entered."""
    refs = parse_refs(raw)
    return ", ".join(refs) if refs else None


def pages_for_refs(refs: list[str], segments: list[dict[str, Any]]) -> tuple[set[int], list[str]]:
    """Pages holding the answers for ``refs`` (ref "2" covers 2, 2a, 2b), and refs found nowhere."""
    pages: set[int] = set()
    missing: list[str] = []
    for ref in refs:
        matched = [s for s in segments if s["label"] == ref or (ref.isdigit() and str(s["number"]) == ref)]
        if not matched:
            missing.append(ref)
        for s in matched:
            pages.update(s["pages"])
    return pages, missing
