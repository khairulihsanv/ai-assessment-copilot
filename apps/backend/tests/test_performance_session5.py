"""Session 5 performance guards: list endpoints keep a constant number of queries, pages, lean payloads."""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import event

from app.models.enums import AssignmentStatus, ClassRole, Role, SubmissionType
from app.models.models import (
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
from app.security.passwords import hash_password
from app.security.tokens import create_access_token

PASSWORD_HASH = hash_password("Pass123!Safe")


def _auth(user: User) -> dict[str, str]:
    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role.value, "tv": 0})
    return {"Authorization": f"Bearer {token}"}


def _user(db, role: Role, label: str) -> User:
    u = User(email=f"{label}_{uuid.uuid4().hex[:8]}@perf.test", name=label, role=role, passwordHash=PASSWORD_HASH)
    db.add(u)
    db.flush()
    return u


def _class_with(db, tasks: int, students: int):
    """A lecturer's class with ``tasks`` published tasks, each answered by every one of ``students`` students."""
    dosen = _user(db, Role.DOSEN, "dosen")
    cls = Class(name="Kelas", enrollmentKey=uuid.uuid4().hex[:8].upper(), dosenId=dosen.id)
    db.add(cls)
    db.flush()
    rubric = Rubric(title="R", classId=cls.id, createdById=dosen.id)
    db.add(rubric)
    db.flush()
    db.add(RubricCriterion(label="K", maxScore=10, weight=100, rubricId=rubric.id))
    people = [_user(db, Role.MAHASISWA, f"mhs{i}") for i in range(students)]
    db.add_all(Enrollment(classId=cls.id, mahasiswaId=p.id, role=ClassRole.STUDENT) for p in people)
    start = datetime.now(UTC) - timedelta(days=3)
    task_list = []
    for t in range(tasks):
        task = Assignment(
            title=f"T{t}",
            instructions="i",
            dueDate=start + timedelta(days=7),
            status=AssignmentStatus.PUBLISHED,
            classId=cls.id,
            rubricId=rubric.id,
        )
        db.add(task)
        db.flush()
        task_list.append(task)
        for n, p in enumerate(people):
            sub = Submission(assignmentId=task.id, mahasiswaId=p.id, createdAt=start + timedelta(minutes=t * 100 + n))
            db.add(sub)
            db.flush()
            ver = SubmissionVersion(
                submissionId=sub.id, versionNumber=1, type=SubmissionType.TEXT, content="jawaban panjang " * 50
            )
            db.add(ver)
            db.flush()
            sub.activeVersionId = ver.id
            run = EvaluationRun(
                submissionId=sub.id, versionId=ver.id, rawModelOutput={}, perCriterionScore=[], suggestedFeedback="f"
            )
            db.add(run)
            db.flush()
            grade = GradeRevision(
                submissionId=sub.id,
                versionId=ver.id,
                status="RELEASED",
                finalScore=80,
                finalFeedback="ok",
                gradedById=dosen.id,
            )
            db.add(grade)
            db.flush()
            sub.releasedGradeId = grade.id
    db.commit()
    return dosen, cls, task_list, people


@contextmanager
def _count_queries(db):
    seen = {"n": 0}

    def _on(*_args, **_kwargs):
        seen["n"] += 1

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", _on)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", _on)


@pytest.mark.parametrize(
    "path",
    [
        "/classes/{cls}",
        "/classes/{cls}/assignments",
        "/classes/{cls}/assignments/{task}",
        "/classes/{cls}/assignments/{task}/submissions",
        "/grading-hub",
    ],
)
def test_query_count_does_not_grow_with_rows(client, db_session, path):
    """N+1 guard: 3x the tasks and 3x the students must not add queries (it added 2-3 per row before)."""
    counts = []
    for tasks, students in ((1, 2), (3, 6)):
        dosen, cls, task_list, _ = _class_with(db_session, tasks, students)
        url = path.format(cls=cls.id, task=task_list[0].id)
        client.get(url, headers=_auth(dosen)).raise_for_status()  # warm caches (AI settings etc.)
        db_session.expunge_all()  # the test created these rows: a warm identity map would hide lazy loads
        with _count_queries(db_session) as seen:
            res = client.get(url, headers=_auth(dosen))
        assert res.status_code == 200, res.text
        counts.append(seen["n"])
    assert counts[1] == counts[0], f"{path}: {counts[0]} queries for the small class, {counts[1]} for the large one"


def test_student_task_view_query_count_is_constant(client, db_session):
    counts = []
    for tasks, students in ((1, 2), (3, 6)):
        _dosen, cls, task_list, people = _class_with(db_session, tasks, students)
        url = f"/classes/{cls.id}/assignments/{task_list[0].id}"
        client.get(url, headers=_auth(people[0])).raise_for_status()
        db_session.expunge_all()
        with _count_queries(db_session) as seen:
            assert client.get(url, headers=_auth(people[0])).status_code == 200
        counts.append(seen["n"])
    assert counts[1] == counts[0]


def test_grading_hub_pages(client, db_session):
    dosen, _cls, _tasks, _people = _class_with(db_session, 2, 3)  # 6 submissions
    everything = client.get("/grading-hub", headers=_auth(dosen))
    assert everything.status_code == 200
    assert len(everything.json()) == 6
    assert "X-Total-Count" not in everything.headers  # no limit: old behaviour, every row

    first = client.get("/grading-hub?limit=4", headers=_auth(dosen))
    second = client.get("/grading-hub?limit=4&offset=4", headers=_auth(dosen))
    assert first.headers["X-Total-Count"] == "6"
    assert len(first.json()) == 4 and len(second.json()) == 2
    paged_ids = [r["id"] for r in first.json() + second.json()]
    assert paged_ids == [r["id"] for r in everything.json()], "pages follow the same newest-first order"


def test_submission_list_pages(client, db_session):
    dosen, cls, tasks, _people = _class_with(db_session, 1, 5)
    url = f"/classes/{cls.id}/assignments/{tasks[0].id}/submissions"
    res = client.get(f"{url}?limit=2&offset=2", headers=_auth(dosen))
    assert res.status_code == 200
    assert res.headers["X-Total-Count"] == "5"
    assert len(res.json()) == 2


@pytest.mark.parametrize("query", ["limit=0", "limit=501", "offset=-1", "limit=abc"])
def test_bad_page_parameters_are_refused(client, db_session, query):
    dosen, _cls, _tasks, _people = _class_with(db_session, 1, 1)
    assert client.get(f"/grading-hub?{query}", headers=_auth(dosen)).status_code == 422


def test_task_detail_sends_answer_text_only_to_its_author(client, db_session):
    dosen, cls, tasks, people = _class_with(db_session, 1, 2)
    url = f"/classes/{cls.id}/assignments/{tasks[0].id}"

    lecturer_view = client.get(url, headers=_auth(dosen)).json()
    assert len(lecturer_view["submissions"]) == 2
    for sub in lecturer_view["submissions"]:
        assert "content" not in sub["versions"][0]  # the review page loads the answer; the list does not need it
        assert sub["versions"][0]["id"] == sub["activeVersionId"]

    student_view = client.get(url, headers=_auth(people[0])).json()
    assert len(student_view["submissions"]) == 1
    assert student_view["submissions"][0]["versions"][0]["content"].startswith("jawaban panjang")
