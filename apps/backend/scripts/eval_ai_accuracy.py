"""Compare AI drafts with human grades on a folder of graded cases.

    python scripts/eval_ai_accuracy.py --data-dir ../../data-uji --out hasil.json

Each ``*.json`` file in the folder is one case:

    {
      "title": "Esai normalisasi", "instructions": "...", "maxScore": 100,
      "criteria": [{"id": "c1", "label": "...", "description": "...", "maxScore": 10, "weight": 50}],
      "answer": "teks jawaban mahasiswa",
      "humanTotal": 78.5
    }

It uses the model currently configured (environment plus administrator overrides) and reports, per
model: MAE, correlation, and the share of cases within 10 points of the human total (0-100 scale).

It never reports a mock result as accuracy. If the folder is missing, holds no cases, or the
configured model is not reachable, it exits with code 3 and prints BLOCKED.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

EXIT_BLOCKED = 3


def load_cases(data_dir: Path) -> list[dict]:
    cases = []
    for path in sorted(data_dir.glob("*.json")):
        case = json.loads(path.read_text(encoding="utf-8"))
        missing = [k for k in ("criteria", "answer", "humanTotal") if k not in case]
        if missing:
            raise SystemExit(f"{path.name}: kolom wajib hilang: {', '.join(missing)}")
        case["_file"] = path.name
        cases.append(case)
    return cases


async def run(data_dir: Path, out: Path | None) -> int:
    if os.getenv("TEST_MOCK_LLM") == "true":
        print("BLOCKED: TEST_MOCK_LLM=true. Hasil mock tidak boleh dilaporkan sebagai akurasi.")
        return EXIT_BLOCKED
    if not data_dir.is_dir():
        print(f"BLOCKED: folder data tidak ada: {data_dir}")
        return EXIT_BLOCKED
    cases = load_cases(data_dir)
    if not cases:
        print(f"BLOCKED: tidak ada berkas *.json di {data_dir}")
        return EXIT_BLOCKED

    from app.services import llm_client
    from app.services.ai.accuracy import summarize
    from app.services.evaluator_service import EvaluationFailedError, evaluate_submission

    health = await llm_client.check_health()
    if health["provider"] == "mock" or not health["ready"]:
        print(f"BLOCKED: model tidak tersedia ({health['provider']} / {health['model']}): {health['message']}")
        return EXIT_BLOCKED

    pairs: list[tuple[float, float]] = []
    failed: list[str] = []
    prompt_version = None
    for case in cases:
        try:
            result = await evaluate_submission(
                case.get("title", case["_file"]),
                case.get("instructions", ""),
                float(case.get("maxScore", 100)),
                case["criteria"],
                case["answer"],
            )
        except EvaluationFailedError as exc:
            failed.append(f"{case['_file']}: {exc}")
            continue
        prompt_version = result["evaluatorConfig"]["promptVersion"]
        pairs.append((float(result["response"]["suggestedTotalScore"]), float(case["humanTotal"])))

    report = {
        "provider": health["provider"],
        "model": health["model"],
        "promptVersion": prompt_version,
        "casesTotal": len(cases),
        "casesFailed": failed,
        "metrics": summarize(pairs) if pairs else None,
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if out:
        out.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return 0 if pairs else EXIT_BLOCKED


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, default=Path("../../data-uji"))
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    raise SystemExit(asyncio.run(run(args.data_dir, args.out)))
