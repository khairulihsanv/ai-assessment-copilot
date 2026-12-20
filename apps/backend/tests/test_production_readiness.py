import asyncio
import json
import logging

import pytest

from app.config import settings
from app.database import get_db
from app.main import app
from app.models.enums import JobStatus, JobType
from app.models.models import Job
from app.services import grading_jobs, job_recovery, readiness


def test_health_only_says_the_process_is_alive(client):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "service": "dexa-assessment-fastapi"}


@pytest.mark.parametrize("path", ["/ready", "/health/ready"])
def test_ready_reports_database_migrations_and_ai_without_internal_detail(client, path):
    res = client.get(path)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "ready"
    assert body["database"] == "connected"
    assert body["migrations"] == "current"
    assert body["ai"] in ("ready", "unavailable")
    assert set(body) == {"status", "database", "migrations", "ai"}
    text = res.text.lower()
    for leak in ("postgres", "password", "127.0.0.1", "alembic", "ollama", "http"):
        assert leak not in text


def test_ready_is_503_when_migrations_are_behind(client, monkeypatch):
    monkeypatch.setattr(readiness, "migration_head", lambda: "revisi-yang-belum-dijalankan")
    res = client.get("/ready")
    assert res.status_code == 503
    assert res.json() == {"status": "unavailable", "database": "connected", "migrations": "outdated"}


def test_ready_is_503_without_leaking_the_error_when_the_database_is_down(client):
    class BrokenSession:
        def execute(self, *_args, **_kwargs):
            raise RuntimeError("could not connect to server at 10.1.2.3 password=hunter2")

        def rollback(self):
            pass

        def close(self):
            pass

    app.dependency_overrides[get_db] = lambda: BrokenSession()
    res = client.get("/ready")
    assert res.status_code == 503
    assert res.json() == {"status": "unavailable", "database": "disconnected", "migrations": "unknown"}
    assert "hunter2" not in res.text and "10.1.2.3" not in res.text


def test_ai_being_down_does_not_take_the_api_out_of_service(client, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "groq")
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    res = client.get("/ready")
    assert res.status_code == 200
    assert res.json()["ai"] == "unavailable"


def test_shutdown_marks_running_drafts_failed_and_tells_the_lecturer_once(db_session):
    started = asyncio.Event()

    async def slow_draft(_job):
        started.set()
        await asyncio.sleep(60)
        return {}

    async def scenario():
        job = grading_jobs.start("sub-shutdown-1", slow_draft, owner_id="dosen-shutdown-1")
        await started.wait()
        interrupted = await grading_jobs.interrupt_all(wait_seconds=2)
        return job, interrupted

    job, interrupted = asyncio.run(scenario())
    assert [j.submission_id for j in interrupted] == ["sub-shutdown-1"]
    assert job.state == "failed"
    assert job.error == grading_jobs.SHUTDOWN_MESSAGE
    assert job.is_running is False

    assert job_recovery.record_interrupted(interrupted) == 1
    row = db_session.query(Job).filter(Job.correlationId == "sub-shutdown-1").one()
    assert (row.type, row.status, row.errorCode) == (JobType.EVALUATION, JobStatus.FAILED, "SERVER_SHUTDOWN")
    assert row.payload == {"submissionId": "sub-shutdown-1"}  # ids only, never an answer

    # The lecturer who started it hears about it once; someone else never does.
    assert job_recovery.take_interrupted(db_session, "sub-shutdown-1", "orang-lain") is None
    assert (
        job_recovery.take_interrupted(db_session, "sub-shutdown-1", "dosen-shutdown-1") == grading_jobs.SHUTDOWN_MESSAGE
    )
    assert job_recovery.take_interrupted(db_session, "sub-shutdown-1", "dosen-shutdown-1") is None
    grading_jobs.forget("sub-shutdown-1")


def test_a_lecturer_cancel_is_still_a_cancel_not_a_failure():
    started = asyncio.Event()

    async def slow_draft(_job):
        started.set()
        await asyncio.sleep(60)
        return {}

    async def scenario():
        job = grading_jobs.start("sub-cancel-1", slow_draft, owner_id="dosen-1")
        await started.wait()
        assert grading_jobs.cancel("sub-cancel-1") is True
        await asyncio.wait({job.task}, timeout=2)
        return job

    job = asyncio.run(scenario())
    assert job.state == "cancelled"
    assert job.error is None
    grading_jobs.forget("sub-cancel-1")


def test_request_log_has_route_status_and_id_but_never_the_body(client, caplog):
    secret_answer = "JAWABAN-RAHASIA-MAHASISWA-12345"
    with caplog.at_level(logging.INFO, logger="dexa.request"):
        res = client.post("/auth/login", json={"email": "tidak.ada@dexa.ac.id", "password": secret_answer})
    assert res.status_code in (401, 429)
    request_id = res.headers.get("x-request-id")
    assert request_id

    records = [r for r in caplog.records if r.name == "dexa.request"]
    assert records
    entry = records[-1]
    assert (entry.method, entry.route, entry.status, entry.request_id) == (
        "POST",
        "/auth/login",
        res.status_code,
        request_id,
    )
    assert secret_answer not in caplog.text
    assert "tidak.ada@dexa.ac.id" not in caplog.text


def test_json_log_line_is_valid_json_with_the_request_fields():
    from app.logging_config import JsonFormatter

    record = logging.LogRecord("dexa.request", logging.INFO, __file__, 1, "request", (), None)
    record.request_id, record.method, record.route, record.status, record.duration_ms = "abc", "GET", "/x", 200, 1.5
    line = json.loads(JsonFormatter().format(record))
    assert line["level"] == "INFO" and line["route"] == "/x" and line["status"] == 200


def test_cors_allows_only_the_frontend_origin_and_the_ticket_headers(client):
    origin = settings.CORS_ORIGINS[0]
    ok = client.options(
        "/classes/c/assignments/a/submissions",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization",
        },
    )
    assert ok.status_code == 200
    assert ok.headers["access-control-allow-origin"] == origin

    stranger = client.options(
        "/classes/c/assignments/a/submissions",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in stranger.headers

    odd_header = client.options(
        "/classes/c/assignments/a/submissions",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-anything-else",
        },
    )
    assert odd_header.status_code == 400
