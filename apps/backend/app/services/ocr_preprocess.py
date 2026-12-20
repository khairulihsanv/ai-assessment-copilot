"""Image preparation and quality checks before OCR.

Two separate things:

* ``assess_quality`` decides whether a photo is too small, dark or blurry to read, BEFORE any OCR or
  vision tokens are spent, so the student can retake it with a specific instruction.
* ``preprocess_image`` optionally improves the picture (deskew, contrast, perspective). Each step is
  OFF unless it is listed in ``OCR_PREPROCESS``. None is on by default: a step belongs in the default
  only after ``scripts/eval_ocr.py`` shows it lowers the character error rate on real handwriting
  (see docs/ai/OCR_EVALUATION.md). Orientation (90/180 degrees) is chosen from OCR confidence in
  ``scan_pipeline`` and uses ``best_orientation`` below.

Thresholds are conservative guesses, NOT validated on real student photos. They only catch clearly
unusable pictures.
"""

from __future__ import annotations

import io
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from PIL import Image, ImageOps

from app.config import settings

logger = logging.getLogger(__name__)

STEPS = ("orient", "deskew", "clahe", "perspective")
ANALYSIS_SIDE = 1000  # blur is measured on a copy scaled to this longest side, so it does not depend on resolution


def enabled_steps() -> tuple[str, ...]:
    raw = (settings.OCR_PREPROCESS or "").replace(";", ",")
    chosen = [s.strip().lower() for s in raw.split(",") if s.strip()]
    unknown = [s for s in chosen if s not in STEPS]
    if unknown:
        logger.warning("Unknown OCR_PREPROCESS steps ignored: %s", ", ".join(unknown))
    return tuple(s for s in STEPS if s in chosen)


# ---------------------------------------------------------------------------
# Quality
# ---------------------------------------------------------------------------


@dataclass
class QualityReport:
    ok: bool
    issues: list[str] = field(default_factory=list)
    message: str | None = None
    metrics: dict[str, Any] = field(default_factory=dict)


def _gray_for_analysis(img: Image.Image) -> Any:
    import numpy as np

    gray = ImageOps.exif_transpose(img).convert("L")
    scale = ANALYSIS_SIDE / max(gray.size)
    if scale < 1:
        gray = gray.resize(
            (max(1, int(gray.width * scale)), max(1, int(gray.height * scale))), Image.Resampling.BILINEAR
        )
    return np.asarray(gray, dtype=np.uint8)


def sharpness(gray: Any) -> float:
    """Variance of the Laplacian: low means blurry."""
    import cv2

    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def assess_quality(image: Image.Image) -> QualityReport:
    """Reject only clearly unusable photos, with a message that says what to fix."""
    gray = _gray_for_analysis(image)
    brightness = float(gray.mean())
    contrast = float(gray.std())
    blur = sharpness(gray)
    width, height = image.size
    metrics = {
        "width": width,
        "height": height,
        "brightness": round(brightness, 1),
        "contrast": round(contrast, 1),
        "sharpness": round(blur, 1),
    }

    issues: list[str] = []
    tips: list[str] = []
    if min(width, height) < settings.OCR_MIN_SIDE_PX:
        issues.append("too_small")
        tips.append(
            f"Foto terlalu kecil ({width}x{height} piksel; sisi terpendek minimal {settings.OCR_MIN_SIDE_PX}). "
            "Dekatkan kamera ke kertas atau pakai resolusi kamera yang lebih tinggi"
        )
    if brightness < settings.OCR_MIN_BRIGHTNESS:
        issues.append("too_dark")
        tips.append("Foto terlalu gelap. Foto di tempat lebih terang atau nyalakan lampu, hindari bayangan tangan")
    if blur < settings.OCR_MIN_SHARPNESS and contrast >= 8:
        # A blank, uniform page has no edges either; the contrast guard keeps it out of the "blurry" bucket.
        issues.append("blurry")
        tips.append(
            f"Foto buram (ketajaman {blur:.0f}, minimal {settings.OCR_MIN_SHARPNESS:.0f}). "
            "Tahan HP lebih stabil, fokuskan kamera ke kertas, lalu foto ulang"
        )

    if issues:
        return QualityReport(False, issues, "; ".join(tips) + ".", metrics)
    return QualityReport(True, [], None, metrics)


def is_blank(image: Image.Image) -> bool:
    """A page with no marks at all (uniform): flagged to the student, never silently dropped."""
    gray = _gray_for_analysis(image)
    return float(gray.std()) < 4.0


# ---------------------------------------------------------------------------
# Improvement steps (each returns a new image, or the same one when it does not apply)
# ---------------------------------------------------------------------------


def _to_cv(img: Image.Image) -> Any:
    import cv2
    import numpy as np

    return cv2.cvtColor(np.asarray(img.convert("RGB")), cv2.COLOR_RGB2BGR)


def _from_cv(arr: Any) -> Image.Image:
    import cv2

    return Image.fromarray(cv2.cvtColor(arr, cv2.COLOR_BGR2RGB))


def estimate_skew_degrees(img: Image.Image) -> float:
    """Angle of the text lines relative to horizontal, in degrees (positive = rotated clockwise)."""
    import cv2
    import numpy as np

    gray = cv2.cvtColor(_to_cv(img), cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    coords = np.column_stack(np.where(binary > 0))
    if len(coords) < 200:
        return 0.0
    angle = cv2.minAreaRect(coords[:, ::-1].astype(np.float32))[-1]
    # The range minAreaRect reports differs between OpenCV versions ((0, 90] or [0, 180)); fold to [-45, 45).
    return float((angle + 45.0) % 90.0 - 45.0)


def deskew(img: Image.Image, max_degrees: float = 15.0) -> tuple[Image.Image, float]:
    angle = estimate_skew_degrees(img)
    if abs(angle) < 0.5 or abs(angle) > max_degrees:
        return img, 0.0
    rotated = img.convert("RGB").rotate(
        angle, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(255, 255, 255)
    )
    return rotated, angle


def clahe(img: Image.Image) -> Image.Image:
    import cv2

    lab = cv2.cvtColor(_to_cv(img), cv2.COLOR_BGR2LAB)
    l_channel, a, b = cv2.split(lab)
    l_channel = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(l_channel)
    return _from_cv(cv2.cvtColor(cv2.merge((l_channel, a, b)), cv2.COLOR_LAB2BGR))


def _order_points(pts: Any) -> Any:
    import numpy as np

    rect = np.zeros((4, 2), dtype="float32")
    s = pts.sum(axis=1)
    rect[0], rect[2] = pts[np.argmin(s)], pts[np.argmax(s)]
    d = np.diff(pts, axis=1)
    rect[1], rect[3] = pts[np.argmin(d)], pts[np.argmax(d)]
    return rect


def perspective(img: Image.Image, min_area: float = 0.4, max_area: float = 0.98) -> tuple[Image.Image, bool]:
    """Flatten the paper when its four edges are clearly found; otherwise leave the photo alone."""
    import cv2
    import numpy as np

    bgr = _to_cv(img)
    h, w = bgr.shape[:2]
    scale = ANALYSIS_SIDE / max(h, w)
    small = cv2.resize(bgr, (int(w * scale), int(h * scale))) if scale < 1 else bgr
    gray = cv2.GaussianBlur(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    edges = cv2.dilate(cv2.Canny(gray, 50, 150), np.ones((3, 3), np.uint8), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return img, False
    best = max(contours, key=cv2.contourArea)
    area_ratio = cv2.contourArea(best) / float(small.shape[0] * small.shape[1])
    approx = cv2.approxPolyDP(best, 0.02 * cv2.arcLength(best, True), True)
    if len(approx) != 4 or not cv2.isContourConvex(approx) or not (min_area <= area_ratio <= max_area):
        return img, False
    quad = _order_points(approx.reshape(4, 2).astype("float32") / (scale if scale < 1 else 1.0))
    tl, tr, br, bl = quad
    width = int(max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl)))
    height = int(max(np.linalg.norm(tr - br), np.linalg.norm(tl - bl)))
    if width < 100 or height < 100:
        return img, False
    dst = np.array([[0, 0], [width - 1, 0], [width - 1, height - 1], [0, height - 1]], dtype="float32")
    warped = cv2.warpPerspective(bgr, cv2.getPerspectiveTransform(quad, dst), (width, height))
    return _from_cv(warped), True


def preprocess_image(image_bytes: bytes, steps: tuple[str, ...] | None = None) -> tuple[bytes, list[str]]:
    """Apply the listed steps (default: ``OCR_PREPROCESS``). Returns JPEG bytes and the steps that changed the image.

    ``orient`` is not handled here (it needs OCR scores). The original bytes are returned untouched when no step applies.
    """
    chosen = [s for s in (enabled_steps() if steps is None else steps) if s in ("perspective", "deskew", "clahe")]
    if not chosen:
        return image_bytes, []
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
    applied: list[str] = []
    if "perspective" in chosen:
        img, changed = perspective(img)
        if changed:
            applied.append("perspective")
    if "deskew" in chosen:
        img, angle = deskew(img)
        if angle:
            applied.append("deskew")
    if "clahe" in chosen:
        img = clahe(img)
        applied.append("clahe")
    if not applied:
        return image_bytes, []
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=92)
    return out.getvalue(), applied


# ---------------------------------------------------------------------------
# Orientation (90 / 180 / 270 degrees), chosen by how well each rotation reads
# ---------------------------------------------------------------------------

ORIENT_MARGIN = 0.1  # a rotation must read this much better (confidence, 0-1) to be adopted


def rotate_bytes(image_bytes: bytes, degrees: int) -> bytes:
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
    out = io.BytesIO()
    img.rotate(-degrees, expand=True).save(out, format="JPEG", quality=92)  # PIL rotates counter-clockwise
    return out.getvalue()


async def best_orientation(
    image_bytes: bytes,
    current_score: float,
    score: Callable[[bytes], Awaitable[float]],
) -> tuple[bytes, int]:
    """Try 180, 90, 270 degrees and keep the best read, only if it beats the current one by a clear margin.

    ``score`` returns an OCR confidence (0-1) for a candidate image. Returns (bytes, degrees applied).
    """
    best_bytes, best_degrees, best_score = image_bytes, 0, current_score
    for degrees in (180, 90, 270):
        candidate = rotate_bytes(image_bytes, degrees)
        candidate_score = await score(candidate)
        if candidate_score > best_score + ORIENT_MARGIN:
            best_bytes, best_degrees, best_score = candidate, degrees, candidate_score
    return best_bytes, best_degrees
