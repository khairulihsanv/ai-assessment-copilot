"""Administrator API: command center overview, error monitor, activity log book, traffic/funnel,
user CRUD & session controls, jobs queue, and log maintenance pruning.

Every route requires Role.ADMIN verified from the database.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.cli import MIN_PASSWORD_LENGTH as ADMIN_MIN_PASSWORD_LENGTH
from app.database import get_db
from app.models.enums import AssignmentStatus, JobStatus, Role
from app.models.models import (
    ActivityLog,
    AIUsage,
    Assignment,
    Class,
    Enrollment,
    ErrorEvent,
    EvaluationRun,
    GradeRevision,
    HttpMetricHourly,
    Job,
    Submission,
    SubmissionPage,
    SubmissionVersion,
    User,
    utc_now,
)
from app.schemas.admin_schemas import (
    AdminCreateUserRequest,
    AdminResetPasswordRequest,
    AdminUpdateUserRequest,
    ErrorStatusUpdateRequest,
    MaintenancePruneRequest,
)
from app.security.dependencies import require_admin
from app.security.passwords import hash_password
from app.services import readiness
from app.services.ai import usage as ai_usage
from app.services.observability import metrics_aggregator, prune_old_records, record_activity

admin_router = APIRouter(prefix="/admin", tags=["admin"])

_FRONTEND_ERROR_SOURCES = ("FRONTEND_CLIENT", "FRONTEND_BFF")
_BACKEND_ERROR_SOURCES = ("BACKEND", "AI_PIPELINE", "OCR_PIPELINE")


def _mask_email(email: str) -> str:
    local, _, domain = (email or "").strip().partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC).isoformat()
    return dt.astimezone(UTC).isoformat()


def _enum_str(value: Any) -> str:
    return str(value.value) if hasattr(value, "value") else str(value)


def _serialize_error(err: ErrorEvent, include_stack: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": err.id,
        "fingerprint": err.fingerprint,
        "source": err.source,
        "severity": err.severity,
        "status": err.status,
        "requestId": err.requestId,
        "method": err.method,
        "route": err.route,
        "httpStatus": err.httpStatus,
        "errorType": err.errorType,
        "message": err.message,
        "userId": err.userId,
        "userRole": err.userRole,
        "meta": err.meta,
        "occurrences": int(err.occurrences or 1),
        "firstSeenAt": _iso(err.firstSeenAt),
        "lastSeenAt": _iso(err.lastSeenAt),
        "resolvedById": err.resolvedById,
        "resolvedAt": _iso(err.resolvedAt),
    }
    if include_stack:
        data["stackTrace"] = err.stackTrace
    return data


def _serialize_activity(entry: ActivityLog) -> dict[str, Any]:
    return {
        "id": entry.id,
        "actorId": entry.actorId,
        "actorName": entry.actorName,
        "actorRole": entry.actorRole,
        "action": entry.action,
        "targetType": entry.targetType,
        "targetId": entry.targetId,
        "status": entry.status,
        "requestId": entry.requestId,
        "ipAddress": entry.ipAddress,
        "meta": entry.meta,
        "createdAt": _iso(entry.createdAt),
    }


def _active_admin_count(db: Session, exclude_user_id: str | None = None) -> int:
    q = db.query(func.count(User.id)).filter(User.role == Role.ADMIN, User.isActive.is_(True))
    if exclude_user_id:
        q = q.filter(User.id != exclude_user_id)
    return int(q.scalar() or 0)


def _user_dependencies(db: Session, user_id: str) -> dict[str, int]:
    owned_classes = int(db.query(func.count(Class.id)).filter(Class.dosenId == user_id).scalar() or 0)
    submissions = int(db.query(func.count(Submission.id)).filter(Submission.mahasiswaId == user_id).scalar() or 0)
    graded_revisions = int(
        db.query(func.count(GradeRevision.id)).filter(GradeRevision.gradedById == user_id).scalar() or 0
    )
    enrollments = int(db.query(func.count(Enrollment.id)).filter(Enrollment.mahasiswaId == user_id).scalar() or 0)
    return {
        "ownedClasses": owned_classes,
        "submissions": submissions,
        "gradedRevisions": graded_revisions,
        "enrollments": enrollments,
    }


@admin_router.get("/overview")
async def admin_overview(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    metrics_aggregator.flush()
    now = utc_now()
    day_ago = now - timedelta(hours=24)
    week_ago = now - timedelta(days=7)

    db_checks = readiness.check_database_and_migrations(db)
    ai_checks = await readiness.check_ai() if db_checks["database"] == "connected" else {}

    role_counts = {
        _enum_str(role): int(count)
        for role, count in db.query(User.role, func.count(User.id)).group_by(User.role).all()
    }
    total_users = sum(role_counts.values())
    active_users_count = int(db.query(func.count(User.id)).filter(User.isActive.is_(True)).scalar() or 0)
    inactive_users_count = total_users - active_users_count

    active_24h = int(db.query(func.count(User.id)).filter(User.lastLoginAt >= day_ago).scalar() or 0)
    active_7d = int(db.query(func.count(User.id)).filter(User.lastLoginAt >= week_ago).scalar() or 0)

    total_classes = int(db.query(func.count(Class.id)).scalar() or 0)
    total_assignments = int(db.query(func.count(Assignment.id)).scalar() or 0)
    total_submissions = int(db.query(func.count(Submission.id)).scalar() or 0)
    released_grades = int(
        db.query(func.count(Submission.id)).filter(Submission.releasedGradeId.isnot(None)).scalar() or 0
    )

    open_errors = int(db.query(func.count(ErrorEvent.id)).filter(ErrorEvent.status == "OPEN").scalar() or 0)
    errors_24h = int(db.query(func.count(ErrorEvent.id)).filter(ErrorEvent.lastSeenAt >= day_ago).scalar() or 0)
    fe_errors_24h = int(
        db.query(func.count(ErrorEvent.id))
        .filter(ErrorEvent.lastSeenAt >= day_ago, ErrorEvent.source.in_(_FRONTEND_ERROR_SOURCES))
        .scalar()
        or 0
    )
    be_errors_24h = int(
        db.query(func.count(ErrorEvent.id))
        .filter(ErrorEvent.lastSeenAt >= day_ago, ErrorEvent.source.in_(_BACKEND_ERROR_SOURCES))
        .scalar()
        or 0
    )

    running_jobs = int(
        db.query(func.count(Job.id)).filter(Job.status.in_((JobStatus.QUEUED, JobStatus.RUNNING))).scalar() or 0
    )
    failed_jobs_24h = int(
        db.query(func.count(Job.id)).filter(Job.status == JobStatus.FAILED, Job.createdAt >= day_ago).scalar() or 0
    )

    ai_row = (
        db.query(
            func.count(AIUsage.id),
            func.coalesce(func.sum(AIUsage.prompt_tokens + AIUsage.completion_tokens), 0),
        )
        .filter(AIUsage.created_at >= day_ago)
        .first()
    )
    ai_calls_24h = int(ai_row[0] or 0) if ai_row else 0
    ai_tokens_24h = int(ai_row[1] or 0) if ai_row else 0
    ai_failed_24h = int(
        db.query(func.count(AIUsage.id)).filter(AIUsage.created_at >= day_ago, AIUsage.success.is_(False)).scalar() or 0
    )

    http_row = (
        db.query(
            func.coalesce(func.sum(HttpMetricHourly.totalCount), 0),
            func.coalesce(func.sum(HttpMetricHourly.totalDurationMs), 0.0),
        )
        .filter(HttpMetricHourly.bucketStart >= day_ago.replace(minute=0, second=0, microsecond=0))
        .first()
    )
    req_24h = int(http_row[0] or 0) if http_row else 0
    dur_24h = float(http_row[1] or 0.0) if http_row else 0.0
    avg_latency_24h = round(dur_24h / req_24h, 1) if req_24h > 0 else 0.0

    recent_errors = (
        db.query(ErrorEvent)
        .filter(ErrorEvent.status.in_(("OPEN", "ACKNOWLEDGED")))
        .order_by(ErrorEvent.lastSeenAt.desc())
        .limit(5)
        .all()
    )
    recent_activities = db.query(ActivityLog).order_by(ActivityLog.createdAt.desc()).limit(10).all()

    return {
        "system": {
            "database": db_checks.get("database"),
            "migrations": db_checks.get("migrations"),
            "ai": ai_checks,
        },
        "kpis": {
            "totalUsers": total_users,
            "activeUsersCount": active_users_count,
            "inactiveUsersCount": inactive_users_count,
            "usersByRole": {
                "DOSEN": role_counts.get("DOSEN", 0),
                "MAHASISWA": role_counts.get("MAHASISWA", 0),
                "ADMIN": role_counts.get("ADMIN", 0),
            },
            "activeUsers24h": active_24h,
            "activeUsers7d": active_7d,
            "totalClasses": total_classes,
            "totalAssignments": total_assignments,
            "totalSubmissions": total_submissions,
            "releasedGrades": released_grades,
            "openErrors": open_errors,
            "errorsLast24h": errors_24h,
            "frontendErrors24h": fe_errors_24h,
            "backendErrors24h": be_errors_24h,
            "runningJobs": running_jobs,
            "failedJobs24h": failed_jobs_24h,
            "aiCalls24h": ai_calls_24h,
            "aiTokens24h": ai_tokens_24h,
            "aiFailed24h": ai_failed_24h,
            "requestsLast24h": req_24h,
            "avgLatencyMs24h": avg_latency_24h,
        },
        "recentErrors": [_serialize_error(e) for e in recent_errors],
        "recentActivities": [_serialize_activity(a) for a in recent_activities],
    }


@admin_router.get("/errors")
def list_errors(
    source: str | None = Query(None),
    error_status: str | None = Query(None, alias="status"),
    severity: str | None = Query(None),
    search: str | None = Query(None),
    days: int = Query(30, ge=1, le=90),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    since = utc_now() - timedelta(days=days)
    base_q = db.query(ErrorEvent).filter(ErrorEvent.lastSeenAt >= since)

    by_status = {
        str(k): int(v)
        for k, v in db.query(ErrorEvent.status, func.count(ErrorEvent.id))
        .filter(ErrorEvent.lastSeenAt >= since)
        .group_by(ErrorEvent.status)
        .all()
    }
    by_source = {
        str(k): int(v)
        for k, v in db.query(ErrorEvent.source, func.count(ErrorEvent.id))
        .filter(ErrorEvent.lastSeenAt >= since)
        .group_by(ErrorEvent.source)
        .all()
    }

    q = base_q
    if source:
        q = q.filter(ErrorEvent.source == source.upper())
    if error_status:
        q = q.filter(ErrorEvent.status == error_status.upper())
    if severity:
        q = q.filter(ErrorEvent.severity == severity.upper())
    if search and search.strip():
        like = f"%{search.strip()}%"
        q = q.filter(
            or_(
                ErrorEvent.message.ilike(like),
                ErrorEvent.route.ilike(like),
                ErrorEvent.errorType.ilike(like),
                ErrorEvent.requestId.ilike(like),
            )
        )

    total = int(q.count())
    items = q.order_by(ErrorEvent.lastSeenAt.desc()).offset(offset).limit(limit).all()

    return {
        "items": [_serialize_error(e) for e in items],
        "total": total,
        "limit": limit,
        "offset": offset,
        "days": days,
        "summary": {"byStatus": by_status, "bySource": by_source},
    }


@admin_router.get("/errors/{error_id}")
def get_error_detail(
    error_id: str,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    err = db.query(ErrorEvent).filter(ErrorEvent.id == error_id).first()
    if not err:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Error tidak ditemukan.")

    correlated_activities: list[ActivityLog] = []
    correlated_errors: list[ErrorEvent] = []
    if err.requestId:
        correlated_activities = (
            db.query(ActivityLog)
            .filter(ActivityLog.requestId == err.requestId)
            .order_by(ActivityLog.createdAt.asc())
            .limit(50)
            .all()
        )
        correlated_errors = (
            db.query(ErrorEvent)
            .filter(ErrorEvent.requestId == err.requestId, ErrorEvent.id != err.id)
            .order_by(ErrorEvent.lastSeenAt.asc())
            .limit(20)
            .all()
        )

    return {
        **_serialize_error(err, include_stack=True),
        "correlatedActivities": [_serialize_activity(a) for a in correlated_activities],
        "correlatedErrors": [_serialize_error(e) for e in correlated_errors],
    }


@admin_router.patch("/errors/{error_id}")
def update_error_status(
    error_id: str,
    body: ErrorStatusUpdateRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    err = db.query(ErrorEvent).filter(ErrorEvent.id == error_id).first()
    if not err:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Error tidak ditemukan.")

    old_status = str(err.status)
    err.status = body.status  # type: ignore[assignment]
    if body.status == "RESOLVED":
        err.resolvedById = str(admin.id)  # type: ignore[assignment]
        err.resolvedAt = utc_now()  # type: ignore[assignment]
    elif body.status == "OPEN":
        err.resolvedById = None  # type: ignore[assignment]
        err.resolvedAt = None  # type: ignore[assignment]
    db.commit()
    db.refresh(err)

    record_activity(
        action="ADMIN_ERROR_STATUS_UPDATE",
        actor=admin,
        target_type="ERROR_EVENT",
        target_id=str(err.id),
        meta={"oldStatus": old_status, "newStatus": body.status},
    )
    return _serialize_error(err, include_stack=True)


@admin_router.get("/activity")
def list_activity(
    role: str | None = Query(None),
    action: str | None = Query(None),
    actorId: str | None = Query(None),
    log_status: str | None = Query(None, alias="status"),
    requestId: str | None = Query(None),
    search: str | None = Query(None),
    days: int = Query(30, ge=1, le=90),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    since = utc_now() - timedelta(days=days)
    q = db.query(ActivityLog).filter(ActivityLog.createdAt >= since)

    if role:
        q = q.filter(ActivityLog.actorRole == role.upper())
    if action:
        q = q.filter(ActivityLog.action == action.upper())
    if actorId:
        q = q.filter(ActivityLog.actorId == actorId)
    if log_status:
        q = q.filter(ActivityLog.status == log_status.upper())
    if requestId:
        q = q.filter(ActivityLog.requestId == requestId)
    if search and search.strip():
        like = f"%{search.strip()}%"
        q = q.filter(
            or_(
                ActivityLog.actorName.ilike(like),
                ActivityLog.action.ilike(like),
                ActivityLog.targetId.ilike(like),
                ActivityLog.requestId.ilike(like),
            )
        )

    total = int(q.count())
    items = q.order_by(ActivityLog.createdAt.desc()).offset(offset).limit(limit).all()

    available_actions = sorted(
        {str(row[0]) for row in db.query(ActivityLog.action).filter(ActivityLog.createdAt >= since).distinct().all()}
    )

    return {
        "items": [_serialize_activity(a) for a in items],
        "total": total,
        "limit": limit,
        "offset": offset,
        "days": days,
        "availableActions": available_actions,
    }


@admin_router.get("/traffic")
def get_traffic_analytics(
    days: int = Query(14, ge=1, le=90),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    metrics_aggregator.flush()
    now = utc_now()
    since = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)

    # Build day buckets in Python so the query works identically on PostgreSQL and SQLite.
    daily_map: dict[str, dict[str, Any]] = {}
    for i in range(days):
        day_str = (since + timedelta(days=i)).strftime("%Y-%m-%d")
        daily_map[day_str] = {
            "date": day_str,
            "_dosen": set(),
            "_mahasiswa": set(),
            "_admin": set(),
            "newUsers": 0,
            "submissionsCount": 0,
        }

    act_rows = (
        db.query(ActivityLog.createdAt, ActivityLog.actorId, ActivityLog.actorRole)
        .filter(ActivityLog.createdAt >= since, ActivityLog.actorId.isnot(None))
        .all()
    )
    for created_at, actor_id, actor_role in act_rows:
        if created_at is None or actor_id is None:
            continue
        day_str = created_at.strftime("%Y-%m-%d")
        bucket = daily_map.get(day_str)
        if bucket is None:
            continue
        if actor_role == "DOSEN":
            bucket["_dosen"].add(actor_id)
        elif actor_role == "MAHASISWA":
            bucket["_mahasiswa"].add(actor_id)
        elif actor_role == "ADMIN":
            bucket["_admin"].add(actor_id)

    for (created_at,) in db.query(User.createdAt).filter(User.createdAt >= since).all():
        if created_at is not None:
            bucket = daily_map.get(created_at.strftime("%Y-%m-%d"))
            if bucket is not None:
                bucket["newUsers"] += 1

    for (created_at,) in db.query(Submission.createdAt).filter(Submission.createdAt >= since).all():
        if created_at is not None:
            bucket = daily_map.get(created_at.strftime("%Y-%m-%d"))
            if bucket is not None:
                bucket["submissionsCount"] += 1

    daily_activity = [
        {
            "date": d["date"],
            "activeDosen": len(d["_dosen"]),
            "activeMahasiswa": len(d["_mahasiswa"]),
            "activeAdmin": len(d["_admin"]),
            "newUsers": d["newUsers"],
            "submissionsCount": d["submissionsCount"],
        }
        for d in daily_map.values()
    ]

    # Core Dexa funnel
    registered_users = int(db.query(func.count(User.id)).scalar() or 0)
    enrolled_students = int(db.query(func.count(func.distinct(Enrollment.mahasiswaId))).scalar() or 0)
    active_classes = int(db.query(func.count(Class.id)).filter(Class.isArchived.is_(False)).scalar() or 0)
    published_assignments = int(
        db.query(func.count(Assignment.id)).filter(Assignment.status == AssignmentStatus.PUBLISHED).scalar() or 0
    )
    total_submissions = int(db.query(func.count(Submission.id)).scalar() or 0)
    scanned_submissions = int(
        db.query(func.count(func.distinct(SubmissionVersion.submissionId)))
        .filter(SubmissionVersion.ocrStatus != "NONE")
        .scalar()
        or 0
    )
    ai_drafted_submissions = int(db.query(func.count(func.distinct(EvaluationRun.submissionId))).scalar() or 0)
    released_grades = int(
        db.query(func.count(Submission.id)).filter(Submission.releasedGradeId.isnot(None)).scalar() or 0
    )

    # Hourly traffic & top routes
    metrics_rows = (
        db.query(HttpMetricHourly)
        .filter(HttpMetricHourly.bucketStart >= since)
        .order_by(HttpMetricHourly.bucketStart.asc())
        .all()
    )
    hourly_map: dict[str, dict[str, Any]] = {}
    route_map: dict[tuple[str, str], dict[str, Any]] = {}
    for row in metrics_rows:
        bucket_iso = _iso(row.bucketStart) or ""
        hb = hourly_map.setdefault(
            bucket_iso,
            {
                "bucketStart": bucket_iso,
                "totalCount": 0,
                "error4xxCount": 0,
                "error5xxCount": 0,
                "totalDur": 0.0,
                "maxDurationMs": 0.0,
            },
        )
        cnt = int(row.totalCount or 0)
        e4 = int(row.error4xxCount or 0)
        e5 = int(row.error5xxCount or 0)
        dur = float(row.totalDurationMs or 0.0)
        mx = float(row.maxDurationMs or 0.0)
        hb["totalCount"] += cnt
        hb["error4xxCount"] += e4
        hb["error5xxCount"] += e5
        hb["totalDur"] += dur
        hb["maxDurationMs"] = max(hb["maxDurationMs"], mx)

        rk = (str(row.method), str(row.route))
        rb = route_map.setdefault(
            rk,
            {
                "method": rk[0],
                "route": rk[1],
                "totalCount": 0,
                "error4xxCount": 0,
                "error5xxCount": 0,
                "totalDur": 0.0,
                "maxDurationMs": 0.0,
            },
        )
        rb["totalCount"] += cnt
        rb["error4xxCount"] += e4
        rb["error5xxCount"] += e5
        rb["totalDur"] += dur
        rb["maxDurationMs"] = max(rb["maxDurationMs"], mx)

    hourly_traffic = [
        {
            "bucketStart": h["bucketStart"],
            "totalCount": h["totalCount"],
            "error4xxCount": h["error4xxCount"],
            "error5xxCount": h["error5xxCount"],
            "avgDurationMs": round(h["totalDur"] / h["totalCount"], 1) if h["totalCount"] > 0 else 0.0,
            "maxDurationMs": round(h["maxDurationMs"], 1),
        }
        for h in hourly_map.values()
    ]
    top_routes = [
        {
            "method": r["method"],
            "route": r["route"],
            "totalCount": r["totalCount"],
            "error4xxCount": r["error4xxCount"],
            "error5xxCount": r["error5xxCount"],
            "errorRate": round((r["error4xxCount"] + r["error5xxCount"]) / r["totalCount"], 4)
            if r["totalCount"] > 0
            else 0.0,
            "avgDurationMs": round(r["totalDur"] / r["totalCount"], 1) if r["totalCount"] > 0 else 0.0,
            "maxDurationMs": round(r["maxDurationMs"], 1),
        }
        for r in sorted(route_map.values(), key=lambda x: x["totalCount"], reverse=True)[:15]
    ]

    ocr_rows = (
        db.query(
            SubmissionPage.engine,
            SubmissionPage.ocrStatus,
            func.count(SubmissionPage.id),
            func.avg(SubmissionPage.ocrConfidence),
        )
        .filter(SubmissionPage.createdAt >= since)
        .group_by(SubmissionPage.engine, SubmissionPage.ocrStatus)
        .all()
    )
    ocr_stats = [
        {
            "engine": engine or "unknown",
            "status": ocr_status or "UNKNOWN",
            "count": int(count),
            "avgConfidence": round(float(avg_conf), 3) if avg_conf is not None else None,
        }
        for engine, ocr_status, count, avg_conf in ocr_rows
    ]

    return {
        "days": days,
        "dailyActivity": daily_activity,
        "funnel": {
            "registeredUsers": registered_users,
            "enrolledStudents": enrolled_students,
            "activeClasses": active_classes,
            "publishedAssignments": published_assignments,
            "totalSubmissions": total_submissions,
            "scannedSubmissions": scanned_submissions,
            "aiDraftedSubmissions": ai_drafted_submissions,
            "releasedGrades": released_grades,
        },
        "hourlyTraffic": hourly_traffic,
        "topRoutes": top_routes,
        "ocrStats": ocr_stats,
        "aiStats": ai_usage.summarize(db, days),
    }


@admin_router.get("/users")
def list_users(
    search: str | None = Query(None),
    role: Role | None = Query(None),
    isActive: bool | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    q = db.query(User)
    if role is not None:
        q = q.filter(User.role == role)
    if isActive is not None:
        q = q.filter(User.isActive.is_(isActive))
    if search and search.strip():
        like = f"%{search.strip()}%"
        q = q.filter(or_(User.name.ilike(like), User.email.ilike(like)))

    total = int(q.count())
    users = q.order_by(User.createdAt.desc()).offset(offset).limit(limit).all()
    user_ids = [str(u.id) for u in users]

    owned_classes_map: dict[str, int] = {}
    enrollments_map: dict[str, int] = {}
    submissions_map: dict[str, int] = {}
    graded_map: dict[str, int] = {}
    if user_ids:
        owned_classes_map = {
            str(uid): int(cnt)
            for uid, cnt in db.query(Class.dosenId, func.count(Class.id))
            .filter(Class.dosenId.in_(user_ids))
            .group_by(Class.dosenId)
            .all()
        }
        enrollments_map = {
            str(uid): int(cnt)
            for uid, cnt in db.query(Enrollment.mahasiswaId, func.count(Enrollment.id))
            .filter(Enrollment.mahasiswaId.in_(user_ids))
            .group_by(Enrollment.mahasiswaId)
            .all()
        }
        submissions_map = {
            str(uid): int(cnt)
            for uid, cnt in db.query(Submission.mahasiswaId, func.count(Submission.id))
            .filter(Submission.mahasiswaId.in_(user_ids))
            .group_by(Submission.mahasiswaId)
            .all()
        }
        graded_map = {
            str(uid): int(cnt)
            for uid, cnt in db.query(GradeRevision.gradedById, func.count(GradeRevision.id))
            .filter(GradeRevision.gradedById.in_(user_ids))
            .group_by(GradeRevision.gradedById)
            .all()
        }

    # Summary across all accounts (not filtered by search/page)
    role_counts = {
        _enum_str(r): int(cnt) for r, cnt in db.query(User.role, func.count(User.id)).group_by(User.role).all()
    }
    all_total = sum(role_counts.values())
    all_active = int(db.query(func.count(User.id)).filter(User.isActive.is_(True)).scalar() or 0)

    items = [
        {
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": _enum_str(u.role),
            "isActive": bool(getattr(u, "isActive", True)),
            "lastLoginAt": _iso(u.lastLoginAt),
            "createdAt": _iso(u.createdAt),
            "ownedClassesCount": owned_classes_map.get(str(u.id), 0),
            "enrollmentsCount": enrollments_map.get(str(u.id), 0),
            "submissionsCount": submissions_map.get(str(u.id), 0),
            "gradedCount": graded_map.get(str(u.id), 0),
        }
        for u in users
    ]

    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "summary": {
            "total": all_total,
            "active": all_active,
            "inactive": all_total - all_active,
            "dosen": role_counts.get("DOSEN", 0),
            "mahasiswa": role_counts.get("MAHASISWA", 0),
            "admin": role_counts.get("ADMIN", 0),
        },
    }


@admin_router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(
    body: AdminCreateUserRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    if body.role == Role.ADMIN and len(body.password) < ADMIN_MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Kata sandi admin minimal {ADMIN_MIN_PASSWORD_LENGTH} karakter.",
        )

    existing = db.query(User).filter(User.email == body.email).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email sudah terdaftar.")

    user = User(
        name=body.name.strip(),
        email=body.email,
        passwordHash=hash_password(body.password),
        role=body.role,
        isActive=body.isActive,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    record_activity(
        action="ADMIN_USER_CREATE",
        actor=admin,
        target_type="USER",
        target_id=str(user.id),
        meta={"role": _enum_str(user.role), "isActive": bool(user.isActive), "email": _mask_email(str(user.email))},
    )
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": _enum_str(user.role),
        "isActive": bool(user.isActive),
        "lastLoginAt": _iso(user.lastLoginAt),
        "createdAt": _iso(user.createdAt),
    }


@admin_router.patch("/users/{user_id}")
def update_user(
    user_id: str,
    body: AdminUpdateUserRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengguna tidak ditemukan.")

    if str(user.id) == str(admin.id) and (
        body.isActive is False or (body.role is not None and body.role != Role.ADMIN)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tidak dapat menonaktifkan atau menurunkan role akun Anda sendiri.",
        )

    will_lose_active_admin = (
        user.role == Role.ADMIN
        and bool(getattr(user, "isActive", True))
        and ((body.isActive is False) or (body.role is not None and body.role != Role.ADMIN))
    )
    if will_lose_active_admin and _active_admin_count(db, exclude_user_id=str(user.id)) < 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Minimal harus ada satu akun ADMIN yang aktif.",
        )

    changes: dict[str, Any] = {}
    if body.email is not None and body.email != user.email:
        conflict = db.query(User).filter(User.email == body.email, User.id != user.id).first()
        if conflict:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email sudah digunakan pengguna lain.")
        changes["email"] = {"old": _mask_email(str(user.email)), "new": _mask_email(body.email)}
        user.email = body.email  # type: ignore[assignment]

    if body.name is not None and body.name.strip() != user.name:
        changes["name"] = {"old": str(user.name), "new": body.name.strip()}
        user.name = body.name.strip()  # type: ignore[assignment]

    revoke_tokens = False
    if body.role is not None and body.role != user.role:
        changes["role"] = {"old": _enum_str(user.role), "new": _enum_str(body.role)}
        user.role = body.role  # type: ignore[assignment]
        revoke_tokens = True

    if body.isActive is not None and body.isActive != bool(getattr(user, "isActive", True)):
        changes["isActive"] = {"old": bool(getattr(user, "isActive", True)), "new": body.isActive}
        user.isActive = body.isActive  # type: ignore[assignment]
        if not body.isActive:
            revoke_tokens = True

    if revoke_tokens:
        user.tokenVersion = int(user.tokenVersion or 0) + 1  # type: ignore[assignment]

    db.commit()
    db.refresh(user)

    if changes:
        record_activity(
            action="ADMIN_USER_UPDATE",
            actor=admin,
            target_type="USER",
            target_id=str(user.id),
            meta={"changedFields": sorted(changes.keys()), "revokedSessions": revoke_tokens},
        )

    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": _enum_str(user.role),
        "isActive": bool(getattr(user, "isActive", True)),
        "lastLoginAt": _iso(user.lastLoginAt),
        "createdAt": _iso(user.createdAt),
    }


@admin_router.post("/users/{user_id}/reset-password")
def reset_user_password(
    user_id: str,
    body: AdminResetPasswordRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengguna tidak ditemukan.")

    if user.role == Role.ADMIN and len(body.newPassword) < ADMIN_MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Kata sandi admin minimal {ADMIN_MIN_PASSWORD_LENGTH} karakter.",
        )

    user.passwordHash = hash_password(body.newPassword)  # type: ignore[assignment]
    user.tokenVersion = int(user.tokenVersion or 0) + 1  # type: ignore[assignment]
    db.commit()

    record_activity(
        action="ADMIN_USER_RESET_PASSWORD",
        actor=admin,
        target_type="USER",
        target_id=str(user.id),
    )
    return {"success": True, "message": "Kata sandi diperbarui dan sesi lama diakhiri."}


@admin_router.post("/users/{user_id}/force-logout")
def force_logout_user(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengguna tidak ditemukan.")

    user.tokenVersion = int(user.tokenVersion or 0) + 1  # type: ignore[assignment]
    db.commit()

    record_activity(
        action="ADMIN_USER_FORCE_LOGOUT",
        actor=admin,
        target_type="USER",
        target_id=str(user.id),
    )
    return {"success": True, "message": "Semua sesi pengguna telah diakhiri."}


@admin_router.delete("/users/{user_id}")
def delete_user(
    user_id: str,
    force: bool = Query(False),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengguna tidak ditemukan.")

    if str(user.id) == str(admin.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tidak dapat menghapus akun Anda sendiri.",
        )

    if user.role == Role.ADMIN and bool(getattr(user, "isActive", True)) and _active_admin_count(db, str(user.id)) < 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Minimal harus ada satu akun ADMIN yang aktif.",
        )

    deps = _user_dependencies(db, str(user.id))
    blocking_total = deps["ownedClasses"] + deps["submissions"] + deps["gradedRevisions"]
    if blocking_total > 0 and not force:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={
                "detail": (
                    "Pengguna memiliki data akademik terkait. Nonaktifkan akun sebagai opsi aman, "
                    "atau gunakan force=true bila yakin menghapus permanen."
                ),
                "dependencies": deps,
            },
        )

    deleted_id = str(user.id)
    deleted_name = str(user.name)
    deleted_role = _enum_str(user.role)
    deleted_email = _mask_email(str(user.email))
    db.delete(user)
    db.commit()

    record_activity(
        action="ADMIN_USER_DELETE",
        actor=admin,
        target_type="USER",
        target_id=deleted_id,
        meta={"name": deleted_name, "role": deleted_role, "email": deleted_email, "force": force},
    )
    return {"success": True, "deletedId": deleted_id}


@admin_router.get("/jobs")
def list_jobs(
    job_status: str | None = Query(None, alias="status"),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> dict[str, Any]:
    job_q = db.query(Job)
    if job_status:
        try:
            job_q = job_q.filter(Job.status == JobStatus(job_status.upper()))
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Status job tidak valid.") from None

    jobs = job_q.order_by(Job.createdAt.desc()).limit(50).all()
    eval_runs = db.query(EvaluationRun).order_by(EvaluationRun.createdAt.desc()).limit(50).all()

    return {
        "jobs": [
            {
                "id": j.id,
                "type": _enum_str(j.type),
                "status": _enum_str(j.status),
                "userId": j.userId,
                "classId": j.classId,
                "attempts": int(j.attempts or 0),
                "maxAttempts": int(j.maxAttempts or 0),
                "errorCode": j.errorCode,
                "errorMessage": j.errorMessage,
                "createdAt": _iso(j.createdAt),
                "startedAt": _iso(j.startedAt),
                "finishedAt": _iso(j.finishedAt),
            }
            for j in jobs
        ],
        "evaluationRuns": [
            {
                "id": r.id,
                "submissionId": r.submissionId,
                "versionId": r.versionId,
                "status": r.status,
                "provider": (r.evaluatorConfig or {}).get("provider") if isinstance(r.evaluatorConfig, dict) else None,
                "model": (r.evaluatorConfig or {}).get("model") if isinstance(r.evaluatorConfig, dict) else None,
                "createdAt": _iso(r.createdAt),
            }
            for r in eval_runs
        ],
    }


@admin_router.post("/maintenance/prune")
def maintenance_prune(
    body: MaintenancePruneRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    deleted = prune_old_records(db, retention_days=body.retentionDays)
    record_activity(
        action="ADMIN_MAINTENANCE_PRUNE",
        actor=admin,
        meta={"retentionDays": body.retentionDays, **deleted},
    )
    return {"retentionDays": body.retentionDays, "deleted": deleted}
