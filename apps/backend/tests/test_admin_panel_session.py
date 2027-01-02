"""Tests for admin observability API, telemetry ingestion, user CRUD, and safety guards."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest

from app.cli import create_admin
from app.models.enums import Role
from app.models.models import (
    ActivityLog,
    Class,
    ErrorEvent,
    HttpMetricHourly,
    User,
    utc_now,
)
from app.services.observability import metrics_aggregator, record_activity, record_error

ADMIN_PASSWORD = "AdminPassword123!"


@pytest.fixture(autouse=True)
def clean_observability_tables(db_session):
    def wipe():
        db_session.rollback()
        db_session.query(ErrorEvent).delete()
        db_session.query(ActivityLog).delete()
        db_session.query(HttpMetricHourly).delete()
        db_session.commit()
        metrics_aggregator.flush()
        db_session.query(HttpMetricHourly).delete()
        db_session.commit()

    wipe()
    yield
    wipe()


def _create_admin_headers(client):
    email = f"admin-{uuid.uuid4().hex[:8]}@kampus.test"
    admin_id = create_admin(email, "Admin Utama", ADMIN_PASSWORD)
    res = client.post("/auth/login", json={"email": email, "password": ADMIN_PASSWORD})
    assert res.status_code == 200, res.text
    return admin_id, email, {"Authorization": f"Bearer {res.json()['access_token']}"}


def _register_user(client, role: str):
    email = f"{role.lower()}-{uuid.uuid4().hex[:8]}@kampus.test"
    password = "Password123!"
    res = client.post(
        "/auth/register",
        json={"name": f"Akun {role}", "email": email, "password": password, "role": role},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    return body["user"]["id"], email, password, {"Authorization": f"Bearer {body['access_token']}"}


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/admin/overview"),
        ("GET", "/admin/errors"),
        ("GET", "/admin/activity"),
        ("GET", "/admin/traffic"),
        ("GET", "/admin/users"),
        ("GET", "/admin/jobs"),
    ],
)
def test_admin_endpoints_enforce_role(client, method, path):
    unauth = client.request(method, path)
    assert unauth.status_code == 401

    _, _, _, dosen_headers = _register_user(client, "DOSEN")
    assert client.request(method, path, headers=dosen_headers).status_code == 403

    _, _, _, mhs_headers = _register_user(client, "MAHASISWA")
    assert client.request(method, path, headers=mhs_headers).status_code == 403

    _, _, admin_headers = _create_admin_headers(client)
    assert client.request(method, path, headers=admin_headers).status_code == 200


def test_user_crud_and_safety_guards(client, db_session):
    admin_id, admin_email, admin_headers = _create_admin_headers(client)

    # Admin password minimum 12 chars
    bad_admin = client.post(
        "/admin/users",
        headers=admin_headers,
        json={
            "name": "Admin Kedua",
            "email": f"adm2-{uuid.uuid4().hex[:6]}@kampus.test",
            "password": "short",
            "role": "ADMIN",
        },
    )
    assert bad_admin.status_code == 422 or bad_admin.status_code == 400

    bad_admin_len = client.post(
        "/admin/users",
        headers=admin_headers,
        json={
            "name": "Admin Kedua",
            "email": f"adm2-{uuid.uuid4().hex[:6]}@kampus.test",
            "password": "Password1!",
            "role": "ADMIN",
        },
    )
    assert bad_admin_len.status_code == 400

    # Create a DOSEN user
    dosen_email = f"dosen-crud-{uuid.uuid4().hex[:6]}@kampus.test"
    created = client.post(
        "/admin/users",
        headers=admin_headers,
        json={
            "name": "Dosen CRUD",
            "email": dosen_email,
            "password": "Password123!",
            "role": "DOSEN",
            "isActive": True,
        },
    )
    assert created.status_code == 201, created.text
    dosen_id = created.json()["id"]

    # Duplicate email -> 409
    dup = client.post(
        "/admin/users",
        headers=admin_headers,
        json={
            "name": "Dup",
            "email": dosen_email,
            "password": "Password123!",
            "role": "MAHASISWA",
        },
    )
    assert dup.status_code == 409

    # List with search & role filter
    listed = client.get(f"/admin/users?search={dosen_email}&role=DOSEN", headers=admin_headers)
    assert listed.status_code == 200
    body = listed.json()
    assert body["total"] == 1
    assert body["items"][0]["id"] == dosen_id
    assert body["summary"]["admin"] >= 1

    # Dosen logs in, gets token
    dosen_login = client.post("/auth/login", json={"email": dosen_email, "password": "Password123!"})
    assert dosen_login.status_code == 200
    dosen_headers = {"Authorization": f"Bearer {dosen_login.json()['access_token']}"}
    assert client.get("/auth/me", headers=dosen_headers).status_code == 200

    # Admin creates a class under Dosen -> deletion should be blocked without force=true
    cls = Class(name="Kelas Uji Admin", enrollmentKey=f"K{uuid.uuid4().hex[:7].upper()}", dosenId=dosen_id)
    db_session.add(cls)
    db_session.commit()

    blocked_delete = client.delete(f"/admin/users/{dosen_id}", headers=admin_headers)
    assert blocked_delete.status_code == 409
    assert blocked_delete.json()["dependencies"]["ownedClasses"] == 1

    # Cannot disable/demote/delete self
    assert client.patch(f"/admin/users/{admin_id}", headers=admin_headers, json={"isActive": False}).status_code == 400
    assert client.patch(f"/admin/users/{admin_id}", headers=admin_headers, json={"role": "DOSEN"}).status_code == 400
    assert client.delete(f"/admin/users/{admin_id}", headers=admin_headers).status_code == 400

    # Deactivating user invalidates active token and blocks login
    deact = client.patch(
        f"/admin/users/{dosen_id}",
        headers=admin_headers,
        json={"name": "Dosen Nonaktif", "isActive": False},
    )
    assert deact.status_code == 200
    assert deact.json()["isActive"] is False
    assert client.get("/auth/me", headers=dosen_headers).status_code == 401
    assert client.post("/auth/login", json={"email": dosen_email, "password": "Password123!"}).status_code == 403

    # Reactivate + reset password revokes previous token
    react = client.patch(f"/admin/users/{dosen_id}", headers=admin_headers, json={"isActive": True})
    assert react.status_code == 200
    relogin = client.post("/auth/login", json={"email": dosen_email, "password": "Password123!"})
    assert relogin.status_code == 200
    old_token_headers = {"Authorization": f"Bearer {relogin.json()['access_token']}"}

    reset = client.post(
        f"/admin/users/{dosen_id}/reset-password",
        headers=admin_headers,
        json={"newPassword": "NewPassword999!"},
    )
    assert reset.status_code == 200
    assert client.get("/auth/me", headers=old_token_headers).status_code == 401
    assert client.post("/auth/login", json={"email": dosen_email, "password": "Password123!"}).status_code == 401
    new_login = client.post("/auth/login", json={"email": dosen_email, "password": "NewPassword999!"})
    assert new_login.status_code == 200
    new_headers = {"Authorization": f"Bearer {new_login.json()['access_token']}"}

    # Force logout revokes active token
    fl = client.post(f"/admin/users/{dosen_id}/force-logout", headers=admin_headers)
    assert fl.status_code == 200
    assert client.get("/auth/me", headers=new_headers).status_code == 401

    # Delete with force=true succeeds
    deleted = client.delete(f"/admin/users/{dosen_id}?force=true", headers=admin_headers)
    assert deleted.status_code == 200
    assert deleted.json()["deletedId"] == dosen_id

    # Guard last active admin check via DB state
    # Ensure no other active admin interferes in this test by checking created admin email exists
    assert db_session.query(User).filter(User.email == admin_email, User.role == Role.ADMIN).first() is not None


def test_telemetry_error_dedup_correlation_and_resolution(client):
    _, _, admin_headers = _create_admin_headers(client)
    req_id = "req-corr-12345678"

    # Seed correlated activity + backend error with the same requestId
    record_activity(
        action="CLASS_CREATE",
        actor_name="Dosen Uji",
        actor_role="DOSEN",
        target_type="CLASS",
        target_id="cls-1",
        request_id=req_id,
    )
    be_err_id = record_error(
        source="BACKEND",
        severity="CRITICAL",
        request_id=req_id,
        method="POST",
        route="/classes",
        http_status=500,
        error_type="RuntimeError",
        message="Database timeout",
        stack_trace="Traceback: line 1",
    )
    assert be_err_id is not None

    # FE error with same requestId, sent twice to verify deduplication
    payload = {
        "source": "FRONTEND_CLIENT",
        "severity": "ERROR",
        "requestId": req_id,
        "route": "/classes",
        "httpStatus": 500,
        "errorType": "FetchError",
        "message": "Gagal menyimpan kelas Authorization: Bearer super-secret-token",
        "meta": {"component": "app/error.tsx", "password": "drop-me"},
    }
    r1 = client.post("/telemetry/client-error", json=payload)
    r2 = client.post("/telemetry/client-error", json=payload)
    assert r1.status_code == 201
    assert r2.status_code == 201
    assert r1.json()["id"] == r2.json()["id"]
    fe_err_id = r1.json()["id"]

    # List errors filtered by source
    fe_list = client.get("/admin/errors?source=FRONTEND_CLIENT", headers=admin_headers)
    assert fe_list.status_code == 200
    assert fe_list.json()["total"] == 1
    item = fe_list.json()["items"][0]
    assert item["occurrences"] == 2
    assert "super-secret-token" not in (item["message"] or "")
    assert "password" not in (item["meta"] or {})

    # Correlation detail returns paired BE error and activity
    detail = client.get(f"/admin/errors/{fe_err_id}", headers=admin_headers)
    assert detail.status_code == 200
    d_body = detail.json()
    assert len(d_body["correlatedErrors"]) == 1
    assert d_body["correlatedErrors"][0]["id"] == be_err_id
    assert len(d_body["correlatedActivities"]) == 1
    assert d_body["correlatedActivities"][0]["action"] == "CLASS_CREATE"

    # Resolve error and confirm audit log
    resolved = client.patch(
        f"/admin/errors/{fe_err_id}",
        headers=admin_headers,
        json={"status": "RESOLVED"},
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "RESOLVED"
    assert resolved.json()["resolvedAt"] is not None

    acts = client.get("/admin/activity?action=ADMIN_ERROR_STATUS_UPDATE", headers=admin_headers)
    assert acts.status_code == 200
    assert acts.json()["total"] == 1


def test_overview_traffic_jobs_and_prune(client, db_session):
    _, _, admin_headers = _create_admin_headers(client)
    _, _, _, dosen_headers = _register_user(client, "DOSEN")

    # Trigger real activity
    cls_res = client.post(
        "/classes",
        headers=dosen_headers,
        json={"name": "Kelas Analitik", "subject": "Algoritma"},
    )
    assert cls_res.status_code == 201

    # Overview reflects KPIs & flushed metrics
    ov = client.get("/admin/overview", headers=admin_headers)
    assert ov.status_code == 200
    ov_body = ov.json()
    assert ov_body["kpis"]["totalClasses"] >= 1
    assert ov_body["kpis"]["requestsLast24h"] >= 1
    assert len(ov_body["recentActivities"]) >= 1

    # Traffic analytics returns daily activity, funnel, hourly metrics, top routes
    tr = client.get("/admin/traffic?days=7", headers=admin_headers)
    assert tr.status_code == 200
    tr_body = tr.json()
    assert len(tr_body["dailyActivity"]) == 7
    assert tr_body["funnel"]["activeClasses"] >= 1
    assert len(tr_body["topRoutes"]) >= 1

    # Jobs endpoint responds cleanly
    jobs = client.get("/admin/jobs", headers=admin_headers)
    assert jobs.status_code == 200
    assert "jobs" in jobs.json()
    assert "evaluationRuns" in jobs.json()

    # Seed old records and prune them
    old_ts = utc_now() - timedelta(days=90)
    db_session.add(
        ActivityLog(action="OLD_EVENT", status="SUCCESS", createdAt=old_ts),
    )
    db_session.add(
        ErrorEvent(
            fingerprint="oldfp123456",
            source="BACKEND",
            severity="ERROR",
            status="RESOLVED",
            message="Old resolved",
            firstSeenAt=old_ts,
            lastSeenAt=old_ts,
        )
    )
    db_session.commit()

    pruned = client.post("/admin/maintenance/prune", headers=admin_headers, json={"retentionDays": 60})
    assert pruned.status_code == 200
    assert pruned.json()["deleted"]["activityLogs"] >= 1
    assert pruned.json()["deleted"]["errorEvents"] >= 1
