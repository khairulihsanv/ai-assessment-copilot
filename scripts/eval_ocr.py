#!/usr/bin/env python3
"""Measure OCR accuracy on a real, human-transcribed dataset.

    python scripts/eval_ocr.py --data data-uji/ocr --out docs/ai/ocr_eval_results.json

Dataset: ``data-uji/ocr/<name>.jpg`` (or .jpeg/.png) next to ``<name>.txt``, the true transcript typed by
a person. See ``data-uji/ocr/README.md``. Run it with the backend's Python environment, on a machine that
has the engines to test (Ollama running, and/or GROQ_API_KEY set).

If the dataset is empty the script prints ``STATUS: BLOCKED`` and exits with code 3. It never substitutes
synthetic images: a drawn image says nothing about handwriting.

Configurations: rapidocr, vision-groq, vision-ollama, each with and without preprocessing. A configuration
whose engine is unavailable is reported as SKIPPED with the reason, never as zero accuracy.

Per configuration: CER and WER (mean, median), question-number segmentation accuracy, seconds per page,
vision tokens per page, and (rapidocr only; a vision model reports no confidence) whether low OCR
confidence really marks the wrong pages.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "backend"))

EXIT_OK, EXIT_BLOCKED = 0, 3
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png")
PREPROCESS_ALL = "deskew,clahe,perspective"

CONFIGS = {
    "rapidocr": {"engine": "rapidocr", "provider": "none"},
    "vision-groq": {"engine": "vision", "provider": "groq"},
    "vision-ollama": {"engine": "vision", "provider": "ollama"},
}


def load_dataset(folder: Path) -> list[tuple[Path, str]]:
    pairs = []
    for image in sorted(p for p in folder.glob("*") if p.suffix.lower() in IMAGE_SUFFIXES):
        ref = image.with_suffix(".txt")
        if ref.exists() and ref.read_text(encoding="utf-8").strip():
            pairs.append((image, ref.read_text(encoding="utf-8")))
    return pairs


def _mean(values: list[float]) -> float | None:
    return round(statistics.fmean(values), 4) if values else None


def _median(values: list[float]) -> float | None:
    return round(statistics.median(values), 4) if values else None


async def _unavailable_reason(provider: str) -> str | None:
    from app.services.ai.config import key_installed

    if provider == "none":
        return None
    if provider == "groq":
        return None if key_installed("groq") else "GROQ_API_KEY belum diisi"
    import httpx
    from app.config import settings

    try:
        async with httpx.AsyncClient(timeout=5) as client:
            await client.get(f"{settings.OLLAMA_BASE_URL.rstrip('/')}/api/tags")
    except Exception as exc:  # noqa: BLE001
        return f"Ollama tidak terjangkau ({type(exc).__name__})"
    return None


async def run_config(name: str, preprocess: str, data: list[tuple[Path, str]]) -> dict:
    from app.config import settings
    from app.services import ocr_metrics, question_segmenter, scan_pipeline

    spec = CONFIGS[name]
    reason = await _unavailable_reason(spec["provider"])
    label = f"{name}{'+prep' if preprocess else ''}"
    if reason:
        return {"config": label, "status": "SKIPPED", "reason": reason}

    settings.OCR_ENGINE = spec["engine"]
    settings.OCR_VISION_PROVIDER = spec["provider"]
    settings.OCR_PREPROCESS = preprocess
    settings.OCR_QUALITY_CHECK = False  # measure every page; the retake gate is not part of accuracy

    cers: list[float] = []
    wers: list[float] = []
    seg_scores: list[float] = []
    seconds: list[float] = []
    tokens: list[int] = []
    calib_rows: list[tuple[float, float]] = []
    failures = 0
    for image, reference in data:
        start = time.perf_counter()
        result = await scan_pipeline.read_image(image.read_bytes(), image.name)
        seconds.append(time.perf_counter() - start)
        tokens.append(int(result.get("tokens") or 0))
        if result.get("status") != "SUCCESS":
            failures += 1
            text = ""
        else:
            text = result.get("text") or ""
        cer = ocr_metrics.cer(text, reference)
        cers.append(cer)
        wers.append(ocr_metrics.wer(text, reference))
        truth = [
            s["label"] for s in question_segmenter.segment_pages([{"pageNumber": 1, "text": reference}])["segments"]
        ]
        got = [s["label"] for s in question_segmenter.segment_pages([{"pageNumber": 1, "text": text}])["segments"]]
        if truth:  # only pages that really have question numbers say anything about segmentation
            seg_scores.append(ocr_metrics.segmentation_accuracy(got, truth))
        if spec["engine"] == "rapidocr" and result.get("confidence") is not None:
            calib_rows.append((float(result["confidence"]), cer))

    out = {
        "config": label,
        "status": "OK",
        "pages": len(data),
        "failedPages": failures,
        "cerMean": _mean(cers),
        "cerMedian": _median(cers),
        "werMean": _mean(wers),
        "werMedian": _median(wers),
        "segmentationAccuracy": _mean(seg_scores),
        "pagesWithQuestionNumbers": len(seg_scores),
        "secondsPerPage": _mean(seconds),
        "tokensPerPage": _mean([float(t) for t in tokens]),
    }
    if calib_rows:
        out["calibration"] = ocr_metrics.calibration(calib_rows, settings.OCR_VISION_MIN_CONFIDENCE)
    return out


async def main_async(args: argparse.Namespace) -> int:
    folder = Path(args.data)
    data = load_dataset(folder) if folder.is_dir() else []
    if args.limit:
        data = data[: args.limit]
    if not data:
        print("STATUS: BLOCKED")
        print(f"Tidak ada pasangan gambar + transkrip di {folder}. Format dataset: data-uji/ocr/README.md")
        print(
            "Tidak ada angka akurasi yang dibuat. Gambar sintetis tidak dipakai untuk mengklaim akurasi tulisan tangan."
        )
        return EXIT_BLOCKED

    from app.services.ai import config as ai_config

    ai_config.overrides = lambda _use_case: {}  # type: ignore[assignment]  # environment only, no database

    names = [n.strip() for n in args.configs.split(",") if n.strip()]
    unknown = [n for n in names if n not in CONFIGS]
    if unknown:
        print(f"Konfigurasi tidak dikenal: {', '.join(unknown)}. Pilihan: {', '.join(CONFIGS)}", file=sys.stderr)
        return 2

    results = []
    for name in names:
        for preprocess in ("", PREPROCESS_ALL):
            results.append(await run_config(name, preprocess, data))

    report = {"status": "OK", "datasetPages": len(data), "datasetFolder": str(folder), "results": results}
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if args.out:
        Path(args.out).write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return EXIT_OK


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", default=str(ROOT / "data-uji" / "ocr"))
    parser.add_argument("--configs", default=",".join(CONFIGS), help="comma separated: " + ", ".join(CONFIGS))
    parser.add_argument("--limit", type=int, default=0, help="only the first N pages")
    parser.add_argument("--out", help="write the JSON report here")
    return asyncio.run(main_async(parser.parse_args()))


if __name__ == "__main__":
    raise SystemExit(main())
