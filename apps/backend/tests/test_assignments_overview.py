"""The /assignments-overview payload both dashboards read: lecturer and student shapes."""

import json
import os
import uuid

from app.models.models import GradeRevision, Submission


def _token(client, email, role):
    res = client.post(
        "/auth/register",
        json={"name": f"Pengguna {role}", "email": email, "password": "Password123!", "role": role},
    )
    assert res.status_code in (200, 201), res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _setup(client, db_session):
    stamp = uuid.uuid4().hex[:8]
    dosen = _token(client, f"dosen.overview.{stamp}@example.com", "DOSEN")
    mhs = _token(client, f"mhs.overview.{stamp}@example.com", "MAHASISWA")

    cls = client.post("/classes", headers=dosen, json={"name": "Kelas Ringkasan", "subject": "Basis Data"}).json()
    client.post("/classes/join", headers=mhs, json={"enrollmentKey": cls["enrollmentKey"]})
    rubric = client.post(
        f"/classes/{cls['id']}/rubrics",
        headers=dosen,
        json={
            "title": "Rubrik Ringkas",
            "criteria": [
                {"label": "Isi", "description": "Ketepatan", "maxScore": 60.0, "weight": 60.0, "answerKey": "a"},
                {"label": "Bahasa", "maxScore": 40.0, "weight": 40.0, "answerKey": "b"},
            ],
        },
    ).json()

    def create(title, state):
        res = client.post(
            f"/classes/{cls['id']}/assignments",
            headers=dosen,
            json={
                "title": title,
                "instructions": f"Kerjakan {title}",
                "dueDate": "2027-06-30T23:59:59Z",
                "maxScore": 100.0,
                "rubricId": rubric["id"],
                "status": state,
            },
        )
        assert res.status_code == 201, res.text
        return res.json()

    published = create("Tugas Terbit", "PUBLISHED")
    create("Tugas Draf", "DRAFT")

    sub = client.post(
        f"/classes/{cls['id']}/assignments/{published['id']}/submissions",
        headers=mhs,
        json={"content": "Jawaban saya tentang normalisasi."},
    )
    assert sub.status_code == 201, sub.text

    submission = db_session.query(Submission).filter(Submission.id == sub.json()["submissionId"]).one()
    dosen_id = client.get("/auth/me", headers=dosen).json()["id"]
    grade = GradeRevision(
        submissionId=submission.id,
        versionId=submission.activeVersionId,
        status="RELEASED",
        finalScore=88.0,
        finalFeedback="Bagus.",
        gradedById=dosen_id,
    )
    db_session.add(grade)
    db_session.flush()
    submission.releasedGradeId = grade.id
    db_session.commit()
    return dosen, mhs, cls, rubric, published


def _dump(name, payload):
    # Set OVERVIEW_DUMP_DIR to compare payloads byte for byte around a refactor.
    out = os.environ.get("OVERVIEW_DUMP_DIR")
    if out:
        with open(os.path.join(out, name), "w") as fh:
            json.dump(payload, fh, sort_keys=True, indent=1, default=str)


def test_lecturer_overview_lists_classes_assignments_and_rubrics(client, db_session):
    dosen, _mhs, cls, rubric, published = _setup(client, db_session)

    res = client.get("/assignments-overview", headers=dosen)
    assert res.status_code == 200, res.text
    body = res.json()
    _dump("dosen.json", body)

    assert body["role"] == "DOSEN"
    [klass] = body["classes"]
    assert klass["id"] == cls["id"]
    assert klass["_count"] == {"enrollments": 1, "assignments": 2}
    titles = {a["title"]: a for a in klass["assignments"]}
    assert set(titles) == {"Tugas Terbit", "Tugas Draf"}
    terbit = titles["Tugas Terbit"]
    assert terbit["id"] == published["id"]
    assert terbit["status"] == "PUBLISHED"
    assert terbit["instructions"] == "Kerjakan Tugas Terbit"
    assert terbit["_count"] == {"submissions": 1}
    assert titles["Tugas Draf"]["_count"] == {"submissions": 0}
    assert terbit["rubric"]["id"] == rubric["id"]
    assert {c["label"] for c in terbit["rubric"]["criteria"]} == {"Isi", "Bahasa"}
    assert set(terbit["rubric"]["criteria"][0]) == {"id", "label", "description", "maxScore", "weight", "rubricId"}

    [rub] = body["rubrics"]
    assert rub["id"] == rubric["id"]
    assert rub["class"] == {"id": cls["id"], "name": "Kelas Ringkasan"}
    assert rub["_count"] == {"assignments": 2}
    assert len(rub["criteria"]) == 2


def test_student_overview_shows_published_work_and_only_the_released_grade(client, db_session):
    _dosen, mhs, cls, _rubric, published = _setup(client, db_session)

    res = client.get("/assignments-overview", headers=mhs)
    assert res.status_code == 200, res.text
    body = res.json()
    _dump("mhs.json", body)

    assert body["role"] == "MAHASISWA"
    [enrollment] = body["enrollments"]
    assert enrollment["role"] == "STUDENT"
    assert enrollment["class"]["id"] == cls["id"]
    assert enrollment["class"]["enrollmentKey"] == ""
    [assignment] = enrollment["class"]["assignments"]  # the draft stays hidden
    assert assignment["id"] == published["id"]
    assert "instructions" not in assignment
    [submission] = assignment["submissions"]
    assert submission["activeVersionId"]
    assert [g["finalScore"] for g in submission["grades"]] == [88.0]
    assert set(submission["grades"][0]) == {"id", "finalScore", "finalFeedback", "isAIAssisted", "createdAt"}
    [version] = submission["versions"]
    assert version["versionNumber"] == 1
    assert version["type"] == "TEXT"
