import hashlib
import logging
import re
from typing import Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    UploadFile,
    status,
)
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models.enums import (
    AssignmentStatus,
    ClassRole,
    DocumentStatus,
    Role,
    SourceType,
)
from app.models.models import (
    Assignment,
    Class,
    Document,
    DocumentChunk,
    DocumentVersion,
    Enrollment,
    ReferenceSetDocument,
    ReferenceSetVersion,
    Rubric,
    RubricCriterion,
    Submission,
    SubmissionVersion,
    User,
)
from app.schemas.assignment_schemas import (
    CreateAssignmentSchema,
    UpdateAssignmentSchema,
)
from app.security.dependencies import PURPOSE_REFERENCE_DOCUMENT, get_current_user, upload_user
from app.security.rate_limit import rate_limit
from app.services.chunker_service import chunk_text
from app.services.extractor_service import (
    DocumentValidationError,
    check_zip_package,
    extract_text_from_buffer,
)
from app.services.observability import record_activity
from app.services.storage_service import storage

logger = logging.getLogger(__name__)
assignments_router = APIRouter(tags=["assignments"])

MAX_REFERENCE_FILE_BYTES = 10 * 1024 * 1024
DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _sanitize_original_filename(filename: str | None, fallback: str = "document.pdf") -> str:
    raw = (filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    cleaned = re.sub(r"[\x00-\x1f\x7f]", "", raw).strip()
    return (cleaned or fallback)[:255]


def _validate_reference_document(filename: str | None, file_bytes: bytes) -> tuple[str, str, str]:
    """Validate uploaded reference document before persisting it.

    Returns ``(safe_original_name, canonical_mime_type, kind)``. Never trusts browser Content-Type.
    """
    if len(file_bytes) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File yang diunggah kosong")
    if len(file_bytes) > MAX_REFERENCE_FILE_BYTES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Ukuran file maksimal 10MB")

    safe_name = _sanitize_original_filename(filename, fallback="")
    lower = safe_name.lower()
    if lower.endswith(".pdf"):
        if not file_bytes.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="File bukan merupakan dokumen PDF yang valid",
            )
        return safe_name, "application/pdf", "PDF"
    if lower.endswith(".docx"):
        if not file_bytes.startswith(b"PK\x03\x04"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="File bukan merupakan dokumen DOCX yang valid",
            )
        try:
            check_zip_package(file_bytes, "DOCX")
        except DocumentValidationError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return safe_name, DOCX_MIME_TYPE, "DOCX"

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Format file tidak didukung. Harap unggah file .pdf atau .docx",
    )


def _reference_error_message(exc: Exception) -> str:
    if isinstance(exc, DocumentValidationError):
        return str(exc)
    return "Gagal memproses dokumen. Pastikan file PDF/DOCX valid lalu coba lagi."


def process_document_version_background(db_session_factory, version_id: str):
    """Background task to extract and chunk reference documents."""
    db: Session = db_session_factory()
    try:
        version = db.query(DocumentVersion).filter(DocumentVersion.id == version_id).first()
        if not version:
            return

        version.extractionStatus = DocumentStatus.EXTRACTING
        db.commit()

        # Read file from storage
        file_bytes = storage.get_sync(version.objectKey)

        orig_name = (version.originalName or "").lower()
        ext = "PDF" if version.mimeType == "application/pdf" or orig_name.endswith(".pdf") else "DOCX"
        text = extract_text_from_buffer(file_bytes, ext)

        if not text.strip():
            version.extractionStatus = DocumentStatus.FAILED
            version.errorMessage = "Tidak ada teks yang dapat diekstrak dari dokumen"
            db.commit()
            return

        # Chunk text
        chunks = chunk_text(text, max_chunk_chars=1200, overlap_chars=150)
        for c in chunks:
            doc_chunk = DocumentChunk(
                documentVersionId=version.id,
                chunkIndex=c["chunkIndex"],
                tokenEstimate=c["tokenEstimate"],
                rawText=c["rawText"],
                normalizedText=c["normalizedText"],
                locator=c["locator"],
                checksum=c["checksum"],
            )
            db.add(doc_chunk)

        version.extractionStatus = DocumentStatus.REVIEW_REQUIRED
        db.commit()
    except Exception as e:
        db.rollback()
        logger.exception("Reference document processing failed for version %s", version_id)
        try:
            ver = db.query(DocumentVersion).filter(DocumentVersion.id == version_id).first()
            if ver:
                ver.extractionStatus = DocumentStatus.FAILED
                ver.errorMessage = _reference_error_message(e)
                db.commit()
        except Exception:
            pass
    finally:
        db.close()


def _version_summary_loader():
    """Load a submission's versions without their (large) answer text: lists only show number, type and time."""
    return selectinload(Submission.versions).load_only(
        SubmissionVersion.id,
        SubmissionVersion.submissionId,
        SubmissionVersion.versionNumber,
        SubmissionVersion.type,
        SubmissionVersion.fileUrl,
        SubmissionVersion.fileName,
        SubmissionVersion.submittedAt,
    )


@assignments_router.get("/classes/{class_id}/assignments")
def list_assignments(
    class_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    is_dosen = cls.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    is_privileged = is_dosen or is_assistant

    if not is_privileged and not enrollment:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    query = db.query(Assignment).filter(Assignment.classId == class_id)
    if not is_privileged:
        query = query.filter(Assignment.status != AssignmentStatus.DRAFT)

    assignments = (
        query.options(selectinload(Assignment.rubric).selectinload(Rubric.criteria))
        .order_by(Assignment.dueDate.asc())
        .all()
    )

    # Every task's submissions, grades and version list in three queries, not three per task.
    sub_query = (
        db.query(Submission)
        .options(selectinload(Submission.grades), _version_summary_loader())
        .filter(Submission.assignmentId.in_([a.id for a in assignments]))
    )
    if not is_privileged:
        sub_query = sub_query.filter(Submission.mahasiswaId == current_user.id)
    subs_by_assignment: dict[str, list[Submission]] = {}
    for sub in sub_query.all():
        subs_by_assignment.setdefault(sub.assignmentId, []).append(sub)

    result = []
    for a in assignments:
        subs = subs_by_assignment.get(a.id, [])

        subs_data = []
        for s in subs:
            grades_data = []
            for g in s.grades:
                if is_privileged or g.status == "RELEASED":
                    grades_data.append(
                        {
                            "id": g.id,
                            "status": g.status,
                            "finalScore": g.finalScore,
                            "finalFeedback": g.finalFeedback,
                            "isAIAssisted": g.isAIAssisted,
                            "createdAt": g.createdAt.isoformat() if g.createdAt else None,
                        }
                    )

            released_grade = next((g for g in grades_data if g["id"] == s.releasedGradeId), None)

            subs_data.append(
                {
                    "id": s.id,
                    "assignmentId": s.assignmentId,
                    "userId": s.mahasiswaId,
                    "activeVersionId": s.activeVersionId,
                    "releasedGradeId": s.releasedGradeId,
                    "createdAt": s.createdAt.isoformat() if s.createdAt else None,
                    "grades": grades_data,
                    "released": released_grade,
                    "versions": [
                        {
                            "id": v.id,
                            "versionNumber": v.versionNumber,
                            "type": v.type.value if hasattr(v.type, "value") else str(v.type),
                            "submittedAt": v.submittedAt.isoformat() if v.submittedAt else None,
                        }
                        for v in s.versions
                    ],
                }
            )

        # Rubric criteria with public/private filtering
        rubric_data = None
        if a.rubric:
            rubric_data = {
                "id": a.rubric.id,
                "title": a.rubric.title,
                "criteria": [
                    {
                        "id": cr.id,
                        "label": cr.label,
                        "description": cr.description,
                        "maxScore": cr.maxScore,
                        "weight": cr.weight,
                        "rubricId": cr.rubricId,
                    }
                    for cr in a.rubric.criteria
                ],
            }

        result.append(
            {
                "id": a.id,
                "title": a.title,
                "instructions": a.instructions,
                "submissionType": a.submissionType.value
                if hasattr(a.submissionType, "value")
                else str(a.submissionType),
                "dueDate": a.dueDate.isoformat() if a.dueDate else None,
                "maxScore": a.maxScore,
                "allowLateSubmission": a.allowLateSubmission,
                "status": a.status.value if hasattr(a.status, "value") else str(a.status),
                "createdAt": a.createdAt.isoformat() if a.createdAt else None,
                "classId": a.classId,
                "rubricId": a.rubricId,
                "rubric": rubric_data,
                "submissions": subs_data,
                "_count": {"submissions": len(subs)},
            }
        )

    return result


@assignments_router.post("/classes/{class_id}/assignments", status_code=status.HTTP_201_CREATED)
def create_assignment(
    class_id: str,
    req: CreateAssignmentSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.DOSEN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Hanya dosen yang dapat membuat tugas")

    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls or cls.dosenId != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Kelas tidak ditemukan atau Anda bukan pengajar di kelas ini",
        )

    rubric_id = req.rubricId
    if rubric_id:
        rubric = db.query(Rubric).filter(Rubric.id == rubric_id, Rubric.classId == class_id).first()
        if not rubric:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Rubrik yang dipilih tidak ditemukan di kelas ini",
            )
    else:
        rubric_id = None

    new_assign = Assignment(
        classId=class_id,
        title=req.title,
        instructions=req.instructions,
        submissionType=req.submissionType,
        dueDate=req.dueDate,
        maxScore=req.maxScore,
        allowLateSubmission=req.allowLateSubmission,
        rubricId=rubric_id,
        status=req.status,
    )
    db.add(new_assign)
    db.commit()
    db.refresh(new_assign)
    record_activity(
        action="ASSIGNMENT_CREATE",
        actor=current_user,
        target_type="ASSIGNMENT",
        target_id=str(new_assign.id),
        meta={"classId": class_id, "title": str(new_assign.title)},
    )

    return {
        "id": new_assign.id,
        "title": new_assign.title,
        "instructions": new_assign.instructions,
        "submissionType": new_assign.submissionType.value
        if hasattr(new_assign.submissionType, "value")
        else str(new_assign.submissionType),
        "dueDate": new_assign.dueDate.isoformat() if new_assign.dueDate else None,
        "maxScore": new_assign.maxScore,
        "allowLateSubmission": new_assign.allowLateSubmission,
        "status": new_assign.status.value if hasattr(new_assign.status, "value") else str(new_assign.status),
        "classId": new_assign.classId,
        "rubricId": new_assign.rubricId,
        "createdAt": new_assign.createdAt.isoformat() if new_assign.createdAt else None,
    }


@assignments_router.get("/classes/{class_id}/assignments/{assignment_id}")
def get_assignment_detail(
    class_id: str,
    assignment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    is_dosen = cls.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    is_privileged = is_dosen or is_assistant

    if not is_privileged and not enrollment:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    query = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id)
    if not is_privileged:
        query = query.filter(Assignment.status != AssignmentStatus.DRAFT)

    a = query.first()
    if not a:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    versions_loader = _version_summary_loader() if is_privileged else selectinload(Submission.versions)
    loaders = [selectinload(Submission.grades), versions_loader, selectinload(Submission.user)]
    if is_privileged:
        loaders.append(selectinload(Submission.evaluations))
    sub_query = db.query(Submission).options(*loaders).filter(Submission.assignmentId == a.id)
    if not is_privileged:
        sub_query = sub_query.filter(Submission.mahasiswaId == current_user.id)
    subs = sub_query.all()

    subs_data = []
    for s in subs:
        grades_data = []
        for g in s.grades:
            if is_privileged or g.status == "RELEASED":
                grades_data.append(
                    {
                        "id": g.id,
                        "status": g.status,
                        "finalScore": g.finalScore,
                        "finalFeedback": g.finalFeedback,
                        "isAIAssisted": g.isAIAssisted,
                        "createdAt": g.createdAt.isoformat() if g.createdAt else None,
                    }
                )

        released_grade = next((g for g in grades_data if g["id"] == s.releasedGradeId), None)

        evals_data = []
        if is_privileged:
            for ev in s.evaluations:
                evals_data.append(
                    {
                        "id": ev.id,
                        "versionId": ev.versionId,
                        # No rawModelOutput: nothing shows it, and it was most of this response.
                        "perCriterionScore": ev.perCriterionScore,
                        "suggestedTotalScore": ev.suggestedTotalScore,
                        "suggestedFeedback": ev.suggestedFeedback,
                        "tokenUsage": ev.tokenUsage,
                        "status": ev.status,
                        "createdAt": ev.createdAt.isoformat() if ev.createdAt else None,
                    }
                )

        subs_data.append(
            {
                "id": s.id,
                "assignmentId": s.assignmentId,
                "userId": s.mahasiswaId,
                "user": {
                    "id": s.user.id,
                    "name": s.user.name,
                    "email": s.user.email,
                }
                if s.user
                else None,
                "activeVersionId": s.activeVersionId,
                "releasedGradeId": s.releasedGradeId,
                "createdAt": s.createdAt.isoformat() if s.createdAt else None,
                "grades": grades_data,
                "released": released_grade,
                "evaluations": evals_data,
                "versions": [
                    {
                        "id": v.id,
                        "versionNumber": v.versionNumber,
                        "type": v.type.value if hasattr(v.type, "value") else str(v.type),
                        "fileUrl": v.fileUrl,
                        "fileName": v.fileName,
                        # A student needs their own text to edit it; the lecturer's list never shows it
                        # (the review page loads it), and it was most of this response.
                        **({} if is_privileged else {"content": v.content}),
                        "submittedAt": v.submittedAt.isoformat() if v.submittedAt else None,
                    }
                    for v in s.versions
                ],
            }
        )

    rubric_data = None
    if a.rubric:
        crit_list = []
        for cr in a.rubric.criteria:
            item = {
                "id": cr.id,
                "label": cr.label,
                "description": cr.description,
                "maxScore": cr.maxScore,
                "weight": cr.weight,
                "rubricId": cr.rubricId,
            }
            if is_privileged:
                item["expectedAnswer"] = cr.expectedAnswer
                item["answerKey"] = cr.answerKey
                item["material"] = cr.material
            crit_list.append(item)

        rubric_data = {
            "id": a.rubric.id,
            "title": a.rubric.title,
            "criteria": crit_list,
        }

    return {
        "id": a.id,
        "title": a.title,
        "instructions": a.instructions,
        "submissionType": a.submissionType.value if hasattr(a.submissionType, "value") else str(a.submissionType),
        "dueDate": a.dueDate.isoformat() if a.dueDate else None,
        "maxScore": a.maxScore,
        "allowLateSubmission": a.allowLateSubmission,
        "allowScan": a.allowScan,
        "status": a.status.value if hasattr(a.status, "value") else str(a.status),
        "createdAt": a.createdAt.isoformat() if a.createdAt else None,
        "classId": a.classId,
        "rubricId": a.rubricId,
        "class": {
            "id": cls.id,
            "name": cls.name,
            "subject": cls.subject,
            "dosenId": cls.dosenId,
            "dosen": {"id": cls.dosen.id, "name": cls.dosen.name, "email": cls.dosen.email} if cls.dosen else None,
            "enrollments": [
                {
                    "id": e.id,
                    "userId": e.mahasiswaId,
                    "role": e.role.value if hasattr(e.role, "value") else str(e.role),
                    "user": {
                        "id": e.user.id,
                        "name": e.user.name,
                        "email": e.user.email,
                    }
                    if e.user
                    else None,
                }
                for e in db.query(Enrollment)
                .options(selectinload(Enrollment.user))
                .filter(Enrollment.classId == cls.id)
            ],
        },
        "rubric": rubric_data,
        "submissions": subs_data,
    }


@assignments_router.get("/classes/{class_id}/assignments/{assignment_id}/result")
def get_assignment_result(
    class_id: str,
    assignment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == current_user.id).first()
    )
    if not enrollment:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    submission = (
        db.query(Submission)
        .filter(Submission.assignmentId == assignment_id, Submission.mahasiswaId == current_user.id)
        .first()
    )
    if not submission or submission.assignment.classId != class_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hasil tidak ditemukan")

    released_grade = next(
        (g for g in submission.grades if g.id == submission.releasedGradeId and g.status == "RELEASED"),
        None,
    )
    if not released_grade:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nilai belum dirilis")

    # Safe public criteria
    public_criteria = []
    if submission.assignment.rubric:
        for cr in submission.assignment.rubric.criteria:
            public_criteria.append(
                {
                    "id": cr.id,
                    "label": cr.label,
                    "description": cr.description,
                    "maxScore": cr.maxScore,
                    "weight": cr.weight,
                    "rubricId": cr.rubricId,
                }
            )

    return {
        "submission": {
            "id": submission.id,
            "assignmentId": submission.assignmentId,
            "userId": submission.mahasiswaId,
            "activeVersionId": submission.activeVersionId,
            "releasedGradeId": submission.releasedGradeId,
            "createdAt": submission.createdAt.isoformat() if submission.createdAt else None,
            "assignment": {
                "id": submission.assignment.id,
                "title": submission.assignment.title,
                "maxScore": submission.assignment.maxScore,
                "classId": submission.assignment.classId,
                "class": {
                    "id": submission.assignment.class_.id,
                    "name": submission.assignment.class_.name,
                    "dosen": {
                        "name": submission.assignment.class_.dosen.name if submission.assignment.class_.dosen else ""
                    },
                },
                "rubric": {
                    "id": submission.assignment.rubric.id if submission.assignment.rubric else None,
                    "title": submission.assignment.rubric.title if submission.assignment.rubric else "",
                    "criteria": public_criteria,
                }
                if submission.assignment.rubric
                else None,
            },
        },
        "grade": {
            "id": released_grade.id,
            "finalScore": released_grade.finalScore,
            "finalFeedback": released_grade.finalFeedback,
            "isAIAssisted": released_grade.isAIAssisted,
            "status": released_grade.status,
            "createdAt": released_grade.createdAt.isoformat() if released_grade.createdAt else None,
            # Only the lecturer's final decision per criterion — never AI scores or AI feedback.
            "criteria": [
                {
                    "criterionId": item.get("criterionId"),
                    "finalScore": item.get("finalScore"),
                    "finalFeedback": item.get("finalFeedback"),
                }
                for item in (released_grade.perCriterionFinal or [])
                if isinstance(item, dict)
            ],
        },
    }


@assignments_router.patch("/classes/{class_id}/assignments/{assignment_id}")
def update_assignment(
    class_id: str,
    assignment_id: str,
    req: UpdateAssignmentSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.DOSEN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls or cls.dosenId != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    if req.rubricId:
        rubric = db.query(Rubric).filter(Rubric.id == req.rubricId, Rubric.classId == class_id).first()
        if not rubric:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Rubrik tidak tersedia di kelas ini",
            )
        assignment.rubricId = req.rubricId

    if req.title is not None:
        assignment.title = req.title
    if req.instructions is not None:
        assignment.instructions = req.instructions
    if req.submissionType is not None:
        assignment.submissionType = req.submissionType
    if req.dueDate is not None:
        assignment.dueDate = req.dueDate
    if req.maxScore is not None:
        assignment.maxScore = req.maxScore
    if req.allowLateSubmission is not None:
        assignment.allowLateSubmission = req.allowLateSubmission
    if req.status is not None:
        assignment.status = req.status

    db.commit()
    db.refresh(assignment)
    record_activity(
        action="ASSIGNMENT_UPDATE",
        actor=current_user,
        target_type="ASSIGNMENT",
        target_id=str(assignment.id),
        meta={
            "classId": class_id,
            "status": assignment.status.value if hasattr(assignment.status, "value") else str(assignment.status),
        },
    )

    return {
        "id": assignment.id,
        "title": assignment.title,
        "instructions": assignment.instructions,
        "submissionType": assignment.submissionType.value
        if hasattr(assignment.submissionType, "value")
        else str(assignment.submissionType),
        "dueDate": assignment.dueDate.isoformat() if assignment.dueDate else None,
        "maxScore": assignment.maxScore,
        "allowLateSubmission": assignment.allowLateSubmission,
        "status": assignment.status.value if hasattr(assignment.status, "value") else str(assignment.status),
        "classId": assignment.classId,
        "rubricId": assignment.rubricId,
    }


@assignments_router.delete("/classes/{class_id}/assignments/{assignment_id}")
def delete_assignment(
    class_id: str,
    assignment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.DOSEN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls or cls.dosenId != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    a_id = str(assignment.id)
    a_title = str(assignment.title)
    db.delete(assignment)
    db.commit()
    record_activity(
        action="ASSIGNMENT_DELETE",
        actor=current_user,
        target_type="ASSIGNMENT",
        target_id=a_id,
        meta={"classId": class_id, "title": a_title},
    )

    return {"success": True, "message": "Tugas berhasil dihapus"}


@assignments_router.post(
    "/classes/{class_id}/assignments/{assignment_id}/reference-documents",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(rate_limit("reference-upload", max_requests=30, window_seconds=600))],
)
async def upload_reference_document(
    class_id: str,
    assignment_id: str,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    sourceType: str = Form("MATERIAL"),
    # Straight from the browser with an upload ticket, or through the frontend in local setups.
    current_user: User = Depends(upload_user(PURPOSE_REFERENCE_DOCUMENT)),
    db: Session = Depends(get_db),
):
    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    is_dosen = cls.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    if not is_dosen and not is_assistant:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    file_bytes = await file.read()
    safe_name, canonical_mime, _kind = _validate_reference_document(file.filename, file_bytes)

    checksum = hashlib.sha256(file_bytes).hexdigest()
    object_key = storage.save_sync(safe_name, file_bytes)

    source_enum = SourceType.ANSWER_KEY if sourceType == "ANSWER_KEY" else SourceType.MATERIAL

    # Find or create Document
    doc = db.query(Document).filter(Document.assignmentId == assignment_id, Document.sourceType == source_enum).first()
    if not doc:
        doc = Document(
            assignmentId=assignment_id,
            ownerId=current_user.id,
            sourceType=source_enum,
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)

    latest_ver = (
        db.query(DocumentVersion)
        .filter(DocumentVersion.documentId == doc.id)
        .order_by(DocumentVersion.versionNumber.desc())
        .first()
    )
    next_ver_num = (latest_ver.versionNumber + 1) if latest_ver else 1

    version = DocumentVersion(
        documentId=doc.id,
        versionNumber=next_ver_num,
        objectKey=object_key,
        originalName=safe_name,
        mimeType=canonical_mime,
        checksum=checksum,
        size=len(file_bytes),
        extractionStatus=DocumentStatus.UPLOADED,
    )
    db.add(version)
    db.commit()
    db.refresh(version)

    # Queue background parsing
    from app.database import SessionLocal

    background_tasks.add_task(process_document_version_background, SessionLocal, version.id)

    return {
        "success": True,
        "documentId": doc.id,
        "versionId": version.id,
        "versionNumber": version.versionNumber,
        "status": version.extractionStatus.value,
    }


@assignments_router.post(
    "/classes/{class_id}/assignments/{assignment_id}/reference-sets", status_code=status.HTTP_201_CREATED
)
def create_reference_set(
    class_id: str,
    assignment_id: str,
    payload: dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.DOSEN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    cls = db.query(Class).filter(Class.id == class_id).first()
    if not cls or cls.dosenId != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    doc_ids = payload.get("documentVersionIds")
    if not isinstance(doc_ids, list) or len(doc_ids) < 1 or len(doc_ids) > 20:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Pilih 1–20 versi dokumen yang valid")

    unique_doc_ids = list(set(doc_ids))
    valid_docs = (
        db.query(DocumentVersion)
        .join(Document, Document.id == DocumentVersion.documentId)
        .filter(DocumentVersion.id.in_(unique_doc_ids), Document.assignmentId == assignment_id)
        .all()
    )
    if len(valid_docs) != len(unique_doc_ids):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Dokumen harus berasal dari tugas ini")

    latest_set = (
        db.query(ReferenceSetVersion)
        .filter(ReferenceSetVersion.assignmentId == assignment_id)
        .order_by(ReferenceSetVersion.versionNumber.desc())
        .first()
    )
    next_set_num = (latest_set.versionNumber + 1) if latest_set else 1

    ref_set = ReferenceSetVersion(
        assignmentId=assignment_id,
        versionNumber=next_set_num,
    )
    db.add(ref_set)
    db.commit()
    db.refresh(ref_set)

    for vid in unique_doc_ids:
        link = ReferenceSetDocument(referenceSetId=ref_set.id, documentVersionId=vid)
        db.add(link)
    db.commit()

    return {
        "id": ref_set.id,
        "assignmentId": ref_set.assignmentId,
        "versionNumber": ref_set.versionNumber,
        "documents": [{"documentVersionId": vid} for vid in unique_doc_ids],
    }


def _iso(value: Any) -> str | None:
    return value.isoformat() if value else None


def _enum_text(value: Any) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _criterion_brief(cr: RubricCriterion) -> dict[str, Any]:
    return {
        "id": cr.id,
        "label": cr.label,
        "description": cr.description,
        "maxScore": cr.maxScore,
        "weight": cr.weight,
        "rubricId": cr.rubricId,
    }


def _assignment_rubric(a: Assignment) -> dict[str, Any] | None:
    if not a.rubric:
        return None
    return {
        "id": a.rubric.id,
        "title": a.rubric.title,
        "criteria": [_criterion_brief(cr) for cr in a.rubric.criteria],
    }


def _lecturer_overview(db: Session, user: User) -> dict[str, Any]:
    classes = (
        db.query(Class)
        .filter(Class.dosenId == user.id, Class.isArchived.is_(False))
        .order_by(Class.createdAt.desc())
        .all()
    )
    rubrics = (
        db.query(Rubric)
        .join(Class, Class.id == Rubric.classId)
        .filter(Class.dosenId == user.id)
        .order_by(Rubric.createdAt.desc())
        .all()
    )

    classes_data = []
    for c in classes:
        assigns_data = []
        for a in c.assignments:
            sub_count = db.query(Submission).filter(Submission.assignmentId == a.id).count()
            assigns_data.append(
                {
                    "id": a.id,
                    "title": a.title,
                    "instructions": a.instructions,
                    "dueDate": _iso(a.dueDate),
                    "maxScore": a.maxScore,
                    "status": _enum_text(a.status),
                    "classId": a.classId,
                    "rubricId": a.rubricId,
                    "createdAt": _iso(a.createdAt),
                    "rubric": _assignment_rubric(a),
                    "_count": {"submissions": sub_count},
                }
            )
        classes_data.append(
            {
                "id": c.id,
                "name": c.name,
                "subject": c.subject,
                "assignments": assigns_data,
                "_count": {
                    "enrollments": len(c.enrollments),
                    "assignments": len(c.assignments),
                },
            }
        )

    rubrics_data = [
        {
            "id": r.id,
            "title": r.title,
            "classId": r.classId,
            "createdAt": _iso(r.createdAt),
            "class": {"id": r.class_.id, "name": r.class_.name} if r.class_ else None,
            "_count": {"assignments": len(r.assignments)},
            "criteria": [_criterion_brief(cr) for cr in r.criteria],
        }
        for r in rubrics
    ]
    return {"role": "DOSEN", "classes": classes_data, "rubrics": rubrics_data}


def _student_submission(sub: Submission) -> dict[str, Any]:
    """A student's own submission, with only the grade the lecturer released."""
    released_grade = next(
        (g for g in sub.grades if g.id == sub.releasedGradeId and g.status == "RELEASED"),
        None,
    )
    return {
        "id": sub.id,
        "assignmentId": sub.assignmentId,
        "userId": sub.mahasiswaId,
        "activeVersionId": sub.activeVersionId,
        "releasedGradeId": sub.releasedGradeId,
        "createdAt": _iso(sub.createdAt),
        "grades": [
            {
                "id": released_grade.id,
                "finalScore": released_grade.finalScore,
                "finalFeedback": released_grade.finalFeedback,
                "isAIAssisted": released_grade.isAIAssisted,
                "createdAt": _iso(released_grade.createdAt),
            }
        ]
        if released_grade
        else [],
        "versions": [
            {
                "id": v.id,
                "versionNumber": v.versionNumber,
                "type": _enum_text(v.type),
                "submittedAt": _iso(v.submittedAt),
            }
            for v in sub.versions
        ],
    }


def _student_overview(db: Session, user: User) -> dict[str, Any]:
    enrollments = db.query(Enrollment).filter(Enrollment.mahasiswaId == user.id).all()

    enrollments_data = []
    for e in enrollments:
        c = e.class_
        assigns_data = []
        for a in c.assignments:
            if a.status != AssignmentStatus.PUBLISHED:
                continue
            sub = (
                db.query(Submission).filter(Submission.assignmentId == a.id, Submission.mahasiswaId == user.id).first()
            )
            assigns_data.append(
                {
                    "id": a.id,
                    "title": a.title,
                    "dueDate": _iso(a.dueDate),
                    "maxScore": a.maxScore,
                    "status": _enum_text(a.status),
                    "classId": a.classId,
                    "rubric": _assignment_rubric(a),
                    "submissions": [_student_submission(sub)] if sub else [],
                }
            )

        enrollments_data.append(
            {
                "id": e.id,
                "role": _enum_text(e.role),
                "classId": e.classId,
                "userId": e.mahasiswaId,
                "joinedAt": _iso(e.joinedAt),
                "class": {
                    "id": c.id,
                    "name": c.name,
                    "subject": c.subject,
                    "enrollmentKey": "",
                    "assignments": assigns_data,
                },
            }
        )
    return {"role": "MAHASISWA", "enrollments": enrollments_data}


@assignments_router.get("/assignments-overview")
def get_assignments_overview(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role == Role.DOSEN:
        return _lecturer_overview(db, current_user)
    return _student_overview(db, current_user)
