"""The AI drafts a rubric when the lecturer left it empty (rubric optional, grading still consistent)."""

from datetime import UTC, datetime, timedelta

import pytest

from app.models.models import Assignment, Rubric
from app.services import llm_client, rubric_drafter
from app.services.llm_client import LLMResult, LLMUnavailableError
from app.services.rubric_drafter import RubricDraftError, normalize_weights, parse_criteria, save_ai_rubric


def _auth(client, email, role="DOSEN"):
    res = client.post(
        "/auth/register", json={"name": f"User {role}", "email": email, "password": "Password123!", "role": role}
    )
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _assignment_without_rubric(client, dosen):
    cls = client.post("/classes", headers=dosen, json={"name": "Kelas Rubrik AI", "subject": "Basis Data"}).json()
    assignment = client.post(
        f"/classes/{cls['id']}/assignments",
        headers=dosen,
        json={
            "title": "Normalisasi",
            "instructions": "Jelaskan tujuan normalisasi dan bentuk normal kedua.",
            "dueDate": (datetime.now(UTC) + timedelta(days=7)).isoformat(),
            "maxScore": 100.0,
            "status": "PUBLISHED",
        },
    ).json()
    return cls, assignment


def _submit(client, cls, assignment, email):
    student = _auth(client, email, role="MAHASISWA")
    client.post("/classes/join", headers=student, json={"enrollmentKey": cls["enrollmentKey"]})
    res = client.post(
        f"/classes/{cls['id']}/assignments/{assignment['id']}/submissions",
        headers=student,
        data={"content": "Normalisasi mengurangi redundansi data."},
    )
    return res.json()["submissionId"]


def test_weights_are_whole_numbers_that_add_up_to_100():
    assert normalize_weights([1, 1, 1]) == [34.0, 33.0, 33.0]
    assert normalize_weights([50, 30, 20]) == [50.0, 30.0, 20.0]
    assert sum(normalize_weights([0.3, 0.3, 0.2, 0.15])) == 100
    assert normalize_weights([0, 0, 0]) == [34.0, 33.0, 33.0]


def test_parsed_draft_is_cleaned_and_bounded():
    items = [{"label": f"Kriteria {i}", "description": "x " * 500, "weight": 10} for i in range(7)]
    items.insert(1, {"label": "kriteria 0", "description": "duplikat", "weight": 90})
    criteria = parse_criteria({"criteria": items})
    assert [c["label"] for c in criteria] == [f"Kriteria {i}" for i in range(5)]
    assert sum(c["weight"] for c in criteria) == 100
    assert all(c["maxScore"] == rubric_drafter.CRITERION_MAX_SCORE for c in criteria)
    assert all(len(c["description"]) <= rubric_drafter.DESCRIPTION_MAX_CHARS + 2 for c in criteria)

    with pytest.raises(RubricDraftError):
        parse_criteria({"criteria": [{"label": "Satu", "weight": 100}]})
    with pytest.raises(RubricDraftError):
        parse_criteria({"rubric": []})


@pytest.mark.asyncio
async def test_model_failure_is_a_draft_error(monkeypatch):
    monkeypatch.setenv("TEST_MOCK_LLM", "false")

    async def down(system, user, schema=None):
        raise LLMUnavailableError("Groq: HTTP 503")

    monkeypatch.setattr(llm_client, "chat_json", down)
    with pytest.raises(RubricDraftError, match="tidak dapat menyusun rubrik"):
        await rubric_drafter.draft_criteria("Tugas", "Jelaskan normalisasi.")


@pytest.mark.asyncio
async def test_prompt_carries_instructions_and_references_as_data(monkeypatch):
    monkeypatch.setenv("TEST_MOCK_LLM", "false")
    seen: dict = {}

    async def fake(system, user, schema=None):
        seen["user"] = user
        return LLMResult(
            content={"criteria": [{"label": f"K{i}", "description": "d", "weight": 1} for i in range(3)]},
            provider="ollama",
            model="m",
        )

    monkeypatch.setattr(llm_client, "chat_json", fake)
    criteria = await rubric_drafter.draft_criteria(
        "Normalisasi", "Jelaskan 2NF.", ["Materi: 2NF menghapus ketergantungan parsial."]
    )
    assert "Jelaskan 2NF." in seen["user"]
    assert "ketergantungan parsial" in seen["user"]
    assert len(criteria) == 3


def test_second_save_keeps_the_first_rubric(client, db_session):
    dosen = _auth(client, "dosen.race@example.com")
    _, assignment = _assignment_without_rubric(client, dosen)
    criteria = parse_criteria({"criteria": [{"label": f"K{i}", "description": "d", "weight": 1} for i in range(3)]})

    assert save_ai_rubric(db_session, assignment["id"], criteria) is True
    first = db_session.get(Assignment, assignment["id"]).rubricId
    assert save_ai_rubric(db_session, assignment["id"], criteria) is False
    db_session.expire_all()
    assert db_session.get(Assignment, assignment["id"]).rubricId == first
    assert db_session.query(Rubric).filter(Rubric.aiGenerated.is_(True), Rubric.id == first).count() == 1


def test_failed_rubric_draft_means_no_draft_and_no_rubric(client, db_session, monkeypatch):
    dosen = _auth(client, "dosen.fail@example.com")
    cls, assignment = _assignment_without_rubric(client, dosen)
    sub_id = _submit(client, cls, assignment, "mhs.fail@example.com")

    async def no_draft(title, instructions, references=None):
        raise RubricDraftError("AI tidak dapat menyusun rubrik: Groq: HTTP 503")

    monkeypatch.setattr("app.routers.submissions.draft_criteria", no_draft)
    res = client.post(f"/submissions/{sub_id}/grade", headers=dosen)

    assert res.status_code == 503
    assert "tidak dapat menyusun rubrik" in res.json()["detail"]
    db_session.expire_all()
    assert db_session.get(Assignment, assignment["id"]).rubricId is None


def test_rubric_draft_endpoint_is_for_the_class_lecturer_only(client):
    dosen = _auth(client, "dosen.draft@example.com")
    other = _auth(client, "dosen.lain@example.com")
    cls, _ = _assignment_without_rubric(client, dosen)
    body = {"title": "Normalisasi", "instructions": "Jelaskan 2NF."}

    res = client.post(f"/classes/{cls['id']}/rubrics/draft", headers=dosen, json=body)
    assert res.status_code == 200
    assert sum(c["weight"] for c in res.json()["criteria"]) == 100
    assert client.get(f"/classes/{cls['id']}/rubrics", headers=dosen).json() == []  # nothing saved

    assert client.post(f"/classes/{cls['id']}/rubrics/draft", headers=other, json=body).status_code == 403


def test_editing_an_ai_rubric_makes_it_the_lecturers(client):
    dosen = _auth(client, "dosen.edit@example.com")
    cls, assignment = _assignment_without_rubric(client, dosen)
    sub_id = _submit(client, cls, assignment, "mhs.edit@example.com")
    rubric_id = client.post(f"/submissions/{sub_id}/grade", headers=dosen).json()["aiEvaluation"][
        "rubricVersionSnapshot"
    ]["rubricId"]

    url = f"/classes/{cls['id']}/rubrics/{rubric_id}"
    assert client.get(url, headers=dosen).json()["aiGenerated"] is True
    assert client.patch(url, headers=dosen, json={"title": "Rubrik Normalisasi"}).status_code == 200
    assert client.get(url, headers=dosen).json()["aiGenerated"] is False
