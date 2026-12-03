import io
from datetime import datetime, timedelta
import docx
import pypdf
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.enums import AssignmentStatus, ClassRole, Role, SubmissionType
from app.models.models import Assignment, Class, Enrollment, Submission, SubmissionVersion, User
from app.security.passwords import hash_password
from app.security.tokens import create_access_token
from app.services.storage_service import storage


def create_valid_pdf_bytes(text: str = "Ini adalah jawaban tugas mahasiswa dalam format PDF") -> bytes:
    stream_content = f"BT /F1 12 Tf 50 700 Td ({text}) Tj ET"
    stream_len = len(stream_content)
    pdf = f"""%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length {stream_len} >>
stream
{stream_content}
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000244 00000 n 
0000000330 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
417
%%EOF"""
    return pdf.encode("latin1")


def create_blank_pdf_bytes() -> bytes:
    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=100, height=100)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def create_valid_docx_bytes(text: str = "Ini adalah jawaban tugas mahasiswa dalam format DOCX") -> bytes:
    doc = docx.Document()
    doc.add_paragraph(text)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def create_blank_docx_bytes() -> bytes:
    doc = docx.Document()
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def setup_upload_env(db_session):
    import uuid
    uid = uuid.uuid4().hex[:8]

    # Dosen
    dosen = User(
        email=f"dosen_upload_{uid}@dexa.ac.id",
        name=f"Dosen Upload {uid}",
        role=Role.DOSEN,
        passwordHash=hash_password("DosenSecurePass!2026"),
    )
    # Mahasiswa enrolled
    mhs = User(
        email=f"mhs_upload_{uid}@dexa.ac.id",
        name=f"Mahasiswa Upload {uid}",
        role=Role.MAHASISWA,
        passwordHash=hash_password("MhsSecurePass!2026"),
    )
    # Mahasiswa not enrolled
    mhs_other = User(
        email=f"mhs_other_{uid}@dexa.ac.id",
        name=f"Mahasiswa Other {uid}",
        role=Role.MAHASISWA,
        passwordHash=hash_password("MhsSecurePass!2026"),
    )
    db_session.add_all([dosen, mhs, mhs_other])
    db_session.commit()

    cls = Class(
        name=f"Kelas Pemrograman Web {uid}",
        description="Kelas untuk pengujian upload",
        subject="Informatika",
        dosenId=dosen.id,
        enrollmentKey=f"UP{uid[:4].upper()}",
    )
    db_session.add(cls)
    db_session.commit()

    enrollment = Enrollment(
        classId=cls.id,
        mahasiswaId=mhs.id,
        role=ClassRole.STUDENT,
    )
    db_session.add(enrollment)
    db_session.commit()

    # Assignment 1: ANY format
    asg_any = Assignment(
        classId=cls.id,
        title="Tugas Format Bebas",
        instructions="Kumpulkan PDF, DOCX, atau Teks",
        submissionType=SubmissionType.ANY,
        status=AssignmentStatus.PUBLISHED,
        dueDate=datetime.now() + timedelta(days=7),
        allowLateSubmission=False,
    )
    # Assignment 2: PDF only
    asg_pdf = Assignment(
        classId=cls.id,
        title="Tugas Khusus PDF",
        instructions="Hanya menerima PDF",
        submissionType=SubmissionType.PDF,
        status=AssignmentStatus.PUBLISHED,
        dueDate=datetime.now() + timedelta(days=7),
        allowLateSubmission=False,
    )
    # Assignment 3: DOCX only
    asg_docx = Assignment(
        classId=cls.id,
        title="Tugas Khusus DOCX",
        instructions="Hanya menerima DOCX",
        submissionType=SubmissionType.DOCX,
        status=AssignmentStatus.PUBLISHED,
        dueDate=datetime.now() + timedelta(days=7),
        allowLateSubmission=False,
    )
    # Assignment 4: Past due
    asg_expired = Assignment(
        classId=cls.id,
        title="Tugas Kadaluwarsa",
        instructions="Tenggat sudah lewat",
        submissionType=SubmissionType.ANY,
        status=AssignmentStatus.PUBLISHED,
        dueDate=datetime.now() - timedelta(days=2),
        allowLateSubmission=False,
    )
    db_session.add_all([asg_any, asg_pdf, asg_docx, asg_expired])
    db_session.commit()

    mhs_token = create_access_token({"sub": mhs.id, "email": mhs.email, "role": mhs.role.value})
    other_token = create_access_token({"sub": mhs_other.id, "email": mhs_other.email, "role": mhs_other.role.value})
    dosen_token = create_access_token({"sub": dosen.id, "email": dosen.email, "role": dosen.role.value})

    return {
        "dosen": dosen,
        "mhs": mhs,
        "mhs_other": mhs_other,
        "class": cls,
        "asg_any": asg_any,
        "asg_pdf": asg_pdf,
        "asg_docx": asg_docx,
        "asg_expired": asg_expired,
        "mhs_token": mhs_token,
        "other_token": other_token,
        "dosen_token": dosen_token,
    }


def test_valid_pdf_upload(client, setup_upload_env, db_session):
    env = setup_upload_env
    pdf_bytes = create_valid_pdf_bytes("Jawaban analitis bab 1 struktur data")

    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("jawaban.pdf", pdf_bytes, "application/pdf")},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    assert data["success"] is True
    assert data["versionNumber"] == 1

    # Verify version and extracted content in database
    sub = db_session.query(Submission).filter(Submission.id == data["submissionId"]).first()
    assert sub is not None
    assert sub.activeVersionId == data["versionId"]

    ver = db_session.query(SubmissionVersion).filter(SubmissionVersion.id == data["versionId"]).first()
    assert ver.type == SubmissionType.PDF
    assert "Jawaban analitis bab 1" in ver.content
    assert ver.fileUrl is not None
    assert storage.get_sync(ver.fileUrl) == pdf_bytes


def test_valid_docx_upload(client, setup_upload_env, db_session):
    env = setup_upload_env
    docx_bytes = create_valid_docx_bytes("Pembahasan arsitektur microservices")

    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("laporan.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    assert data["success"] is True

    ver = db_session.query(SubmissionVersion).filter(SubmissionVersion.id == data["versionId"]).first()
    assert ver.type == SubmissionType.DOCX
    assert "arsitektur microservices" in ver.content


def test_valid_text_submission(client, setup_upload_env, db_session):
    env = setup_upload_env
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        json={"content": "Ini jawaban teks langsung untuk tugas pemrograman web"},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    assert data["success"] is True

    ver = db_session.query(SubmissionVersion).filter(SubmissionVersion.id == data["versionId"]).first()
    assert ver.type == SubmissionType.TEXT
    assert ver.content == "Ini jawaban teks langsung untuk tugas pemrograman web"


def test_empty_file_rejected(client, setup_upload_env):
    env = setup_upload_env
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("kosong.pdf", b"", "application/pdf")},
    )
    assert response.status_code == 400
    assert "kosong" in response.text.lower()


def test_corrupt_file_rejected(client, setup_upload_env):
    env = setup_upload_env
    # Corrupt PDF bytes
    corrupt_pdf = b"%PDF-1.4\nthis is definitely a broken and corrupted pdf stream"
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("rusak.pdf", corrupt_pdf, "application/pdf")},
    )
    assert response.status_code == 400
    assert "rusak" in response.text.lower() or "tidak dapat dibaca" in response.text.lower()


def test_blank_document_without_text_rejected(client, setup_upload_env):
    env = setup_upload_env
    blank_pdf = create_blank_pdf_bytes()
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("blank.pdf", blank_pdf, "application/pdf")},
    )
    assert response.status_code == 400
    assert "tidak memuat teks" in response.text.lower()


def test_file_too_large_rejected(client, setup_upload_env, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "MAX_FILE_SIZE_MB", 10)
    env = setup_upload_env
    large_file = b"%PDF-1.4\n" + (b"A" * (11 * 1024 * 1024))
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("large.pdf", large_file, "application/pdf")},
    )
    # Refused from Content-Length before the body is read (max_body_bytes).
    assert response.status_code == 413
    assert "10 mb" in response.text.lower()


def test_format_mismatch_rejected(client, setup_upload_env):
    env = setup_upload_env
    # Assignment requires PDF only, but DOCX is uploaded
    docx_bytes = create_valid_docx_bytes("Konten docx")
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_pdf'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("dok.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert response.status_code == 400
    assert "hanya menerima format" in response.text.lower() or "pdf" in response.text.lower()

    # Assignment requires PDF only, but pure text is sent
    response_text = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_pdf'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        json={"content": "Hanya teks tanpa file"},
    )
    assert response_text.status_code == 400
    assert "pdf" in response_text.text.lower()


def test_submission_persistence_and_detail_reload(client, setup_upload_env, db_session):
    env = setup_upload_env
    pdf_bytes = create_valid_pdf_bytes("Versi 1 jawaban tugas")

    # Upload version 1
    res1 = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("jawaban_v1.pdf", pdf_bytes, "application/pdf")},
    )
    assert res1.status_code == 201
    sub_id = res1.json()["submissionId"]

    # Upload version 2
    pdf_bytes_v2 = create_valid_pdf_bytes("Versi 2 revisi perbaikan jawaban tugas")
    res2 = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("jawaban_v2.pdf", pdf_bytes_v2, "application/pdf")},
    )
    assert res2.status_code == 201
    data2 = res2.json()
    assert data2["versionNumber"] == 2

    # Reload submission detail via GET
    get_res = client.get(
        f"/submissions/{sub_id}",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
    )
    assert get_res.status_code == 200
    detail = get_res.json()
    assert detail["activeVersion"]["versionNumber"] == 2
    assert "Versi 2 revisi perbaikan" in detail["activeVersion"]["content"]
    assert len(detail["versions"]) == 2


def test_past_due_date_rejected(client, setup_upload_env):
    env = setup_upload_env
    pdf_bytes = create_valid_pdf_bytes("Jawaban terlambat")
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_expired'].id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("terlambat.pdf", pdf_bytes, "application/pdf")},
    )
    assert response.status_code == 400
    assert "tenggat waktu" in response.text.lower()


def test_unauthorized_student_cannot_submit(client, setup_upload_env):
    env = setup_upload_env
    pdf_bytes = create_valid_pdf_bytes("Jawaban mahasiswa lain")
    # Not enrolled student
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {env['other_token']}"},
        files={"file": ("mhs_lain.pdf", pdf_bytes, "application/pdf")},
    )
    assert response.status_code == 403
    assert "belum terdaftar" in response.text.lower()


# --- Audit 2026-11-26 -------------------------------------------------------


def _submit_pdf(client, env, token, filename="jawaban.pdf"):
    response = client.post(
        f"/classes/{env['class'].id}/assignments/{env['asg_any'].id}/submissions",
        headers={"Authorization": f"Bearer {token}"},
        files={"file": (filename, create_valid_pdf_bytes("Jawaban untuk uji unduhan"), "application/pdf")},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_file_download_refuses_version_of_another_submission(client, setup_upload_env, db_session):
    env = setup_upload_env
    db_session.add(Enrollment(classId=env["class"].id, mahasiswaId=env["mhs_other"].id, role=ClassRole.STUDENT))
    db_session.commit()

    mine = _submit_pdf(client, env, env["mhs_token"])
    theirs = _submit_pdf(client, env, env["other_token"])
    auth = {"Authorization": f"Bearer {env['mhs_token']}"}

    own = client.get(f"/submissions/{mine['submissionId']}/file?versionId={mine['versionId']}", headers=auth)
    assert own.status_code == 200

    # Access is granted on the student's own submission id; the other student's version must not leak.
    leaked = client.get(f"/submissions/{mine['submissionId']}/file?versionId={theirs['versionId']}", headers=auth)
    assert leaked.status_code == 404

    page = client.get(f"/submissions/{mine['submissionId']}/pages/1/image?versionId={theirs['versionId']}", headers=auth)
    assert page.status_code == 404


def test_file_download_with_non_latin1_name(client, setup_upload_env):
    env = setup_upload_env
    sub = _submit_pdf(client, env, env["mhs_token"], filename="Laporan – Bab 1 ✓.pdf")

    response = client.get(
        f"/submissions/{sub['submissionId']}/file",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
    )
    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    assert disposition.startswith("attachment;")
    assert "filename*=UTF-8''Laporan%20%E2%80%93%20Bab%201%20%E2%9C%93.pdf" in disposition


def _ticket(user_id, class_id, assignment_id, purpose="submission", lifetime=300, issued_ago=0, path=None):
    """An upload ticket as the BFF issues it (apps/frontend/src/server/auth/internal.ts)."""
    import jwt

    from app.config import settings

    suffix = {"submission": "submissions", "scan-page": "submissions/ocr-scan", "reference-document": "reference-documents"}
    now = int(datetime.now().timestamp()) - issued_ago
    payload = {
        "sub": user_id,
        "id": user_id,
        "scope": "upload",
        "purpose": purpose,
        "assignmentId": assignment_id,
        "classId": class_id,
        "path": path or f"/classes/{class_id}/assignments/{assignment_id}/{suffix[purpose]}",
        "iat": now,
        "exp": now + lifetime,
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
    }
    return {"Authorization": "Bearer " + jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")}


def _pdf_file():
    return {"file": ("a.pdf", create_valid_pdf_bytes("Jawaban unggah langsung"), "application/pdf")}


def test_upload_ticket_opens_only_its_own_path(client, setup_upload_env):
    env = setup_upload_env
    cid, aid = env["class"].id, env["asg_any"].id
    path = f"/classes/{cid}/assignments/{aid}/submissions"
    headers = _ticket(env["mhs"].id, cid, aid)

    ok = client.post(path, headers=headers, files=_pdf_file())
    assert ok.status_code == 201, ok.text

    # Not a session: every other endpoint refuses it.
    assert client.get("/auth/me", headers=headers).status_code == 401
    assert client.get(path, headers=headers).status_code == 401  # list endpoint uses get_current_user

    # Bound to its assignment: the same ticket on another assignment's upload is refused.
    other = client.post(f"/classes/{cid}/assignments/{env['asg_pdf'].id}/submissions", headers=headers, files=_pdf_file())
    assert other.status_code == 401


def test_upload_ticket_for_another_assignment_is_refused(client, setup_upload_env):
    env = setup_upload_env
    cid = env["class"].id
    # Issued for asg_pdf but presented on asg_any (path and assignmentId both disagree).
    headers = _ticket(env["mhs"].id, cid, env["asg_pdf"].id)
    response = client.post(f"/classes/{cid}/assignments/{env['asg_any'].id}/submissions", headers=headers, files=_pdf_file())
    assert response.status_code == 401
    # A forged path that matches but an assignmentId that does not is refused too.
    forged = _ticket(
        env["mhs"].id, cid, env["asg_pdf"].id, path=f"/classes/{cid}/assignments/{env['asg_any'].id}/submissions"
    )
    response = client.post(f"/classes/{cid}/assignments/{env['asg_any'].id}/submissions", headers=forged, files=_pdf_file())
    assert response.status_code == 401


def test_expired_or_long_lived_upload_ticket_is_refused(client, setup_upload_env):
    env = setup_upload_env
    cid, aid = env["class"].id, env["asg_any"].id
    path = f"/classes/{cid}/assignments/{aid}/submissions"

    expired = _ticket(env["mhs"].id, cid, aid, issued_ago=600)  # expired 5 minutes ago
    assert client.post(path, headers=expired, files=_pdf_file()).status_code == 401

    long_lived = _ticket(env["mhs"].id, cid, aid, lifetime=3600)  # tickets live 5 minutes at most
    assert client.post(path, headers=long_lived, files=_pdf_file()).status_code == 401


def test_upload_ticket_of_another_user_gives_no_access(client, setup_upload_env):
    env = setup_upload_env
    cid, aid = env["class"].id, env["asg_any"].id
    # A valid ticket, but its owner is not enrolled in the class: the ticket grants nothing extra.
    headers = _ticket(env["mhs_other"].id, cid, aid)
    response = client.post(f"/classes/{cid}/assignments/{aid}/submissions", headers=headers, files=_pdf_file())
    assert response.status_code == 403
    assert "belum terdaftar" in response.text.lower()


def test_upload_ticket_purpose_must_match_the_endpoint(client, setup_upload_env):
    env = setup_upload_env
    cid, aid = env["class"].id, env["asg_any"].id
    # A scan-page ticket presented for a document submission (path forced to match).
    headers = _ticket(env["mhs"].id, cid, aid, purpose="scan-page", path=f"/classes/{cid}/assignments/{aid}/submissions")
    response = client.post(f"/classes/{cid}/assignments/{aid}/submissions", headers=headers, files=_pdf_file())
    assert response.status_code == 401

    # The right purpose opens the scan endpoint (no image sent, so the request itself is refused as 400).
    scan = _ticket(env["mhs"].id, cid, aid, purpose="scan-page")
    response = client.post(f"/classes/{cid}/assignments/{aid}/submissions/ocr-scan", headers=scan, data={"pageNumber": "1"})
    assert response.status_code == 400, response.text


def test_reference_document_ticket_is_for_the_class_lecturer(client, setup_upload_env):
    env = setup_upload_env
    cid, aid = env["class"].id, env["asg_any"].id
    path = f"/classes/{cid}/assignments/{aid}/reference-documents"

    lecturer = _ticket(env["dosen"].id, cid, aid, purpose="reference-document")
    ok = client.post(path, headers=lecturer, files=_pdf_file(), data={"sourceType": "MATERIAL"})
    assert ok.status_code == 202, ok.text

    student = _ticket(env["mhs"].id, cid, aid, purpose="reference-document")
    assert client.post(path, headers=student, files=_pdf_file()).status_code == 403


def test_direct_upload_larger_than_the_limit_is_refused_before_reading(client, setup_upload_env, monkeypatch):
    from app.config import settings

    env = setup_upload_env
    cid, aid = env["class"].id, env["asg_any"].id
    monkeypatch.setattr(settings, "MAX_FILE_SIZE_MB", 1)
    big = b"%PDF-1.4\n" + b"0" * (3 * 1024 * 1024)  # 3 MB > 1 MB + 1 MB multipart allowance

    response = client.post(
        f"/classes/{cid}/assignments/{aid}/submissions",
        headers=_ticket(env["mhs"].id, cid, aid),
        files={"file": ("besar.pdf", big, "application/pdf")},
    )
    assert response.status_code == 413
    assert "1 MB" in response.json()["detail"]

    # Just over the file limit but within the multipart allowance: the real size check refuses it.
    almost = b"%PDF-1.4\n" + b"0" * (1024 * 1024 + 10)
    response = client.post(
        f"/classes/{cid}/assignments/{aid}/submissions",
        headers=_ticket(env["mhs"].id, cid, aid),
        files={"file": ("besar.pdf", almost, "application/pdf")},
    )
    assert response.status_code == 400
    assert "melebihi batas" in response.text


def test_due_date_with_timezone_is_enforced_in_utc(client, setup_upload_env, db_session):
    from datetime import UTC, timezone

    env = setup_upload_env
    wib = timezone(timedelta(hours=7))
    # One hour ago, written as Jakarta wall-clock time. Stored without conversion it would read
    # as seven hours in the future and the late answer would be accepted.
    due = (datetime.now(UTC) - timedelta(hours=1)).astimezone(wib)
    asg = Assignment(
        classId=env["class"].id,
        title="Tugas WIB",
        instructions="Tenggat dalam WIB",
        submissionType=SubmissionType.ANY,
        status=AssignmentStatus.PUBLISHED,
        dueDate=due,
        allowLateSubmission=False,
    )
    db_session.add(asg)
    db_session.commit()

    response = client.post(
        f"/classes/{env['class'].id}/assignments/{asg.id}/submissions",
        headers={"Authorization": f"Bearer {env['mhs_token']}"},
        files={"file": ("telat.pdf", create_valid_pdf_bytes("Jawaban telat"), "application/pdf")},
    )
    assert response.status_code == 400
    assert "tenggat waktu" in response.text.lower()

    detail = client.get(
        f"/classes/{env['class'].id}/assignments/{asg.id}",
        headers={"Authorization": f"Bearer {env['dosen_token']}"},
    )
    assert detail.status_code == 200
    # Sent with an explicit offset, so a browser in any timezone shows the right local time.
    assert detail.json()["dueDate"].endswith("+00:00")
