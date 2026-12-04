"""What the lecturer should double-check in a scanned answer, and tamper-proof OCR facts about each page.

Each page keeps how it was read (engine), the engine's confidence, and how much the student changed
the text. The student's browser carries the OCR result between the scan preview and the final submit,
so those facts are signed at preview time (``sign_meta``) and verified at submit: a student cannot
raise a confidence or hide an edit by editing the form.

Rules, kept simple on purpose:

* A page is LOW CONFIDENCE when RapidOCR read it below ``OCR_VISION_MIN_CONFIDENCE``, when it holds
  an "[tidak terbaca]" marker, or when OCR failed. A vision model reports no confidence, so a
  vision-read page is "unknown", never "low".
* A page is HEAVILY EDITED when the student changed a large share of the OCR text.
* A criterion linked (by the lecturer's optional question numbers) to a flagged page is marked
  "needs review". Without that mapping nothing says which criterion a page belongs to, so every
  criterion is marked: the draft is not trusted for unreadable text, and no score is invented.
"""

from __future__ import annotations

import base64
import difflib
import hashlib
import hmac
import json
from typing import Any

from app.config import settings
from app.services.question_segmenter import pages_for_refs, parse_refs, segment_pages

UNREADABLE_MARKER = "[tidak terbaca]"
HEAVY_EDIT_RATIO = 0.25
MAX_DIFF_CHARS = 20000

FLAG_LOW_CONFIDENCE = "low_confidence"
FLAG_UNREADABLE = "unreadable_marker"
FLAG_OCR_FAILED = "ocr_failed"
FLAG_HEAVILY_EDITED = "heavily_edited"
FLAG_BLANK = "blank"


def text_sha(text: str | None) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()[:24]


def edit_ratio(original: str | None, confirmed: str | None) -> float:
    """Share (0-1) of the text the student changed. 0 = untouched."""
    a = " ".join((original or "").split())[:MAX_DIFF_CHARS]
    b = " ".join((confirmed or "").split())[:MAX_DIFF_CHARS]
    if not a and not b:
        return 0.0
    return round(1.0 - difflib.SequenceMatcher(None, a, b, autojunk=True).ratio(), 3)


# ---------------------------------------------------------------------------
# Signed facts about a page, created at preview and checked at submit
# ---------------------------------------------------------------------------


def _mac(user_id: str, assignment_id: str, page_key: str, payload: str) -> str:
    return hmac.new(
        settings.SECRET_KEY.encode(), f"ocrmeta|{user_id}|{assignment_id}|{page_key}|{payload}".encode(), hashlib.sha256
    ).hexdigest()[:32]


def sign_meta(user_id: str, assignment_id: str, page_key: str, meta: dict[str, Any]) -> str:
    payload = base64.urlsafe_b64encode(json.dumps(meta, separators=(",", ":"), sort_keys=True).encode()).decode()
    return f"{payload}.{_mac(user_id, assignment_id, page_key, payload)}"


def verify_meta(user_id: str, assignment_id: str, page_key: str, token: str | None) -> dict[str, Any] | None:
    payload, _, mac = (token or "").rpartition(".")
    if not payload or not hmac.compare_digest(_mac(user_id, assignment_id, page_key, payload), mac):
        return None
    try:
        data = json.loads(base64.urlsafe_b64decode(payload.encode()))
    except (ValueError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def page_meta_from_result(result: dict[str, Any]) -> dict[str, Any]:
    """The facts worth signing from one OCR result."""
    return {
        "engine": result.get("engine"),
        "confidence": result.get("confidence"),
        "tokens": int(result.get("tokens") or 0),
        "status": result.get("status"),
        "textSha": text_sha(result.get("text")),
    }


def resolve_page_record(
    meta: dict[str, Any] | None, extracted: str | None, confirmed: str | None
) -> dict[str, Any]:
    """Columns for ``SubmissionPage`` from verified meta (or nothing known) and the final texts.

    The original OCR text is trusted only when it matches the signed hash; otherwise the edit share is unknown.
    """
    trusted = meta is not None and meta.get("textSha") == text_sha(extracted)
    ratio = edit_ratio(extracted, confirmed) if trusted else None
    return {
        "engine": meta.get("engine") if meta else None,
        "ocrConfidence": meta.get("confidence") if meta else None,
        "ocrTokens": int(meta.get("tokens") or 0) if meta else 0,
        "editRatio": ratio,
        "studentEdited": (ratio > 0) if ratio is not None else None,
    }


# ---------------------------------------------------------------------------
# Flags
# ---------------------------------------------------------------------------


def page_flags(page: dict[str, Any]) -> list[str]:
    """``page`` needs: ocrStatus, engine, ocrConfidence, editRatio, confirmedText (any may be missing)."""
    flags: list[str] = []
    text = page.get("confirmedText") or page.get("extractedText") or ""
    if page.get("ocrStatus") not in (None, "SUCCESS"):
        flags.append(FLAG_OCR_FAILED)
    if len(text.strip()) < 5 and page.get("source") != "PDF_TEXT_PAGE":
        flags.append(FLAG_BLANK)
    if UNREADABLE_MARKER in text.lower():
        flags.append(FLAG_UNREADABLE)
    engine = page.get("engine") or ""
    confidence = page.get("ocrConfidence")
    if engine == "rapidocr" and confidence is not None and confidence < settings.OCR_VISION_MIN_CONFIDENCE:
        flags.append(FLAG_LOW_CONFIDENCE)
    if (page.get("editRatio") or 0) >= HEAVY_EDIT_RATIO:
        flags.append(FLAG_HEAVILY_EDITED)
    return flags


FLAG_LABELS = {
    FLAG_LOW_CONFIDENCE: "keyakinan OCR rendah",
    FLAG_UNREADABLE: "ada bagian tidak terbaca",
    FLAG_OCR_FAILED: "OCR gagal",
    FLAG_HEAVILY_EDITED: "banyak dikoreksi mahasiswa",
    FLAG_BLANK: "halaman tampak kosong",
}
# Flags that make the text itself unreliable for grading (an edit by the student is visible, not unreliable).
UNRELIABLE = {FLAG_LOW_CONFIDENCE, FLAG_UNREADABLE, FLAG_OCR_FAILED}


def review_pages(pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"pageNumber": p["pageNumber"], "flags": page_flags(p)} for p in pages]


def apply_to_draft(
    response: dict[str, Any],
    criteria: list[dict[str, Any]],
    pages: list[dict[str, Any]],
) -> dict[str, Any] | None:
    """Mark criteria "needs review" for unreliable pages. Returns a summary for ``evaluatorConfig``, or None.

    ``criteria`` items may carry ``questionRefs``. Scores are left as the model gave them: the lecturer
    is told not to trust them; no replacement score is invented.
    """
    flagged_pages = {
        p["pageNumber"]: [f for f in page_flags(p) if f in UNRELIABLE] for p in pages if set(page_flags(p)) & UNRELIABLE
    }
    if not flagged_pages:
        return None

    segmentation = segment_pages(
        [{"pageNumber": p["pageNumber"], "text": p.get("confirmedText") or p.get("extractedText") or ""} for p in pages]
    )
    segments = segmentation["segments"]
    by_id = {c["id"]: c for c in criteria if "id" in c}
    page_list = ", ".join(str(n) for n in sorted(flagged_pages))
    touched: list[str] = []
    mapped = False

    for pc in response.get("perCriterion", []):
        refs = parse_refs((by_id.get(pc.get("criterionId")) or {}).get("questionRefs"))
        if refs:
            mapped = True
            ref_pages, _missing = pages_for_refs(refs, segments)
            hit = sorted(ref_pages & set(flagged_pages))
            if not hit:
                continue
            note = (
                f"Perhatian: jawaban untuk nomor {', '.join(refs)} ada di halaman {', '.join(map(str, hit))} yang "
                "sulit dibaca OCR. Skor AI tidak dapat diandalkan; periksa gambar asli."
            )
        else:
            note = (
                f"Perhatian: halaman {page_list} sulit dibaca OCR dan kriteria ini tidak dipetakan ke nomor soal, "
                "jadi tidak diketahui apakah terdampak. Skor AI tidak dapat diandalkan; periksa gambar asli."
            )
        pc["needsReview"] = True
        pc["reasoning"] = f"{note} {pc.get('reasoning') or ''}".strip()
        touched.append(pc.get("criterionId", ""))

    return {
        "unreliablePages": sorted(flagged_pages),
        "flagsByPage": {str(k): v for k, v in sorted(flagged_pages.items())},
        "criteriaMarked": len(touched),
        "usedQuestionMapping": mapped,
    }
