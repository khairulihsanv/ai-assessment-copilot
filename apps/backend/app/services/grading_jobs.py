"""AI drafts as in-process background jobs.

Local models can take many minutes on a CPU, so a draft must outlive the browser
request that started it: the lecturer may close the page and come back. There is at
most one running job per submission, and the model works on one job at a time.

State lives in this process, so the backend must run with a single worker. Each run is
also recorded in the ``jobs`` table, so a draft cut short by a shutdown or a crash is
reported to the lecturer as failed (with the reason) instead of silently vanishing:
``shutdown()`` marks running drafts failed when the server stops, ``recover_interrupted()``
marks leftovers failed when it starts again.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from app import database
from app.models.enums import JobStatus, JobType
from app.models.models import Job
from app.services.evaluator_service import EvaluationFailedError
from app.services.llm_client import llm_progress

logger = logging.getLogger(__name__)

CANCELLED_MESSAGE = "Dibatalkan oleh dosen. Draf AI tidak disimpan."
SHUTDOWN_MESSAGE = (
    "Server backend dihentikan saat draf AI sedang disusun, jadi draf ini tidak selesai. "
    "Jalankan ulang draf AI."
)
RESTART_MESSAGE = (
    "Server backend dimulai ulang saat draf AI sedang disusun, jadi draf ini tidak selesai. "
    "Jalankan ulang draf AI."
)
INTERRUPTED_CODES = ("SHUTDOWN", "RESTART")
SHUTDOWN_GRACE_SECONDS = 10.0
QUEUED_MESSAGE = "Menunggu giliran, model sedang mengerjakan jawaban lain…"
WRITING_MESSAGE = "Model menulis draf penilaian…"
TOTAL_STEPS = 4
WRITING_STEP = 3
WRITING_PROGRESS_START = 40
WRITING_PROGRESS_SPAN = 45
FINISHED_JOB_TTL_SECONDS = 3600.0


@dataclass
class GradingJob:
    submission_id: str
    expected_tokens: int = 0
    state: str = "queued"  # queued | running | done | failed | cancelled
    step: int = 1
    message: str = QUEUED_MESSAGE
    progress: int = 10
    tokens: int = 0
    error: str | None = None
    result: dict[str, Any] | None = None
    started_at: float = field(default_factory=time.monotonic)
    finished_at: float | None = None
    task: asyncio.Task | None = None
    # Every step reached, so a stream that connects late can still show them in order.
    history: list[dict[str, Any]] = field(default_factory=list)
    writing_message: str = WRITING_MESSAGE
    user_id: str = ""
    record_id: str | None = None
    shutting_down: bool = False

    @property
    def is_running(self) -> bool:
        return self.state in ("queued", "running")

    def set_step(self, step: int, message: str, progress: int) -> None:
        self.step, self.message, self.progress = step, message, progress
        self.history.append(self.snapshot())

    def note(self, message: str) -> None:
        """A status line from inside the writing step (e.g. which reading pass of a long answer)."""
        self.writing_message = message
        self.message = message
        self.history.append(self.snapshot())

    def report_tokens(self, tokens: int) -> None:
        self.tokens = tokens
        if self.step == WRITING_STEP:
            self.message = self.writing_message
            share = min(1.0, tokens / self.expected_tokens) if self.expected_tokens else 0.0
            self.progress = WRITING_PROGRESS_START + int(WRITING_PROGRESS_SPAN * share)

    def snapshot(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "step": self.step,
            "totalSteps": TOTAL_STEPS,
            "message": self.message,
            "progress": self.progress,
            "tokens": self.tokens,
            "elapsedSeconds": int(time.monotonic() - self.started_at),
        }


_jobs: dict[str, GradingJob] = {}
_gates: dict[asyncio.AbstractEventLoop, asyncio.Semaphore] = {}


def _gate() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    for known in [k for k in _gates if k.is_closed()]:
        del _gates[known]
    return _gates.setdefault(loop, asyncio.Semaphore(1))


def _evict_finished() -> None:
    now = time.monotonic()
    for sub_id, job in list(_jobs.items()):
        if job.finished_at is not None and now - job.finished_at > FINISHED_JOB_TTL_SECONDS:
            del _jobs[sub_id]


# ---------------------------------------------------------------------------
# Job records (jobs table). A failure to write them never stops a draft.
# ---------------------------------------------------------------------------


def _record_start(job: GradingJob) -> None:
    try:
        with database.SessionLocal() as db:
            row = Job(
                type=JobType.EVALUATION,
                status=JobStatus.RUNNING,
                idempotencyKey=uuid.uuid4().hex,
                correlationId=job.submission_id,
                userId=job.user_id,
                payload={"submissionId": job.submission_id},
                startedAt=datetime.now(UTC),
            )
            db.add(row)
            db.commit()
            job.record_id = row.id
    except Exception:
        logger.warning("Could not record the start of the AI draft job", exc_info=True)


def _record_finish(job: GradingJob, code: str | None) -> None:
    if job.record_id is None:
        return
    status = {"done": JobStatus.SUCCEEDED, "cancelled": JobStatus.CANCELLED}.get(job.state, JobStatus.FAILED)
    try:
        with database.SessionLocal() as db:
            row = db.get(Job, job.record_id)
            if row is not None:
                row.status = status
                row.errorCode = code
                row.errorMessage = job.error
                row.finishedAt = datetime.now(UTC)
                db.commit()
    except Exception:
        logger.warning("Could not record the end of the AI draft job", exc_info=True)


def recover_interrupted() -> int:
    """At startup: drafts still marked running were cut off by a crash or restart."""
    try:
        with database.SessionLocal() as db:
            rows = (
                db.query(Job)
                .filter(Job.type == JobType.EVALUATION, Job.status.in_([JobStatus.RUNNING, JobStatus.QUEUED]))
                .all()
            )
            for row in rows:
                row.status = JobStatus.FAILED
                row.errorCode = "RESTART"
                row.errorMessage = RESTART_MESSAGE
                row.finishedAt = datetime.now(UTC)
            db.commit()
            if rows:
                logger.warning("Marked %d interrupted AI draft job(s) as failed", len(rows))
            return len(rows)
    except Exception:
        logger.warning("Could not check for interrupted AI draft jobs", exc_info=True)
        return 0


def take_interrupted_message(submission_id: str) -> str | None:
    """The reason the latest draft of this submission was cut off, reported only once."""
    try:
        with database.SessionLocal() as db:
            row = (
                db.query(Job)
                .filter(Job.type == JobType.EVALUATION, Job.correlationId == submission_id)
                .order_by(Job.createdAt.desc())
                .first()
            )
            if row is None or row.status != JobStatus.FAILED or row.errorCode not in INTERRUPTED_CODES:
                return None
            if (row.progress or {}).get("reported"):
                return None
            row.progress = {**(row.progress or {}), "reported": True}
            db.commit()
            return row.errorMessage
    except Exception:
        logger.warning("Could not read the AI draft job record", exc_info=True)
        return None


# ---------------------------------------------------------------------------
# Running jobs
# ---------------------------------------------------------------------------


async def _run(job: GradingJob, work: Callable[[GradingJob], Awaitable[dict[str, Any]]]) -> None:
    code: str | None = None
    # One small insert/update each: done inline, so the record never outlives the event loop
    # (a thread hand-off could still be pending when the loop closes at shutdown).
    _record_start(job)
    try:
        async with _gate():
            job.state = "running"
            job.set_step(1, "Menyiapkan rubrik dan jawaban mahasiswa…", 10)
            llm_progress.set(job.report_tokens)
            job.result = await work(job)
        job.state = "done"
    except asyncio.CancelledError:
        if job.shutting_down:
            job.state, job.error, code = "failed", SHUTDOWN_MESSAGE, "SHUTDOWN"
        else:
            job.state, job.error, code = "cancelled", CANCELLED_MESSAGE, "CANCELLED"
    except EvaluationFailedError as exc:
        job.state, job.error, code = "failed", str(exc), "MODEL"
    except Exception:
        logger.exception("AI draft job failed for submission %s", job.submission_id)
        job.state, job.error, code = "failed", "Terjadi kesalahan saat menyusun draf AI.", "INTERNAL"
    finally:
        job.finished_at = time.monotonic()
        _record_finish(job, code)


async def shutdown() -> int:
    """Stop running drafts as failed (with the reason) when the server shuts down."""
    tasks: list[asyncio.Task] = []
    for job in _jobs.values():
        if job.is_running and job.task is not None:
            job.shutting_down = True
            job.task.cancel()
            tasks.append(job.task)
    if tasks:
        logger.warning("Stopping %d running AI draft job(s) for shutdown", len(tasks))
        await asyncio.wait(tasks, timeout=SHUTDOWN_GRACE_SECONDS)
    return len(tasks)


def start(
    submission_id: str,
    work: Callable[[GradingJob], Awaitable[dict[str, Any]]],
    expected_tokens: int = 0,
    user_id: str = "",
) -> GradingJob:
    """Return the submission's running job, or start a new one."""
    _evict_finished()
    existing = _jobs.get(submission_id)
    if existing is not None and existing.is_running:
        return existing
    job = GradingJob(submission_id=submission_id, expected_tokens=expected_tokens, user_id=user_id)
    # Runs in its own task, so it does not stop when the request that started it ends.
    job.task = asyncio.create_task(_run(job, work))
    _jobs[submission_id] = job
    return job


def get(submission_id: str) -> GradingJob | None:
    return _jobs.get(submission_id)


def forget(submission_id: str) -> None:
    _jobs.pop(submission_id, None)


def cancel(submission_id: str) -> bool:
    job = _jobs.get(submission_id)
    if job is None or not job.is_running or job.task is None:
        return False
    job.task.cancel()
    return True
