"""What a lecturer is told about an AI draft the server had to stop.

Draft jobs live in memory (``grading_jobs``), so a restart ends them. On a graceful shutdown the
running jobs are written to the ``jobs`` table as FAILED with ``SERVER_SHUTDOWN``; when the lecturer
reopens the review page, ``take_interrupted`` hands them that message once. A crash that never reaches
the shutdown hook (``kill -9``, out of memory, host failure) leaves no record: the page then shows no
job, and the lecturer simply runs the draft again.

Only ids and a fixed message are stored. Student answers never go into this table.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.orm import Session

from app import database
from app.models.enums import JobStatus, JobType
from app.models.models import Job
from app.services.grading_jobs import SHUTDOWN_MESSAGE, GradingJob

logger = logging.getLogger(__name__)

SHUTDOWN_CODE = "SERVER_SHUTDOWN"


def record_interrupted(jobs: Iterable[GradingJob]) -> int:
    """Store the drafts that were stopped by a shutdown. Never raises: shutdown must finish."""
    stored = 0
    try:
        with database.SessionLocal() as db:
            for job in jobs:
                if not job.owner_id:
                    continue
                now = datetime.now(UTC)
                db.add(
                    Job(
                        type=JobType.EVALUATION,
                        status=JobStatus.FAILED,
                        idempotencyKey=f"shutdown:{job.submission_id}:{uuid.uuid4().hex}",
                        correlationId=job.submission_id,
                        userId=job.owner_id,
                        payload={"submissionId": job.submission_id},
                        errorCode=SHUTDOWN_CODE,
                        errorMessage=SHUTDOWN_MESSAGE,
                        startedAt=now,
                        finishedAt=now,
                    )
                )
                stored += 1
            db.commit()
    except Exception:  # noqa: BLE001 - a failing database must not block shutdown
        logger.exception("Could not record AI drafts interrupted by shutdown")
        return 0
    return stored


def take_interrupted(db: Session, submission_id: str, user_id: str) -> str | None:
    """The message for a draft this lecturer lost to a restart, or None. Reported once."""
    job: Any = (
        db.query(Job)
        .filter(
            Job.type == JobType.EVALUATION,
            Job.status == JobStatus.FAILED,
            Job.errorCode == SHUTDOWN_CODE,
            Job.correlationId == submission_id,
            Job.userId == user_id,
            Job.result.is_(None),
        )
        .order_by(Job.createdAt.desc())
        .first()
    )
    if job is None:
        return None
    # Everything stopped for this submission is reported by this one answer.
    db.query(Job).filter(
        Job.type == JobType.EVALUATION,
        Job.errorCode == SHUTDOWN_CODE,
        Job.correlationId == submission_id,
        Job.userId == user_id,
        Job.result.is_(None),
    ).update({Job.result: {"reported": True}}, synchronize_session=False)
    db.commit()
    return str(job.errorMessage or SHUTDOWN_MESSAGE)
