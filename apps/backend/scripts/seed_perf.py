"""Synthetic data for performance measurements: one lecturer, 3 classes, 240 students, 6 tasks, ~220 submissions.

Every name, email and answer is generated: no real student data. Runs only against a database whose
name contains ``perf`` (or ``test``), so it can never fill a production database by mistake::

    DATABASE_URL=postgresql://.../ai_assessment_perf python scripts/seed_perf.py

Accounts: ``dosen.perf@example.com`` / ``PerfDosen@123``; students ``mhs.perf.<n>@example.com`` / ``PerfMhs@123``.
"""

from __future__ import annotations

import os
import random
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database import SessionLocal, engine  # noqa: E402
from app.models.enums import AssignmentStatus, ClassRole, Role, SubmissionType  # noqa: E402
from app.models.models import (  # noqa: E402
    Assignment,
    Class,
    Enrollment,
    EvaluationRun,
    GradeRevision,
    Rubric,
    RubricCriterion,
    Submission,
    SubmissionVersion,
    User,
)
from app.security.passwords import hash_password  # noqa: E402

CLASSES = 3
STUDENTS_PER_CLASS = 80
TASKS_PER_CLASS = 2
SUBMIT_RATE = 0.46  # ~220 submissions out of 480 (student, task) pairs
WORDS = [
    "normalisasi",
    "tabel",
    "relasi",
    "kunci",
    "primer",
    "ketergantungan",
    "fungsional",
    "redundansi",
    "anomali",
    "query",
    "indeks",
    "transaksi",
    "konsistensi",
    "denormalisasi",
    "skema",
    "atribut",
    "entitas",
    "basis",
    "data",
    "contoh",
    "kesimpulan",
]


def _answer(rng: random.Random) -> str:
    return " ".join(rng.choice(WORDS) for _ in range(rng.randint(250, 450)))


def main() -> None:
    db_name = engine.url.database or ""
    if "perf" not in db_name and "test" not in db_name and os.environ.get("ALLOW_PERF_SEED") != "1":
        raise SystemExit(f"Menolak mengisi database '{db_name}': nama harus memuat 'perf' atau 'test'.")

    rng = random.Random(20261213)
    db = SessionLocal()
    if db.query(User).filter(User.email == "dosen.perf@example.com").first():
        print("Data perf sudah ada; tidak ada yang diubah.")
        return

    now = datetime.now(UTC)
    student_hash = hash_password("PerfMhs@123")
    dosen = User(
        name="Dosen Perf", email="dosen.perf@example.com", passwordHash=hash_password("PerfDosen@123"), role=Role.DOSEN
    )
    db.add(dosen)
    db.flush()

    submissions = 0
    for c in range(CLASSES):
        cls = Class(
            name=f"Basis Data {chr(65 + c)}", subject="Basis Data", enrollmentKey=f"PERF{c:04d}", dosenId=dosen.id
        )
        db.add(cls)
        db.flush()
        rubric = Rubric(title=f"Rubrik Esai {c + 1}", classId=cls.id, createdById=dosen.id)
        db.add(rubric)
        db.flush()
        criteria = [
            RubricCriterion(
                label=f"Kriteria {k + 1}", maxScore=10.0, weight=w, position=k, rubricId=rubric.id, answerKey="kunci"
            )
            for k, w in enumerate((30.0, 40.0, 30.0))
        ]
        db.add_all(criteria)
        students = [
            User(
                name=f"Mahasiswa {c}-{i:03d}",
                email=f"mhs.perf.{c}.{i}@example.com",
                passwordHash=student_hash,
                role=Role.MAHASISWA,
            )
            for i in range(STUDENTS_PER_CLASS)
        ]
        db.add_all(students)
        db.flush()
        db.add_all(Enrollment(classId=cls.id, mahasiswaId=s.id, role=ClassRole.STUDENT) for s in students)
        for t in range(TASKS_PER_CLASS):
            task = Assignment(
                title=f"Esai {t + 1} kelas {chr(65 + c)}",
                instructions="Jelaskan normalisasi basis data dengan contoh.",
                submissionType=SubmissionType.ANY,
                dueDate=now + timedelta(days=7 - 10 * t),
                status=AssignmentStatus.PUBLISHED,
                classId=cls.id,
                rubricId=rubric.id,
            )
            db.add(task)
            db.flush()
            for s in students:
                if rng.random() > SUBMIT_RATE:
                    continue
                submitted = now - timedelta(minutes=rng.randint(10, 20_000))  # distinct times, like real hand-ins
                sub = Submission(assignmentId=task.id, mahasiswaId=s.id, createdAt=submitted)
                db.add(sub)
                db.flush()
                versions = []
                for v in range(rng.choice((1, 1, 1, 2))):
                    ver = SubmissionVersion(
                        submissionId=sub.id,
                        versionNumber=v + 1,
                        type=SubmissionType.TEXT,
                        content=_answer(rng),
                        submittedAt=submitted + timedelta(minutes=30 * v),
                    )
                    db.add(ver)
                    versions.append(ver)
                db.flush()
                sub.activeVersionId = versions[-1].id
                submissions += 1
                roll = rng.random()
                if roll < 0.7:  # AI draft exists
                    per = [
                        {
                            "criterionId": cr.id,
                            "score": rng.randint(4, 10),
                            "confidence": "medium",
                            "reasoning": "r",
                            "feedback": "f",
                        }
                        for cr in criteria
                    ]
                    run = EvaluationRun(
                        submissionId=sub.id,
                        versionId=versions[-1].id,
                        rawModelOutput={"perCriterion": per},
                        perCriterionScore=per,
                        suggestedTotalScore=float(sum(p["score"] for p in per)) * 10 / 3,
                        suggestedFeedback="Draf umpan balik sintetis.",
                        createdAt=submitted + timedelta(hours=1),
                    )
                    db.add(run)
                    db.flush()
                    if roll < 0.35:  # released by the lecturer
                        final = [
                            {
                                "criterionId": p["criterionId"],
                                "aiScore": p["score"],
                                "finalScore": p["score"],
                                "decision": "accepted",
                            }
                            for p in per
                        ]
                        grade = GradeRevision(
                            submissionId=sub.id,
                            versionId=versions[-1].id,
                            status="RELEASED",
                            finalScore=run.suggestedTotalScore,
                            finalFeedback="Nilai sintetis.",
                            isAIAssisted=True,
                            gradedById=dosen.id,
                            evaluationRunId=run.id,
                            perCriterionFinal=final,
                            createdAt=submitted + timedelta(hours=2),
                        )
                        db.add(grade)
                        db.flush()
                        sub.releasedGradeId = grade.id
    db.commit()
    print(
        f"Selesai: {CLASSES} kelas, {CLASSES * STUDENTS_PER_CLASS} mahasiswa, {CLASSES * TASKS_PER_CLASS} tugas, {submissions} submission."
    )


if __name__ == "__main__":
    main()
