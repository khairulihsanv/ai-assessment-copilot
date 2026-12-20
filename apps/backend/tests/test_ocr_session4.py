"""Session 4: OCR preprocessing, quality gate, question split, page review flags, metrics.

All images here are SINTETIS (drawn by the test). They check that the code behaves; they say nothing
about accuracy on real student handwriting, which is measured by scripts/eval_ocr.py on a real dataset.
"""

import asyncio
import io

import pytest
from PIL import Image, ImageDraw

from app.config import settings
from app.services import ocr_metrics, ocr_preprocess, ocr_review, question_segmenter, scan_pipeline


def _text_image(size=(900, 1200), angle: float = 0.0) -> Image.Image:
    """Sintetis: black lines of "text" on white."""
    img = Image.new("RGB", size, "white")
    d = ImageDraw.Draw(img)
    for row in range(10):
        y = 120 + row * 90
        for col in range(14):
            x = 80 + col * 55
            d.rectangle([x, y, x + 35, y + 22], fill="black")
    return img.rotate(angle, expand=False, fillcolor="white") if angle else img


def _jpeg(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


# ---------- quality gate ----------


def test_sharp_synthetic_page_passes():
    assert ocr_preprocess.assess_quality(_text_image()).ok


def test_tiny_image_asks_for_retake():
    report = ocr_preprocess.assess_quality(Image.new("RGB", (120, 90), "white"))
    assert not report.ok and "too_small" in report.issues and report.message


def test_dark_image_asks_for_retake():
    img = _text_image()
    img = Image.eval(img, lambda v: v // 8)
    report = ocr_preprocess.assess_quality(img)
    assert not report.ok and "too_dark" in report.issues


def test_blurry_image_asks_for_retake():
    from PIL import ImageFilter

    report = ocr_preprocess.assess_quality(_text_image().filter(ImageFilter.GaussianBlur(14)))
    assert not report.ok and "blurry" in report.issues


def test_blank_white_page_is_blank_but_not_called_blurry():
    img = Image.new("RGB", (900, 1200), "white")
    assert ocr_preprocess.is_blank(img)
    assert "blurry" not in ocr_preprocess.assess_quality(img).issues


def test_gate_stops_before_any_ocr_or_vision(monkeypatch):
    monkeypatch.setattr(settings, "OCR_QUALITY_CHECK", True)
    called = []

    async def boom(*a, **k):
        called.append(1)
        raise AssertionError("must not run")

    monkeypatch.setattr(scan_pipeline, "_read_prepared", boom)
    res = asyncio.run(scan_pipeline.read_image(_jpeg(Image.new("RGB", (120, 90), "white")), "x.jpg"))
    assert res["status"] == "FAILED" and res["retake"] and res["tokens"] == 0 and not called


def test_gate_can_be_switched_off(monkeypatch):
    monkeypatch.setattr(settings, "OCR_QUALITY_CHECK", False)

    async def fake(image_bytes, filename):
        return {
            "status": "SUCCESS",
            "text": "ok",
            "confidence": 0.9,
            "width": 1,
            "height": 1,
            "engine": "rapidocr",
            "tokens": 0,
        }

    monkeypatch.setattr(scan_pipeline, "_read_prepared", fake)
    res = asyncio.run(scan_pipeline.read_image(_jpeg(Image.new("RGB", (120, 90), "white")), "x.jpg"))
    assert res["status"] == "SUCCESS"


# ---------- preprocessing switches ----------


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("", ()),
        ("clahe", ("clahe",)),
        ("perspective, orient;deskew", ("orient", "deskew", "perspective")),
        ("bogus", ()),
    ],
)
def test_enabled_steps_parses_env(monkeypatch, raw, expected):
    monkeypatch.setattr(settings, "OCR_PREPROCESS", raw)
    assert ocr_preprocess.enabled_steps() == expected


def test_default_applies_no_step():
    data = _jpeg(_text_image())
    out, applied = ocr_preprocess.preprocess_image(data, ())
    assert applied == [] and out == data


def test_deskew_reduces_synthetic_tilt():
    tilted = _text_image(angle=6.0)
    before = abs(ocr_preprocess.estimate_skew_degrees(tilted))
    fixed, angle = ocr_preprocess.deskew(tilted)
    after = abs(ocr_preprocess.estimate_skew_degrees(fixed))
    assert before > 2 and after < 0.5 and angle != 0


def test_clahe_keeps_size():
    img = _text_image()
    assert ocr_preprocess.clahe(img).size == img.size


def test_rotate_bytes_swaps_sides():
    out = Image.open(io.BytesIO(ocr_preprocess.rotate_bytes(_jpeg(_text_image((600, 900))), 90)))
    assert out.size == (900, 600)


def test_best_orientation_needs_a_clear_margin():
    data = _jpeg(_text_image((600, 900)))
    scores = iter([0.5, 0.52, 0.5])  # 180, 90, 270: none beats 0.45 + margin 0.1

    async def score(_b):
        return next(scores)

    out, deg = asyncio.run(ocr_preprocess.best_orientation(data, 0.45, score))
    assert deg == 0 and out == data


def test_best_orientation_adopts_clearly_better_rotation():
    data = _jpeg(_text_image((600, 900)))
    scores = iter([0.2, 0.9, 0.3])

    async def score(_b):
        return next(scores)

    _out, deg = asyncio.run(ocr_preprocess.best_orientation(data, 0.1, score))
    assert deg == 90


# ---------- question split ----------


def _seg(*texts):
    return question_segmenter.segment_pages([{"pageNumber": i + 1, "text": t} for i, t in enumerate(texts)])


def test_split_in_order_across_pages():
    r = _seg("1. Jawaban satu\nlanjut", "2. Jawaban dua\n3. Jawaban tiga")
    assert [s["label"] for s in r["segments"]] == ["1", "2", "3"]
    assert r["segments"][0]["pages"] == [1] and r["segments"][1]["pages"] == [2]
    assert r["issues"] == []


def test_numbered_list_inside_answer_does_not_split():
    r = _seg("1. Langkah:\n1. cuci\n2. bilas\n2. Jawaban dua")
    # "2. bilas" continues the sequence, so a split there is the known limit of the heuristic; "1. cuci" must not split.
    assert r["segments"][0]["label"] == "1"
    assert all(s["label"] != "1" for s in r["segments"][1:])


def test_explicit_soal_always_splits_and_sub_labels():
    r = _seg("Soal 1\na. isi a\nb. isi b\nSoal 2\nisi dua")
    assert [s["label"] for s in r["segments"]] == ["1a", "1b", "2"]


def test_missing_and_duplicate_numbers_are_reported_not_repaired():
    missing = _seg("1. a\n3. c")
    assert any(i["type"] == "missing_number" for i in missing["issues"])
    dup = _seg("Soal 1 a\nSoal 1 b")
    assert any(i["type"] == "duplicate_number" for i in dup["issues"])


def test_blank_page_is_flagged_not_dropped():
    r = _seg("1. a\nisi", "  ", "2. b\nisi")
    assert r["blankPages"] == [2] and any(i["type"] == "blank_page" for i in r["issues"])
    assert [s["label"] for s in r["segments"]] == ["1", "2"]


def test_text_before_first_number_is_kept_as_preamble():
    r = _seg("Nama saya Budi\n1. isi")
    assert "Budi" in r["preamble"] and any(i["type"] == "text_before_first_number" for i in r["issues"])


def test_no_numbers_gives_no_segments_and_no_guess():
    r = _seg("hanya paragraf tanpa nomor")
    assert r["segments"] == []


def test_refs_parse_and_clean():
    assert question_segmenter.parse_refs("1, 2a ;3") == ["1", "2a", "3"]
    assert question_segmenter.clean_refs("  ") is None
    assert question_segmenter.clean_refs("2, 1") == "2, 1"


def test_pages_for_refs_covers_sub_questions_and_reports_missing():
    segs = _seg("1. a\n2a. x\n2b. y", "3. c")["segments"]
    pages, missing = question_segmenter.pages_for_refs(["2", "9"], segs)
    assert pages <= {1, 2} and missing == ["9"]


# ---------- review flags and signed meta ----------


def test_meta_roundtrip_and_tamper():
    meta = ocr_review.page_meta_from_result(
        {"engine": "rapidocr", "confidence": 0.5, "tokens": 0, "status": "SUCCESS", "text": "abc"}
    )
    token = ocr_review.sign_meta("u1", "a1", "1", meta)
    assert ocr_review.verify_meta("u1", "a1", "1", token)["confidence"] == 0.5
    assert ocr_review.verify_meta("u2", "a1", "1", token) is None
    assert ocr_review.verify_meta("u1", "a1", "2", token) is None
    forged = (
        ocr_review.sign_meta("u1", "a1", "1", {**meta, "confidence": 0.99}).rsplit(".", 1)[0]
        + "."
        + token.rsplit(".", 1)[1]
    )
    assert ocr_review.verify_meta("u1", "a1", "1", forged) is None
    assert ocr_review.verify_meta("u1", "a1", "1", None) is None


def test_edit_ratio_and_record():
    assert ocr_review.edit_ratio("sama saja", "sama saja") == 0.0
    assert ocr_review.edit_ratio("abcdef", "uvwxyz") > 0.9
    meta = ocr_review.page_meta_from_result({"engine": "rapidocr", "confidence": 0.6, "text": "asli"})
    rec = ocr_review.resolve_page_record(meta, "asli", "asli diubah banyak sekali")
    assert rec["studentEdited"] is True and rec["editRatio"] > 0 and rec["engine"] == "rapidocr"
    # Original text not matching the signed hash -> edit share unknown, not invented.
    rec2 = ocr_review.resolve_page_record(meta, "dipalsukan", "x")
    assert rec2["editRatio"] is None and rec2["studentEdited"] is None
    assert ocr_review.resolve_page_record(None, "a", "b")["engine"] is None


def test_page_flags(monkeypatch):
    monkeypatch.setattr(settings, "OCR_VISION_MIN_CONFIDENCE", 0.85)
    base = {"ocrStatus": "SUCCESS", "confirmedText": "teks cukup panjang"}
    assert ocr_review.page_flags({**base, "engine": "rapidocr", "ocrConfidence": 0.5}) == [
        ocr_review.FLAG_LOW_CONFIDENCE
    ]
    assert ocr_review.page_flags({**base, "engine": "vision:x", "ocrConfidence": 0.0}) == []  # unknown, not low
    assert ocr_review.FLAG_UNREADABLE in ocr_review.page_flags({**base, "confirmedText": "a [tidak terbaca] b"})
    assert ocr_review.FLAG_HEAVILY_EDITED in ocr_review.page_flags({**base, "editRatio": 0.4})
    assert ocr_review.FLAG_OCR_FAILED in ocr_review.page_flags({**base, "ocrStatus": "FAILED"})
    assert ocr_review.page_flags({**base, "engine": "rapidocr", "ocrConfidence": 0.95}) == []


def _draft():
    return {
        "perCriterion": [
            {"criterionId": "c1", "score": 8, "reasoning": "bagus"},
            {"criterionId": "c2", "score": 7, "reasoning": "cukup"},
        ]
    }


_PAGES = [
    {
        "pageNumber": 1,
        "ocrStatus": "SUCCESS",
        "engine": "rapidocr",
        "ocrConfidence": 0.95,
        "confirmedText": "1. jawaban satu jelas",
    },
    {
        "pageNumber": 2,
        "ocrStatus": "SUCCESS",
        "engine": "rapidocr",
        "ocrConfidence": 0.4,
        "confirmedText": "2. jawaban dua kabur",
    },
]


def test_draft_marks_only_mapped_criterion():
    d = _draft()
    summary = ocr_review.apply_to_draft(
        d, [{"id": "c1", "questionRefs": "1"}, {"id": "c2", "questionRefs": "2"}], _PAGES
    )
    assert d["perCriterion"][0].get("needsReview") is None
    assert d["perCriterion"][1]["needsReview"] is True and "halaman 2" in d["perCriterion"][1]["reasoning"]
    assert d["perCriterion"][1]["score"] == 7  # score untouched, no invented replacement
    assert summary["usedQuestionMapping"] is True and summary["criteriaMarked"] == 1


def test_draft_without_mapping_marks_all_and_says_why():
    d = _draft()
    summary = ocr_review.apply_to_draft(d, [{"id": "c1"}, {"id": "c2"}], _PAGES)
    assert all(pc["needsReview"] for pc in d["perCriterion"]) and summary["usedQuestionMapping"] is False
    assert "tidak dipetakan" in d["perCriterion"][0]["reasoning"]


def test_draft_untouched_when_all_pages_readable():
    d = _draft()
    good = [{**_PAGES[0]}]
    assert ocr_review.apply_to_draft(d, [{"id": "c1"}, {"id": "c2"}], good) is None
    assert "needsReview" not in d["perCriterion"][0]


# ---------- metrics ----------


def test_cer_wer_known_values():
    assert ocr_metrics.cer("abcd", "abcd") == 0
    assert ocr_metrics.cer("abxd", "abcd") == 0.25
    assert ocr_metrics.wer("a b d", "a b c") == pytest.approx(1 / 3)
    assert ocr_metrics.cer("  ABCD ", "abcd") == 0  # case and spacing are not errors
    with pytest.raises(ValueError):
        ocr_metrics.cer("x", "")


def test_segmentation_accuracy():
    assert ocr_metrics.segmentation_accuracy(["1", "2", "3"], ["1", "2", "3"]) == 1.0
    assert ocr_metrics.segmentation_accuracy(["1", "3"], ["1", "2", "3"]) == pytest.approx(2 / 3)
    assert ocr_metrics.segmentation_accuracy(["1", "2", "3", "4"], ["1", "2", "3"]) == pytest.approx(0.75)
    assert ocr_metrics.segmentation_accuracy([], []) == 1.0


def test_calibration_split():
    c = ocr_metrics.calibration([(0.3, 0.4), (0.4, 0.05), (0.9, 0.01), (0.95, 0.3)], threshold=0.85)
    assert c["lowConfidencePages"] == 2 and c["lowConfidenceWrongShare"] == 0.5
    assert c["highConfidencePages"] == 2 and c["highConfidenceWrongShare"] == 0.5
