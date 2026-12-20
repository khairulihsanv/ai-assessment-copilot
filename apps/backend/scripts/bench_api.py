"""Time the main read endpoints and count their SQL queries, against data from ``scripts/seed_perf.py``.

In-process (FastAPI TestClient): no network or TLS, so the numbers compare code and queries, not
hosting. Usage::

    DATABASE_URL=postgresql://.../ai_assessment_perf python scripts/bench_api.py [--runs 20] [--json out.json]
"""

from __future__ import annotations

import argparse
import json
import logging
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import event  # noqa: E402

from app.database import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models.models import Assignment, Class, Submission, User  # noqa: E402

QUERIES = {"n": 0}


@event.listens_for(engine, "before_cursor_execute")
def _count(*_args, **_kwargs):
    QUERIES["n"] += 1


def _login(client: TestClient, email: str, password: str) -> dict[str, str]:
    res = client.post("/auth/login", json={"email": email, "password": password})
    res.raise_for_status()
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--json")
    parser.add_argument("--dump", help="write every response body here, to check an optimisation changes no output")
    args = parser.parse_args()

    logging.disable(logging.INFO)
    db = SessionLocal()
    dosen = db.query(User).filter(User.email == "dosen.perf@example.com").one()
    cls = db.query(Class).filter(Class.dosenId == dosen.id).order_by(Class.name).first()
    task = db.query(Assignment).filter(Assignment.classId == cls.id).order_by(Assignment.title).first()
    sub = db.query(Submission).filter(Submission.assignmentId == task.id).first()
    student = db.get(User, sub.mahasiswaId)
    db.close()

    client = TestClient(app)
    lecturer = _login(client, "dosen.perf@example.com", "PerfDosen@123")
    learner = _login(client, student.email, "PerfMhs@123")

    cases = [
        ("dosen", "/dashboard", lecturer),
        ("dosen", "/classes", lecturer),
        ("dosen", f"/classes/{cls.id}", lecturer),
        ("dosen", f"/classes/{cls.id}/assignments", lecturer),
        ("dosen", f"/classes/{cls.id}/assignments/{task.id}", lecturer),
        ("dosen", f"/classes/{cls.id}/assignments/{task.id}/submissions", lecturer),
        ("dosen", "/assignments-overview", lecturer),
        ("dosen", "/grading-hub", lecturer),
        ("dosen", "/analytics", lecturer),
        ("dosen", "/rubrics-hub", lecturer),
        ("dosen", f"/submissions/{sub.id}", lecturer),
        ("mhs", "/dashboard", learner),
        ("mhs", "/grades", learner),
        ("mhs", f"/classes/{cls.id}/assignments/{task.id}", learner),
    ]

    rows = []
    bodies = {}
    for who, path, headers in cases:
        warm = client.get(path, headers=headers)  # warm-up
        warm.raise_for_status()
        bodies[f"{who} {path}"] = warm.json()
        times, sizes = [], 0
        QUERIES["n"] = 0
        for _ in range(args.runs):
            t0 = time.perf_counter()
            res = client.get(path, headers=headers)
            times.append((time.perf_counter() - t0) * 1000)
            res.raise_for_status()
            sizes = len(res.content)
        times.sort()
        row = {
            "who": who,
            "path": path.replace(cls.id, "{class}").replace(task.id, "{task}").replace(sub.id, "{sub}"),
            "p50_ms": round(statistics.median(times), 1),
            "p95_ms": round(times[int(len(times) * 0.95) - 1], 1),
            "queries": QUERIES["n"] // args.runs,
            "bytes": sizes,
        }
        rows.append(row)
        print(
            f"{row['who']:5} {row['path']:55} p50 {row['p50_ms']:7.1f} ms  p95 {row['p95_ms']:7.1f} ms  {row['queries']:4} q  {row['bytes']:8} B"
        )

    if args.dump:
        Path(args.dump).write_text(json.dumps(bodies, indent=1, sort_keys=True))
    if args.json:
        Path(args.json).write_text(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
