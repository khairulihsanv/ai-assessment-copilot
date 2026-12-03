"""Production readiness: probes, graceful shutdown of AI drafts, storage adapter, logging."""

import asyncio
import io
import json
import logging
import uuid
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.enums import JobStatus, JobType
from app.models.models import Job
from app.services import grading_jobs
from app.services.storage_service import S3Storage, StorageService


@pytest.fixture
def client():
    return TestClient(app)


# ---------------------------------------------------------------------------
# Probes
# ---------------------------------------------------------------------------


def test_health_is_a_plain_liveness_probe(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_ready_checks_database_and_migrations_without_leaking_details(client):
    from app.routers import health

    health._ai_cache.clear()
    response = client.get("/ready")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["checks"]["database"] == "ok"
    assert body["checks"]["migrations"] == "ok"  # the test database is migrated to head
    assert body["status"] in ("ready", "degraded")
    # Only coarse states: no hosts, versions, error text or configuration.
    raw = response.text.lower()
    for leak in ("postgres", "http", "version", "ollama", "groq", "error", "exception"):
        assert leak not in raw
    # The old path still answers the same way.
    assert client.get("/health/ready").json()["checks"] == body["checks"]


def test_ready_reports_an_outdated_schema_as_unavailable(client, monkeypatch):
    from app.routers import health

    monkeypatch.setattr(health, "_migration_heads", lambda: frozenset({"a-newer-revision"}))
    response = client.get("/ready")
    assert response.status_code == 503
    assert response.json() == {
        "status": "unavailable",
        "checks": {**response.json()["checks"], "migrations": "outdated"},
    }


def test_ready_stays_up_when_only_the_ai_model_is_unavailable(client, monkeypatch):
    from app.routers import health

    async def model_down():
        return {"ready": False}

    health._ai_cache.clear()
    monkeypatch.setattr(health, "check_health", model_down)
    response = client.get("/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "degraded"
    assert response.json()["checks"]["ai"] == "unavailable"
    health._ai_cache.clear()


# ---------------------------------------------------------------------------
# AI draft jobs across shutdown and restart
# ---------------------------------------------------------------------------


def _latest_job(db_session, submission_id):
    db_session.expire_all()
    return (
        db_session.query(Job)
        .filter(Job.type == JobType.EVALUATION, Job.correlationId == submission_id)
        .order_by(Job.createdAt.desc())
        .first()
    )


@pytest.mark.asyncio
async def test_shutdown_marks_running_drafts_failed_with_a_clear_message(db_session):
    submission_id = f"sub-{uuid.uuid4().hex[:8]}"
    started = asyncio.Event()

    async def slow_work(job):
        started.set()
        await asyncio.sleep(60)
        return {}

    job = grading_jobs.start(submission_id, slow_work, user_id="dosen-x")
    await asyncio.wait_for(started.wait(), timeout=5)

    assert await grading_jobs.shutdown() == 1
    assert job.state == "failed"
    assert job.error == grading_jobs.SHUTDOWN_MESSAGE

    row = _latest_job(db_session, submission_id)
    assert row is not None and row.status == JobStatus.FAILED and row.errorCode == "SHUTDOWN"
    assert row.userId == "dosen-x" and row.finishedAt is not None

    # After a restart the in-memory job is gone; the lecturer is told once what happened.
    grading_jobs.forget(submission_id)
    assert grading_jobs.take_interrupted_message(submission_id) == grading_jobs.SHUTDOWN_MESSAGE
    assert grading_jobs.take_interrupted_message(submission_id) is None


@pytest.mark.asyncio
async def test_finished_draft_is_recorded_as_succeeded(db_session):
    submission_id = f"sub-{uuid.uuid4().hex[:8]}"

    async def quick_work(job):
        return {"ok": True}

    job = grading_jobs.start(submission_id, quick_work)
    await job.task
    assert job.state == "done"
    assert _latest_job(db_session, submission_id).status == JobStatus.SUCCEEDED
    assert grading_jobs.take_interrupted_message(submission_id) is None


def test_startup_marks_drafts_left_running_by_a_crash_as_failed(db_session):
    submission_id = f"sub-{uuid.uuid4().hex[:8]}"
    db_session.add(
        Job(
            type=JobType.EVALUATION,
            status=JobStatus.RUNNING,
            idempotencyKey=uuid.uuid4().hex,
            correlationId=submission_id,
            userId="dosen-y",
            payload={"submissionId": submission_id},
            startedAt=datetime.now(UTC),
        )
    )
    db_session.commit()

    assert grading_jobs.recover_interrupted() >= 1
    row = _latest_job(db_session, submission_id)
    assert row.status == JobStatus.FAILED and row.errorCode == "RESTART"
    assert grading_jobs.take_interrupted_message(submission_id) == grading_jobs.RESTART_MESSAGE


# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------


class _FakeS3:
    class NoSuchKey(Exception):
        response = {"Error": {"Code": "NoSuchKey"}}

    def __init__(self):
        self.objects: dict[tuple[str, str], bytes] = {}

    def put_object(self, Bucket, Key, Body):
        self.objects[(Bucket, Key)] = Body

    def get_object(self, Bucket, Key):
        if (Bucket, Key) not in self.objects:
            raise self.NoSuchKey()
        return {"Body": io.BytesIO(self.objects[(Bucket, Key)])}

    def delete_object(self, Bucket, Key):
        self.objects.pop((Bucket, Key), None)


def test_s3_storage_round_trip_with_prefix_and_safe_keys():
    fake = _FakeS3()
    store = S3Storage("dexa-files", fake, prefix="prod/")

    key = store.save_sync("jawaban.pdf", b"%PDF data")
    assert key.endswith(".pdf") and "/" not in key
    assert ("dexa-files", f"prod/{key}") in fake.objects
    assert store.get_sync(key) == b"%PDF data"
    # A key with a path cannot escape the prefix.
    assert store.get_sync(f"../../{key}") == b"%PDF data"

    store.delete_sync(key)
    with pytest.raises(FileNotFoundError):
        store.get_sync(key)


def test_s3_storage_needs_a_bucket():
    with pytest.raises(RuntimeError):
        S3Storage("", _FakeS3())


def test_local_storage_is_the_default(tmp_path):
    from app.config import settings
    from app.services import storage_service

    assert settings.STORAGE_BACKEND == "local"
    assert isinstance(storage_service.storage, StorageService)
    store = StorageService(str(tmp_path))
    key = store.save_sync("a.txt", b"x")
    assert store.get_sync(key) == b"x"


# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------


def test_json_log_lines_carry_request_fields_but_no_body():
    from app.logging_config import JsonFormatter

    record = logging.makeLogRecord(
        {"name": "dexa.request", "levelname": "INFO", "msg": "%s %s %s", "args": ("POST", "/x", 201)}
    )
    record.request_id = "abc123"
    record.duration_ms = 12.5
    line = json.loads(JsonFormatter().format(record))
    assert line["message"] == "POST /x 201"
    assert line["request_id"] == "abc123" and line["duration_ms"] == 12.5
    assert line["level"] == "INFO" and "ts" in line


def test_every_response_has_a_request_id(client, caplog):
    # conftest runs Alembic in this process, and its fileConfig() disables loggers created
    # before it (in production migrations run in a separate process, see docker-entrypoint.sh).
    logging.getLogger("dexa.request").disabled = False
    with caplog.at_level(logging.INFO, logger="dexa.request"):
        response = client.get("/auth/me", headers={"X-Request-ID": "trace-1"})
    assert response.headers["x-request-id"] == "trace-1"
    entries = [r for r in caplog.records if r.name == "dexa.request"]
    assert entries and entries[-1].status == 401 and entries[-1].path == "/auth/me"
    # Probes are not logged (they run every few seconds).
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="dexa.request"):
        client.get("/health")
    assert not [r for r in caplog.records if r.name == "dexa.request"]
