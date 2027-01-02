import asyncio
import contextlib
import hashlib
import hmac
import inspect
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy import text
from sqlalchemy.orm import Session, joinedload, selectinload
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.database import SessionLocal, get_db
from app.models.enums import AssignmentStatus, ClassRole, Role, SubmissionType
from app.models.models import (
    Assignment,
    Enrollment,
    EvaluationRun,
    GradeRevision,
    Submission,
    SubmissionPage,
    SubmissionVersion,
    User,
)
from app.routers.pagination import Page, apply_page, page_params
from app.schemas.submission_schemas import FinalizeSchema, RevertFinalizeSchema
from app.security.dependencies import (
    PURPOSE_SCAN_PAGE,
    PURPOSE_SUBMISSION,
    get_current_user,
    upload_user,
)
from app.security.rate_limit import rate_limit
from app.services import grading_jobs, job_recovery, ocr_review, question_segmenter, scan_pipeline
from app.services.embedding_service import generate_embedding_result
from app.services.evaluator_service import (
    EvaluationFailedError,
    evaluate_submission,
    weighted_total,
)
from app.services.extractor_service import (
    CorruptDocumentError,
    EmptyExtractedTextError,
    InvalidFormatError,
    extract_pages_from_pdf,
    extract_text_from_buffer,
)
from app.services.observability import record_activity, record_error
from app.services.ocr_service import (
    InvalidImageFormatError,
    detect_image_format,
    max_image_bytes,
    max_pages,
    ocr_service,
)
from app.services.rubric_drafter import RubricDraftError, draft_criteria, has_usable_rubric, save_ai_rubric
from app.services.storage_service import content_disposition, storage

logger = logging.getLogger(__name__)

submissions_router = APIRouter(tags=["submissions"])


def _page_ref(user_id: str, assignment_id: str, object_key: str) -> str:
    """A page image stored at scan time, signed so only its owner can submit it for this assignment."""
    sig = hmac.new(
        settings.SECRET_KEY.encode(), f"{user_id}|{assignment_id}|{object_key}".encode(), hashlib.sha256
    ).hexdigest()[:32]
    return f"{object_key}:{sig}"


def _resolve_page_ref(user_id: str, assignment_id: str, ref: str) -> str | None:
    object_key, _, _sig = (ref or "").rpartition(":")
    if not object_key or "/" in object_key or "\\" in object_key or ".." in object_key:
        return None
    return object_key if hmac.compare_digest(_page_ref(user_id, assignment_id, object_key), ref) else None


def _user_message(exc: Exception, fallback: str) -> str:
    """Our own validation messages are written for users; a library's message is not (it can leak internals)."""
    if type(exc).__module__.startswith("app."):
        return str(exc)
    logger.warning("Upload processing failed: %s: %s", type(exc).__name__, exc)
    return fallback


def _max_upload_bytes() -> int:
    return settings.MAX_FILE_SIZE_MB * 1024 * 1024


@submissions_router.get("/classes/{class_id}/assignments/{assignment_id}/submissions")
def list_submissions(
    class_id: str,
    assignment_id: str,
    response: Response,
    page: Page = Depends(page_params),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    is_dosen = assignment.class_.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    is_privileged = is_dosen or is_assistant

    if not is_privileged and not enrollment:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Akses ditolak")
    if not is_privileged and assignment.status == AssignmentStatus.DRAFT:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    query = db.query(Submission).filter(Submission.assignmentId == assignment_id)
    if not is_privileged:
        query = query.filter(Submission.mahasiswaId == current_user.id)

    query = query.order_by(Submission.createdAt.desc(), Submission.id).options(
        joinedload(Submission.user),
        selectinload(Submission.grades),
        selectinload(Submission.versions).load_only(
            SubmissionVersion.id,
            SubmissionVersion.versionNumber,
            SubmissionVersion.type,
            SubmissionVersion.fileUrl,
            SubmissionVersion.fileName,
            SubmissionVersion.submittedAt,
        ),
        # Only what the list shows: the raw model output and retrieval data stay in the database.
        *(
            [
                selectinload(Submission.evaluations).load_only(
                    EvaluationRun.id,
                    EvaluationRun.versionId,
                    EvaluationRun.perCriterionScore,
                    EvaluationRun.suggestedTotalScore,
                    EvaluationRun.suggestedFeedback,
                    EvaluationRun.status,
                    EvaluationRun.createdAt,
                )
            ]
            if is_privileged
            else []
        ),
    )
    submissions = apply_page(query, page, response).all()

    result = []
    for s in submissions:
        grades_data = []
        for g in s.grades:
            if is_privileged or (g.status == "RELEASED" and g.id == s.releasedGradeId):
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
                        "perCriterionScore": ev.perCriterionScore,
                        "suggestedTotalScore": ev.suggestedTotalScore,
                        "suggestedFeedback": ev.suggestedFeedback,
                        "status": ev.status,
                        "createdAt": ev.createdAt.isoformat() if ev.createdAt else None,
                    }
                )

        item = {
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
            "versions": [
                {
                    "id": v.id,
                    "versionNumber": v.versionNumber,
                    "type": v.type.value if hasattr(v.type, "value") else str(v.type),
                    "fileUrl": v.fileUrl,
                    "fileName": v.fileName,
                    "submittedAt": v.submittedAt.isoformat() if v.submittedAt else None,
                }
                for v in s.versions
            ],
        }
        if is_privileged:
            item["evaluations"] = evals_data

        result.append(item)

    return result


@submissions_router.post(
    "/classes/{class_id}/assignments/{assignment_id}/submissions/ocr-scan",
    dependencies=[Depends(rate_limit("ocr-scan", max_requests=120, window_seconds=600))],
)
async def ocr_scan_preview(
    class_id: str,
    assignment_id: str,
    request: Request,
    # One page per request, straight from the browser with an upload ticket (Vercel body limit).
    current_user: User = Depends(upload_user(PURPOSE_SCAN_PAGE)),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.MAHASISWA:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Hanya mahasiswa yang dapat melakukan scan tugas",
        )

    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == current_user.id).first()
    )
    if not enrollment or enrollment.role != ClassRole.STUDENT:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Anda belum terdaftar di kelas ini")

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    if not _accepts_scan(assignment):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Fitur scan tidak diizinkan untuk penugasan ini oleh dosen. Penugasan tidak mengizinkan pengumpulan berbasis scan.",
        )

    form = await request.form()
    uploaded_files: list[UploadFile] = []

    for _key, val in form.multi_items():
        if hasattr(val, "read") and hasattr(val, "filename"):
            uploaded_files.append(val)

    if not uploaded_files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tidak ada gambar atau dokumen yang diunggah untuk dipindai OCR.",
        )

    if len(uploaded_files) > max_pages():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maksimal {max_pages()} halaman yang dapat diproses sekaligus.",
        )

    # The scan screen may send one page per request so each upload stays small; the page
    # number it sends back keeps the numbering right.
    try:
        first_page_number = max(1, int(str(form.get("pageNumber") or "1")))
    except ValueError:
        first_page_number = 1

    # Validate file size and magic bytes upfront
    file_bytes_list: list[bytes] = []
    for up_file in uploaded_files:
        f_bytes = await up_file.read()
        if len(f_bytes) > max_image_bytes():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"File {getattr(up_file, 'filename', '')} melebihi batas {settings.SCAN_MAX_IMAGE_MB}MB per halaman.",
            )
        try:
            detect_image_format(f_bytes)
        except InvalidImageFormatError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"File {getattr(up_file, 'filename', '')} bukan gambar atau PDF yang valid.",
            ) from exc
        file_bytes_list.append(f_bytes)

    pages_output: list[dict[str, Any]] = []

    first_name = (getattr(uploaded_files[0], "filename", "") or "").lower()
    if len(uploaded_files) == 1 and first_name.endswith(".pdf"):
        try:
            pdf_pages = await scan_pipeline.read_pdf(file_bytes_list[0])
        except Exception as e:
            record_error(
                source="OCR_PIPELINE",
                severity="ERROR",
                method="POST",
                route="/classes/{class_id}/assignments/{assignment_id}/submissions/ocr-scan",
                http_status=400,
                error_type=type(e).__name__,
                message=str(e),
                user_id=str(current_user.id),
                user_role=current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role),
                meta={"assignmentId": assignment_id, "kind": "pdf"},
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=_user_message(e, "PDF tidak dapat dibaca. Pastikan file tidak rusak atau terkunci kata sandi."),
            ) from e
        for p in pdf_pages:
            pages_output.append(
                {
                    "pageNumber": p["pageNumber"],
                    "filename": f"page_{p['pageNumber']}.jpg",
                    "status": p["ocrStatus"],
                    "extractedText": p["extractedText"],
                    "confirmedText": p["confirmedText"],
                    "confidence": p["confidence"],
                    "width": p["width"],
                    "height": p["height"],
                    "source": p["source"],
                    "engine": p.get("engine"),
                    "tokens": p.get("tokens", 0),
                    "error": p.get("error"),
                    "ocrMeta": ocr_review.sign_meta(
                        current_user.id,
                        assignment_id,
                        str(p["pageNumber"]),
                        ocr_review.page_meta_from_result(
                            {
                                "engine": p.get("engine"),
                                "confidence": p.get("confidence"),
                                "tokens": p.get("tokens", 0),
                                "status": p.get("ocrStatus"),
                                "text": p.get("extractedText"),
                            }
                        ),
                    ),
                }
            )
    else:
        for i, (up_file, f_bytes) in enumerate(zip(uploaded_files, file_bytes_list, strict=False)):
            page_num = first_page_number + i
            fname = getattr(up_file, "filename", f"page_{page_num}.jpg")
            res = await scan_pipeline.read_image(f_bytes, fname)
            page_ref = None
            if res.get("width") and not res.get("retake"):
                # Keep the image, so the final submission only has to send this reference.
                key = await run_in_threadpool(storage.save_sync, f"scan_page_{page_num}.jpg", f_bytes)
                page_ref = _page_ref(current_user.id, assignment_id, key)
            pages_output.append(
                {
                    "pageNumber": page_num,
                    "filename": fname,
                    "fileName": fname,
                    "status": res["status"],
                    "extractedText": res["text"],
                    "confirmedText": res["text"],
                    "confidence": res["confidence"],
                    "width": res["width"],
                    "height": res["height"],
                    "source": "IMAGE",
                    "engine": res.get("engine"),
                    "tokens": res.get("tokens", 0),
                    "pageRef": page_ref,
                    "error": res.get("error"),
                    "retake": bool(res.get("retake")),
                    "qualityIssues": res.get("qualityIssues") or [],
                    "preprocess": res.get("preprocess") or [],
                    "ocrMeta": ocr_review.sign_meta(
                        current_user.id,
                        assignment_id,
                        str(page_num),
                        ocr_review.page_meta_from_result({**res, "text": res["text"]}),
                    ),
                }
            )

    segmentation = question_segmenter.segment_pages(
        [{"pageNumber": p["pageNumber"], "text": p["confirmedText"] or ""} for p in pages_output]
    )
    total_text = "\n\n".join(p["extractedText"] for p in pages_output if p["extractedText"]).strip()
    failed_pages = [p for p in pages_output if p.get("status") == "FAILED"]
    record_activity(
        action="OCR_SCAN",
        status="FAILED" if failed_pages and len(failed_pages) == len(pages_output) else "SUCCESS",
        actor=current_user,
        target_type="ASSIGNMENT",
        target_id=assignment_id,
        meta={"pageCount": len(pages_output), "failedCount": len(failed_pages)},
    )
    if failed_pages:
        record_error(
            source="OCR_PIPELINE",
            severity="WARNING",
            method="POST",
            route="/classes/{class_id}/assignments/{assignment_id}/submissions/ocr-scan",
            http_status=200,
            error_type="OcrPageFailed",
            message=f"{len(failed_pages)} dari {len(pages_output)} halaman gagal dibaca OCR.",
            user_id=str(current_user.id),
            user_role=current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role),
            meta={"assignmentId": assignment_id, "failedCount": len(failed_pages)},
        )
    return {
        "success": True,
        "pageCount": len(pages_output),
        "totalPages": len(pages_output),
        "totalText": total_text,
        "pages": pages_output,
        "questions": segmentation,
        "ocr": scan_pipeline.engine_summary(),
    }


@submissions_router.post("/ocr/segment")
def ocr_segment(payload: dict[str, Any], current_user: User = Depends(get_current_user)):
    """Re-split the (possibly corrected) page texts per question number, for the verification screen."""
    pages = payload.get("pages")
    if not isinstance(pages, list) or len(pages) > max_pages():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Daftar halaman tidak valid.")
    clean = [
        {"pageNumber": int(p.get("pageNumber") or i + 1), "text": str(p.get("text") or "")[:100_000]}
        for i, p in enumerate(pages)
        if isinstance(p, dict)
    ]
    return question_segmenter.segment_pages(clean)


@submissions_router.get("/ocr/config")
def ocr_config(current_user: User = Depends(get_current_user)):
    """Scan limits and how pages are read, for the scan screen."""
    return scan_pipeline.engine_summary()


async def _ocr_image_pages_of_text_pdf(file_bytes: bytes) -> tuple[str, list[dict[str, Any]]] | None:
    """Text of every page, OCR included, when a PDF with a text layer also has image-only pages."""
    try:
        pages = await run_in_threadpool(extract_pages_from_pdf, file_bytes)
    except Exception:
        return None
    blank = [p for p in pages if len((p.get("text") or "").strip()) < 20]
    if not blank or len(pages) > max_pages():
        return None
    try:
        pdf_pages = await scan_pipeline.read_pdf(file_bytes)
    except Exception as exc:
        logger.warning("OCR of image pages in a text PDF failed: %s", exc)
        return None
    if not any(p.get("source") == "PDF_IMAGE_PAGE" and (p.get("extractedText") or "").strip() for p in pdf_pages):
        return None
    text = "\n\n".join(p["extractedText"].strip() for p in pdf_pages if (p.get("extractedText") or "").strip())
    return text, pdf_pages


@dataclass
class _SubmissionForm:
    """What the student sent: a scan, a document, or typed text."""

    is_scan: bool = False
    pages_meta: list[dict[str, Any]] | None = None
    page_files: dict[int, tuple[str, bytes]] = field(default_factory=dict)
    # Pages already stored by the OCR preview: page number -> storage key (reused, not re-saved).
    page_ref_keys: dict[int, str] = field(default_factory=dict)
    file_bytes: bytes | None = None
    filename: str | None = None
    content: str | None = None


@dataclass
class _PreparedVersion:
    """A validated submission, its files already in storage, ready to be recorded."""

    type: SubmissionType
    content: str
    file_url: str | None = None
    file_name: str | None = None
    raw_ocr_text: str | None = None
    is_edited: bool = False
    ocr_status: str = "NONE"
    page_count: int = 1
    # (pageNumber, storage key, file name, mime type, width, height)
    saved_pages: list[tuple[int, str, str, str, int, int]] = field(default_factory=list)
    scanned_pdf_pages: list[dict[str, Any]] | None = None


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


async def _read_upload(val: Any) -> bytes:
    data = val.read()
    return await data if inspect.isawaitable(data) else data


def _check_can_submit(db: Session, user: User, class_id: str, assignment_id: str) -> Assignment:
    if user.role != Role.MAHASISWA:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Hanya mahasiswa yang dapat mengumpulkan tugas"
        )

    enrollment = db.query(Enrollment).filter(Enrollment.classId == class_id, Enrollment.mahasiswaId == user.id).first()
    if not enrollment or enrollment.role != ClassRole.STUDENT:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Anda belum terdaftar di kelas ini")

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id, Assignment.classId == class_id).first()
    if not assignment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tugas tidak ditemukan")

    if assignment.status != AssignmentStatus.PUBLISHED:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Tugas tidak menerima pengumpulan")

    if datetime.now(UTC) > assignment.dueDate and not assignment.allowLateSubmission:
        raise _bad_request("Tenggat waktu pengumpulan tugas ini telah berakhir")

    # A released grade belongs to the version the lecturer read. A new version would silently
    # sit under that grade, so it is refused until the lecturer withdraws the release.
    graded = (
        db.query(Submission.id)
        .filter(
            Submission.assignmentId == assignment_id,
            Submission.mahasiswaId == user.id,
            Submission.releasedGradeId.isnot(None),
        )
        .first()
    )
    if graded:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Nilai tugas ini sudah dirilis, jadi jawaban tidak bisa diganti. Hubungi dosen bila perlu dibuka kembali.",
        )
    return assignment


async def _read_scan_pages(form: Any, sub: _SubmissionForm, user_id: str, assignment_id: str) -> None:
    raw_meta = form.get("pages_meta")
    if raw_meta and isinstance(raw_meta, str):
        try:
            sub.pages_meta = json.loads(raw_meta)
        except Exception as pe:
            logger.warning(f"Error parsing pages_meta JSON: {pe}")

    for key, val in form.multi_items():
        if key.startswith("page_ref_") and isinstance(val, str):
            try:
                p_num = int(key.replace("page_ref_", ""))
            except ValueError:
                continue
            object_key = _resolve_page_ref(user_id, assignment_id, val)
            if object_key is None:
                raise _bad_request(f"Referensi gambar halaman {p_num} tidak valid. Pindai ulang halaman tersebut.")
            try:
                p_bytes = await run_in_threadpool(storage.get_sync, object_key)
            except FileNotFoundError as exc:
                raise _bad_request(
                    f"Gambar halaman {p_num} sudah tidak tersedia. Pindai ulang halaman tersebut."
                ) from exc
            sub.page_files[p_num] = (f"page_{p_num}.jpg", p_bytes)
            sub.page_ref_keys[p_num] = object_key
        elif key.startswith("page_file_") and hasattr(val, "read"):
            try:
                p_num = int(key.replace("page_file_", ""))
                f_name = getattr(val, "filename", f"page_{p_num}.jpg")
                sub.page_files[p_num] = (f_name, await _read_upload(val))
            except Exception as pfe:
                logger.warning(f"Failed to read {key}: {pfe}")
        elif key in ("page_files", "files") and hasattr(val, "read"):
            p_num = len(sub.page_files) + 1
            f_name = getattr(val, "filename", f"page_{p_num}.jpg")
            sub.page_files[p_num] = (f_name, await _read_upload(val))


async def _parse_submission_request(request: Request, user_id: str, assignment_id: str) -> _SubmissionForm:
    sub = _SubmissionForm()
    content_type = request.headers.get("content-type", "")

    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        try:
            form = await request.form()
            if form.get("isScanSubmission") in ("true", "True", "1", True) or form.get("type") == "SCAN":
                sub.is_scan = True
                await _read_scan_pages(form, sub, user_id, assignment_id)

            uploaded_file = form.get("file")
            if uploaded_file is not None and (
                isinstance(uploaded_file, UploadFile)
                or hasattr(uploaded_file, "filename")
                or hasattr(uploaded_file, "read")
            ):
                fname = getattr(uploaded_file, "filename", None)
                if fname:
                    sub.filename = fname
                    if hasattr(uploaded_file, "read"):
                        sub.file_bytes = await _read_upload(uploaded_file)
            raw_content = form.get("content")
            if isinstance(raw_content, str) and raw_content.strip():
                sub.content = raw_content.strip()
        except HTTPException:
            raise
        except Exception as e:
            logger.warning(f"Error parsing form data: {e}")

    if not sub.is_scan and sub.content is None and not sub.file_bytes:
        try:
            body = await request.json()
            if isinstance(body, dict):
                raw_content = body.get("content")
                if isinstance(raw_content, str) and raw_content.strip():
                    sub.content = raw_content.strip()
        except Exception:
            sub.content = None
    return sub


async def _prepare_scan(assignment: Assignment, sub: _SubmissionForm, assignment_id: str) -> _PreparedVersion:
    """PATH A: a multi-page scan, confirmed page by page by the student."""
    if not _accepts_scan(assignment):
        raise _bad_request("Penugasan ini tidak mengizinkan pengumpulan via Scan/Foto.")
    if not sub.pages_meta or len(sub.pages_meta) == 0:
        raise _bad_request("Metadata halaman scan kosong atau tidak valid.")
    if len(sub.pages_meta) > max_pages():
        raise _bad_request(
            f"Jumlah halaman scan ({len(sub.pages_meta)}) melebihi batas maksimum {max_pages()} halaman."
        )

    pages_meta = sorted(sub.pages_meta, key=lambda x: int(x.get("pageNumber", 0)))
    sub.pages_meta = pages_meta

    # Every page needs its image, and every image must load.
    page_images_bytes: list[bytes] = []
    for p in pages_meta:
        p_num = int(p.get("pageNumber", 0))
        if p_num not in sub.page_files or len(sub.page_files[p_num][1]) == 0:
            raise _bad_request(f"File gambar untuk halaman {p_num} belum lengkap atau kosong.")
        img_b = sub.page_files[p_num][1]
        try:
            pil_img = await run_in_threadpool(ocr_service.validate_and_load_image, img_b)
            p["width"] = pil_img.width
            p["height"] = pil_img.height
        except Exception as ve:
            raise _bad_request(f"Halaman {p_num}: {ve!s}") from ve
        page_images_bytes.append(img_b)

    # Combine page images into a single archival PDF document
    try:
        combined_pdf_bytes = await run_in_threadpool(ocr_service.assemble_pdf_from_images, page_images_bytes)
    except Exception as ce:
        raise _bad_request(f"Gagal menggabungkan gambar halaman menjadi PDF: {ce}") from ce

    confirmed_text = "\n\n".join(
        p.get("confirmedText", "").strip() for p in pages_meta if p.get("confirmedText", "").strip()
    ).strip()
    raw_ocr = "\n\n".join(
        p.get("extractedText", "").strip() for p in pages_meta if p.get("extractedText", "").strip()
    ).strip()
    if not confirmed_text:
        raise _bad_request("Teks jawaban hasil scan terkonfirmasi tidak boleh kosong.")

    prepared = _PreparedVersion(
        type=SubmissionType.SCAN,
        content=confirmed_text,
        raw_ocr_text=raw_ocr,
        is_edited=(confirmed_text != raw_ocr),
        ocr_status="SUCCESS" if any(p.get("status") == "SUCCESS" for p in pages_meta) else "EMPTY",
        page_count=len(pages_meta),
        file_name="jawaban_scan.pdf",
    )
    prepared.file_url = storage.save_sync(f"submission_scan_{assignment_id}.pdf", combined_pdf_bytes)

    for p in pages_meta:
        p_num = int(p.get("pageNumber", 0))
        orig_p_name, p_bytes = sub.page_files[p_num]
        p_storage_key = sub.page_ref_keys.get(p_num) or storage.save_sync(f"page_{p_num}.jpg", p_bytes)
        prepared.saved_pages.append(
            (p_num, p_storage_key, orig_p_name, "image/jpeg", p.get("width", 0), p.get("height", 0))
        )
    return prepared


DOCUMENT_MIME = {
    SubmissionType.PDF: "application/pdf",
    SubmissionType.DOCX: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    SubmissionType.PPTX: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}


def _accepts_scan(assignment: Assignment) -> bool:
    return bool(assignment.allowScan) and assignment.submissionType in (
        SubmissionType.ANY,
        SubmissionType.PDF,
        SubmissionType.SCAN,
    )


def _document_type(assignment: Assignment, file_bytes: bytes, filename: str | None) -> SubmissionType:
    if len(file_bytes) == 0:
        raise _bad_request("File yang diunggah kosong")
    if len(file_bytes) > _max_upload_bytes():
        raise _bad_request(f"Ukuran file melebihi batas maksimum {settings.MAX_FILE_SIZE_MB}MB")

    extension = Path(filename or "").suffix[1:].upper()
    sub_type = next((kind for kind in DOCUMENT_MIME if kind.value == extension), None)
    if sub_type is None:
        raise _bad_request("Format file tidak didukung. Harap unggah file .pdf, .docx atau .pptx")

    if assignment.submissionType == SubmissionType.TEXT:
        raise _bad_request("Tugas ini hanya menerima pengumpulan jawaban teks")
    if assignment.submissionType != SubmissionType.ANY and assignment.submissionType != sub_type:
        raise _bad_request(f"Tugas ini hanya menerima format {assignment.submissionType.value}")
    return sub_type


async def _extract_document_text(prepared: _PreparedVersion, file_bytes: bytes) -> None:
    """Text of the document, with OCR for a scanned PDF. Validates before anything is stored."""
    try:
        prepared.content = await run_in_threadpool(extract_text_from_buffer, file_bytes, prepared.type.value)
    except EmptyExtractedTextError as exc:
        if prepared.type != SubmissionType.PDF:
            raise _bad_request("Dokumen tidak memuat teks yang dapat diekstrak atau dinilai") from exc
        # Scanned PDF fallback: try OCR across PDF pages
        try:
            pdf_pages = await scan_pipeline.read_pdf(file_bytes)
            text = "\n\n".join(p["extractedText"] for p in pdf_pages if p["extractedText"]).strip()
            if not text:
                raise EmptyExtractedTextError("Dokumen PDF scan tidak memuat teks yang dapat diekstrak atau dinilai.")
            prepared.content = text
            prepared.scanned_pdf_pages = pdf_pages
            prepared.raw_ocr_text = text
            prepared.ocr_status = "SUCCESS"
            prepared.page_count = len(pdf_pages)
        except Exception as ocr_err:
            raise _bad_request(_user_message(ocr_err, "Halaman hasil pindaian di PDF tidak dapat dibaca.")) from ocr_err
    except (InvalidFormatError, CorruptDocumentError) as e:
        raise _bad_request(str(e)) from e
    except Exception as e:
        raise _bad_request(
            _user_message(e, "Gagal memproses dokumen. Pastikan file tidak rusak lalu coba lagi.")
        ) from e


async def _prepare_document(assignment: Assignment, sub: _SubmissionForm, file_bytes: bytes) -> _PreparedVersion:
    """PATH B: a single PDF, DOCX or PPTX file."""
    prepared = _PreparedVersion(type=_document_type(assignment, file_bytes, sub.filename), content="")
    await _extract_document_text(prepared, file_bytes)

    if not prepared.content or not prepared.content.strip():
        raise _bad_request("Dokumen tidak memuat teks yang dapat diekstrak atau dinilai")

    # A typed report with some scanned pages (handwritten working, signed sheets, appendices):
    # the text layer misses those pages, so read them with OCR too.
    if prepared.type == SubmissionType.PDF and prepared.scanned_pdf_pages is None:
        mixed = await _ocr_image_pages_of_text_pdf(file_bytes)
        if mixed is not None:
            prepared.content, prepared.scanned_pdf_pages = mixed
            prepared.raw_ocr_text = prepared.content
            prepared.ocr_status = "SUCCESS"
            prepared.page_count = len(prepared.scanned_pdf_pages)
        else:

            def _count_pdf_pages(raw: bytes) -> int:
                import io

                from pypdf import PdfReader

                return max(1, len(PdfReader(io.BytesIO(raw)).pages))

            with contextlib.suppress(Exception):
                prepared.page_count = await run_in_threadpool(_count_pdf_pages, file_bytes)

    prepared.file_url = storage.save_sync(sub.filename or "document.pdf", file_bytes)
    prepared.file_name = sub.filename

    # Rendered pages of a scanned PDF are kept as page previews.
    for p in prepared.scanned_pdf_pages or []:
        p_num = p["pageNumber"]
        p_img_bytes = p.get("imageBytes")
        if p_img_bytes:
            p_storage_key = storage.save_sync(f"pdf_page_{p_num}.jpg", p_img_bytes)
            prepared.saved_pages.append(
                (p_num, p_storage_key, f"page_{p_num}.jpg", "image/jpeg", p.get("width", 0), p.get("height", 0))
            )
    return prepared


def _prepare_text(assignment: Assignment, content: str | None) -> _PreparedVersion:
    """PATH C: an answer typed in the browser."""
    if not content or not content.strip():
        raise _bad_request("Harap unggah file atau masukkan teks jawaban")
    if assignment.submissionType not in (SubmissionType.TEXT, SubmissionType.ANY):
        raise _bad_request(f"Tugas ini memerlukan pengumpulan berupa file {assignment.submissionType.value}")
    if len(content.encode("utf-8")) > 10 * 1024 * 1024:
        raise _bad_request("Ukuran teks jawaban melebihi batas maksimum 10MB")
    return _PreparedVersion(type=SubmissionType.TEXT, content=content.strip())


def _scan_page_records(
    prepared: _PreparedVersion, pages_meta: list[dict[str, Any]], version_id: str, user_id: str, assignment_id: str
) -> list[SubmissionPage]:
    page_meta_by_num = {int(p.get("pageNumber", 0)): p for p in pages_meta}
    records = []
    for p_num, p_key, p_fname, p_mime, p_w, p_h in prepared.saved_pages:
        pm = page_meta_by_num.get(p_num, {})
        records.append(
            SubmissionPage(
                submissionVersionId=version_id,
                pageNumber=p_num,
                imageUrl=p_key,
                imageName=p_fname,
                mimeType=p_mime,
                width=p_w,
                height=p_h,
                extractedText=pm.get("extractedText"),
                confirmedText=pm.get("confirmedText"),
                ocrStatus=pm.get("status", "SUCCESS"),
                ocrError=pm.get("error"),
                source=pm.get("source", "IMAGE"),
                **ocr_review.resolve_page_record(
                    ocr_review.verify_meta(user_id, assignment_id, str(p_num), pm.get("ocrMeta")),
                    pm.get("extractedText"),
                    pm.get("confirmedText"),
                ),
            )
        )
    return records


def _pdf_page_records(prepared: _PreparedVersion, version_id: str) -> list[SubmissionPage]:
    pdf_page_by_num = {p["pageNumber"]: p for p in prepared.scanned_pdf_pages or []}
    records = []
    for p_num, p_key, p_fname, p_mime, p_w, p_h in prepared.saved_pages:
        pm = pdf_page_by_num.get(p_num, {})
        records.append(
            SubmissionPage(
                submissionVersionId=version_id,
                pageNumber=p_num,
                imageUrl=p_key,
                imageName=p_fname,
                mimeType=p_mime,
                width=p_w,
                height=p_h,
                extractedText=pm.get("extractedText"),
                confirmedText=pm.get("confirmedText"),
                ocrStatus=pm.get("ocrStatus", "SUCCESS"),
                ocrError=pm.get("error"),
                source=pm.get("source", "PDF_IMAGE_PAGE"),
                engine=pm.get("engine"),
                ocrConfidence=pm.get("confidence"),
                ocrTokens=int(pm.get("tokens") or 0),
            )
        )
    return records


def _record_version(
    db: Session, prepared: _PreparedVersion, sub: _SubmissionForm, user_id: str, assignment_id: str
) -> tuple[Submission, SubmissionVersion]:
    submission = (
        db.query(Submission).filter(Submission.assignmentId == assignment_id, Submission.mahasiswaId == user_id).first()
    )
    if not submission:
        submission = Submission(assignmentId=assignment_id, mahasiswaId=user_id)
        db.add(submission)
        db.commit()
        db.refresh(submission)

    latest_ver = (
        db.query(SubmissionVersion)
        .filter(SubmissionVersion.submissionId == submission.id)
        .order_by(SubmissionVersion.versionNumber.desc())
        .first()
    )
    sub_version = SubmissionVersion(
        submissionId=submission.id,
        versionNumber=(latest_ver.versionNumber + 1) if latest_ver else 1,
        type=prepared.type,
        content=prepared.content,
        fileUrl=prepared.file_url,
        fileName=prepared.file_name,
        rawOcrText=prepared.raw_ocr_text,
        isEdited=prepared.is_edited,
        ocrStatus=prepared.ocr_status,
        pageCount=prepared.page_count,
    )
    db.add(sub_version)
    db.commit()
    db.refresh(sub_version)

    if sub.is_scan and sub.pages_meta:
        db.add_all(_scan_page_records(prepared, sub.pages_meta, sub_version.id, user_id, assignment_id))
        db.commit()
    elif prepared.scanned_pdf_pages:
        db.add_all(_pdf_page_records(prepared, sub_version.id))
        db.commit()

    submission.activeVersionId = sub_version.id
    db.commit()
    return submission, sub_version


def _discard_stored_files(prepared: _PreparedVersion, page_ref_keys: dict[int, str]) -> None:
    if prepared.file_url:
        storage.delete_sync(prepared.file_url)
    for p_num, p_key, _, _, _, _ in prepared.saved_pages:
        if page_ref_keys.get(p_num) == p_key:
            continue  # stored by the OCR preview: keep it so the student can simply retry
        with contextlib.suppress(Exception):
            storage.delete_sync(p_key)


@submissions_router.post(
    "/classes/{class_id}/assignments/{assignment_id}/submissions",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("submit", max_requests=30, window_seconds=600))],
)
async def submit_assignment(
    class_id: str,
    assignment_id: str,
    request: Request,
    # Large documents come straight from the browser with an upload ticket (Vercel body limit).
    current_user: User = Depends(upload_user(PURPOSE_SUBMISSION)),
    db: Session = Depends(get_db),
):
    assignment = _check_can_submit(db, current_user, class_id, assignment_id)
    sub = await _parse_submission_request(request, current_user.id, assignment_id)

    if sub.is_scan:
        prepared = await _prepare_scan(assignment, sub, assignment_id)
    elif sub.file_bytes is not None:
        prepared = await _prepare_document(assignment, sub, sub.file_bytes)
    else:
        prepared = _prepare_text(assignment, sub.content)

    try:
        submission, sub_version = _record_version(db, prepared, sub, current_user.id, assignment_id)
    except Exception as e:
        db.rollback()
        _discard_stored_files(prepared, sub.page_ref_keys)
        logger.error(f"Failed to record submission version: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal menyimpan pengumpulan tugas ke database",
        ) from e

    record_activity(
        action="SUBMISSION_CREATE",
        actor=current_user,
        target_type="SUBMISSION",
        target_id=str(submission.id),
        meta={
            "assignmentId": assignment_id,
            "versionNumber": int(sub_version.versionNumber),
            "type": sub_version.type.value if hasattr(sub_version.type, "value") else str(sub_version.type),
        },
    )

    return {
        "success": True,
        "id": submission.id,
        "submissionId": submission.id,
        "userId": submission.mahasiswaId,
        "versionId": sub_version.id,
        "versionNumber": sub_version.versionNumber,
        "type": sub_version.type.value,
    }


@submissions_router.get("/submissions/{submission_id}")
def get_submission_detail(
    submission_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sub = db.query(Submission).filter(Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengumpulan tugas tidak ditemukan")

    cls = sub.assignment.class_
    is_dosen = cls.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == cls.id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    is_owner_student = sub.mahasiswaId == current_user.id
    is_privileged = is_dosen or is_assistant

    if not is_privileged and not is_owner_student:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Akses ditolak")

    grades_data = []
    for g in sub.grades:
        # Students only ever see the currently released grade, never superseded/withdrawn ones.
        if is_privileged or (g.status == "RELEASED" and g.id == sub.releasedGradeId):
            grade_item: dict[str, Any] = {
                "id": g.id,
                "submissionId": g.submissionId,
                "versionId": g.versionId,
                "status": g.status,
                "finalScore": g.finalScore,
                "finalFeedback": g.finalFeedback,
                "isAIAssisted": g.isAIAssisted,
                "editedFromAI": g.editedFromAI,
                "gradedById": g.gradedById,
                "createdAt": g.createdAt.isoformat() if g.createdAt else None,
            }
            if is_privileged:
                grade_item["evaluationRunId"] = g.evaluationRunId
                grade_item["perCriterionFinal"] = g.perCriterionFinal
                grade_item["changeReason"] = g.changeReason
            else:
                grade_item["criteria"] = [
                    {
                        "criterionId": p.get("criterionId"),
                        "finalScore": p.get("finalScore"),
                        "finalFeedback": p.get("finalFeedback"),
                    }
                    for p in (g.perCriterionFinal or [])
                ]
            grades_data.append(grade_item)

    # Relationship is ordered newest first.
    evals_data = [_serialize_evaluation(ev) for ev in sub.evaluations] if is_privileged else []

    versions_data = [
        {
            "id": v.id,
            "submissionId": v.submissionId,
            "versionNumber": v.versionNumber,
            "type": v.type.value if hasattr(v.type, "value") else str(v.type),
            "content": v.content,
            "fileUrl": v.fileUrl,
            "fileName": v.fileName,
            "rawOcrText": v.rawOcrText,
            "isEdited": v.isEdited,
            "ocrStatus": v.ocrStatus,
            "pageCount": v.pageCount,
            "pages": [
                {
                    "id": p.id,
                    "pageNumber": p.pageNumber,
                    "imageName": p.imageName,
                    "imageUrl": p.imageUrl,
                    "mimeType": p.mimeType,
                    "width": p.width,
                    "height": p.height,
                    "extractedText": p.extractedText,
                    "confirmedText": p.confirmedText,
                    "ocrStatus": p.ocrStatus,
                    "ocrError": p.ocrError,
                    "source": p.source,
                    "engine": p.engine,
                    "ocrConfidence": p.ocrConfidence,
                    "editRatio": p.editRatio,
                    "studentEdited": p.studentEdited,
                    "flags": ocr_review.page_flags(
                        {
                            "ocrStatus": p.ocrStatus,
                            "engine": p.engine,
                            "ocrConfidence": p.ocrConfidence,
                            "editRatio": p.editRatio,
                            "confirmedText": p.confirmedText,
                            "extractedText": p.extractedText,
                            "source": p.source,
                        }
                    ),
                }
                for p in (v.pages or [])
            ],
            "submittedAt": v.submittedAt.isoformat() if v.submittedAt else None,
        }
        for v in sub.versions
    ]

    rubric_data = None
    if sub.assignment.rubric:
        rubric_data = {
            "id": sub.assignment.rubric.id,
            "title": sub.assignment.rubric.title,
            "aiGenerated": bool(sub.assignment.rubric.aiGenerated),
            "criteria": [
                {
                    "id": cr.id,
                    "label": cr.label,
                    "description": cr.description,
                    "maxScore": cr.maxScore,
                    "weight": cr.weight,
                    "expectedAnswer": cr.expectedAnswer if is_privileged else None,
                    "answerKey": cr.answerKey if is_privileged else None,
                    "material": cr.material if is_privileged else None,
                    "questionRefs": cr.questionRefs,
                    "rubricId": cr.rubricId,
                }
                for cr in sub.assignment.rubric.criteria
            ],
        }

    active_version_obj = next((v for v in versions_data if v["id"] == sub.activeVersionId), None)

    return {
        "id": sub.id,
        "assignmentId": sub.assignmentId,
        "userId": sub.mahasiswaId,
        "activeVersionId": sub.activeVersionId,
        "activeVersion": active_version_obj,
        "releasedGradeId": sub.releasedGradeId,
        "createdAt": sub.createdAt.isoformat() if sub.createdAt else None,
        "user": {
            "id": sub.user.id,
            "name": sub.user.name,
            "email": sub.user.email,
        }
        if sub.user
        else None,
        "assignment": {
            "id": sub.assignment.id,
            "title": sub.assignment.title,
            "instructions": sub.assignment.instructions,
            "submissionType": sub.assignment.submissionType.value
            if hasattr(sub.assignment.submissionType, "value")
            else str(sub.assignment.submissionType),
            "allowScan": sub.assignment.allowScan,
            "dueDate": sub.assignment.dueDate.isoformat() if sub.assignment.dueDate else None,
            "maxScore": sub.assignment.maxScore,
            "classId": sub.assignment.classId,
            "class": {
                "id": cls.id,
                "name": cls.name,
                "dosenId": cls.dosenId,
            },
            "rubric": rubric_data,
        },
        "grades": grades_data,
        "evaluations": evals_data,
        "versions": versions_data,
    }


def retrieve_relevant_chunks(
    db: Session,
    assignment_id: str,
    query_vector: list[float],
    model: str = "nomic-embed-text",
    dimension: int = 768,
    top_k: int = 5,
) -> list[dict[str, Any]]:
    vec_str = "[" + ",".join(str(x) for x in query_vector) + "]"
    sql = text("""
        SELECT
            ce."chunkId",
            ce."documentVersionId",
            dc."chunkIndex",
            dc."rawText",
            dc."locator",
            dv."originalName",
            dv."documentId",
            1.0 - (ce.embedding <=> CAST(:vec AS vector)) as similarity
        FROM chunk_embeddings ce
        JOIN document_chunks dc ON dc.id = ce."chunkId"
        JOIN document_versions dv ON dv.id = ce."documentVersionId"
        JOIN documents d ON d.id = dv."documentId"
        WHERE d."assignmentId" = :assignment_id
          AND dv."extractionStatus" = 'APPROVED'
          AND ce.state = 'READY'
          AND ce.model = :model
          AND ce.dimension = :dimension
        ORDER BY ce.embedding <=> CAST(:vec AS vector) ASC
        LIMIT :top_k
    """)
    rows = db.execute(
        sql,
        {
            "vec": vec_str,
            "assignment_id": assignment_id,
            "model": model,
            "dimension": dimension,
            "top_k": top_k,
        },
    ).fetchall()
    results = []
    for r in rows:
        results.append(
            {
                "chunkId": r[0],
                "documentVersionId": r[1],
                "chunkIndex": r[2],
                "text": r[3],
                "rawText": r[3],
                "locator": r[4],
                "documentName": r[5] or "Dokumen Acuan",
                "documentId": r[6],
                "similarity": round(float(r[7]), 4),
            }
        )
    return results


class _GradingContext:
    """Everything the AI grader needs, detached from the request-scoped session."""

    def __init__(self, sub: Submission, active_ver: SubmissionVersion):
        assignment = sub.assignment
        self.submission_id: str = sub.id
        self.assignment_id: str = sub.assignmentId
        self.version_id: str = active_ver.id
        self.content: str = active_ver.content or ""
        self.title: str = assignment.title
        self.instructions: str = assignment.instructions
        self.max_score: float = float(assignment.maxScore)
        self.student_names: list[str] = [sub.user.name] if sub.user and sub.user.name else []
        self.criteria: list[dict[str, Any]] = [
            {
                "id": cr.id,
                "label": cr.label,
                "description": cr.description,
                "maxScore": cr.maxScore,
                "weight": cr.weight,
                "expectedAnswer": cr.expectedAnswer,
                "answerKey": cr.answerKey,
                "material": cr.material,
            }
            for cr in assignment.rubric.criteria
        ]
        # Optional question numbers per criterion, written by the lecturer; kept apart from the model's input.
        self.question_refs: dict[str, str | None] = {cr.id: cr.questionRefs for cr in assignment.rubric.criteria}
        self.pages: list[dict[str, Any]] = [
            {
                "pageNumber": p.pageNumber,
                "ocrStatus": p.ocrStatus,
                "engine": p.engine,
                "ocrConfidence": p.ocrConfidence,
                "editRatio": p.editRatio,
                "source": p.source,
                "extractedText": p.extractedText,
                "confirmedText": p.confirmedText,
            }
            for p in (active_ver.pages or [])
        ]
        self.rubric_snapshot: dict[str, Any] = {
            "rubricId": assignment.rubric.id,
            "title": assignment.rubric.title,
            "aiGenerated": bool(assignment.rubric.aiGenerated),
            "criteria": [
                {k: c[k] for k in ("id", "label", "description", "maxScore", "weight")} for c in self.criteria
            ],
        }


def _load_owned_submission(submission_id: str, current_user: User, db: Session) -> Submission:
    if current_user.role != Role.DOSEN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Hanya dosen yang dapat menjalankan penilaian AI"
        )

    sub = db.query(Submission).filter(Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengumpulan tugas tidak ditemukan")
    if sub.assignment.class_.dosenId != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Anda bukan pengajar kelas ini")
    return sub


@dataclass(frozen=True)
class _RubricNeeded:
    """A gradable submission whose assignment has no rubric yet: the AI drafts one first."""

    submission_id: str
    assignment_id: str
    title: str
    instructions: str


RUBRIC_DRAFT_MESSAGE = "Tugas belum punya rubrik: AI menyusun draf rubrik dari instruksi tugas…"
DRAFTED_CRITERIA_ESTIMATE = 4


def _load_gradable_submission(submission_id: str, current_user: User, db: Session) -> _GradingContext | _RubricNeeded:
    """Shared validation for POST /grade and POST /grade/stream."""
    sub = _load_owned_submission(submission_id, current_user, db)

    active_ver = db.query(SubmissionVersion).filter(SubmissionVersion.id == sub.activeVersionId).first()
    if not active_ver:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Versi aktif tugas tidak ditemukan")
    if not (active_ver.content or "").strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Teks jawaban mahasiswa kosong")

    if not has_usable_rubric(sub.assignment):
        return _RubricNeeded(sub.id, sub.assignmentId, sub.assignment.title, sub.assignment.instructions or "")
    return _GradingContext(sub, active_ver)


def _fresh_grading_context(submission_id: str) -> _GradingContext:
    with SessionLocal() as db:
        sub = db.query(Submission).filter(Submission.id == submission_id).one()
        active_ver = db.query(SubmissionVersion).filter(SubmissionVersion.id == sub.activeVersionId).one()
        return _GradingContext(sub, active_ver)


async def _ready_context(
    loaded: _GradingContext | _RubricNeeded, on_progress: Callable[[str], None] | None = None
) -> _GradingContext:
    """The grading context, after the AI drafted a rubric if the assignment had none.

    A failed draft is an ``EvaluationFailedError`` like any other: no rubric, no score.
    """
    if isinstance(loaded, _GradingContext):
        return loaded
    if on_progress:
        on_progress(RUBRIC_DRAFT_MESSAGE)
    chunks = await _reference_chunks(loaded.assignment_id, f"{loaded.title}\n{loaded.instructions}")
    try:
        criteria = await draft_criteria(loaded.title, loaded.instructions, [c["rawText"] for c in chunks[:3]])
    except RubricDraftError as e:
        raise EvaluationFailedError(str(e)) from e

    def save() -> None:
        with SessionLocal() as db:
            save_ai_rubric(db, loaded.assignment_id, criteria)

    await run_in_threadpool(save)
    return await run_in_threadpool(_fresh_grading_context, loaded.submission_id)


def _reference_query(ctx: _GradingContext) -> str:
    """What to look up in the lecturer's reference documents: the rubric, not the answer.

    The start of a long report is its cover page and preface, which says nothing about which
    reference passages matter. The rubric does, and it is the same for every student.
    """
    parts = [ctx.title]
    for c in ctx.criteria:
        parts.extend(str(c.get(k) or "") for k in ("label", "description", "expectedAnswer", "answerKey"))
    query = " ".join(p for p in parts if p).strip()
    return query or ctx.content


async def _reference_evidence(ctx: _GradingContext) -> list[dict[str, Any]]:
    """Top chunks from the lecturer's approved reference documents (optional context)."""
    return await _reference_chunks(ctx.assignment_id, _reference_query(ctx))


async def _reference_chunks(assignment_id: str, query_text: str) -> list[dict[str, Any]]:
    try:
        emb = await generate_embedding_result(query_text)

        def query() -> list[dict[str, Any]]:
            with SessionLocal() as query_db:
                return retrieve_relevant_chunks(
                    db=query_db,
                    assignment_id=assignment_id,
                    query_vector=emb.vector,
                    model=emb.model,
                    dimension=emb.dimension,
                    top_k=5,
                )

        return await run_in_threadpool(query)
    except Exception as e:
        logger.warning(f"Could not retrieve reference document evidence: {e}")
        return []


async def _run_evaluation(
    ctx: _GradingContext,
    reference_blocks: list[dict[str, Any]],
    on_progress: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    result = await evaluate_submission(
        assignment_title=ctx.title,
        assignment_instructions=ctx.instructions,
        assignment_max_score=ctx.max_score,
        criteria=ctx.criteria,
        student_answer=ctx.content,
        evidence_blocks=reference_blocks,
        student_names=ctx.student_names,
        on_progress=on_progress,
    )
    # Pages the OCR could not read well: mark the related criteria "perlu dicek", never invent a score.
    summary = ocr_review.apply_to_draft(
        result["response"],
        [{**c, "questionRefs": ctx.question_refs.get(c["id"])} for c in ctx.criteria],
        ctx.pages,
    )
    if summary:
        result["evaluatorConfig"] = {**(result.get("evaluatorConfig") or {}), "ocrReview": summary}
    return result


def _save_evaluation(
    ctx: _GradingContext,
    result: dict[str, Any],
    reference_blocks: list[dict[str, Any]],
    db: Session | None = None,
) -> dict[str, Any]:
    """Persist a successful draft. Failed runs are never stored."""
    if db is not None:
        return _persist_evaluation(db, ctx, result, reference_blocks)
    with SessionLocal() as tx_db:
        return _persist_evaluation(tx_db, ctx, result, reference_blocks)


def _persist_evaluation(
    tx_db: Session, ctx: _GradingContext, result: dict[str, Any], reference_blocks: list[dict[str, Any]]
) -> dict[str, Any]:
    ev_run = EvaluationRun(
        submissionId=ctx.submission_id,
        versionId=ctx.version_id,
        rubricVersionSnapshot=ctx.rubric_snapshot,
        rawModelOutput=result["rawOutput"],
        perCriterionScore=result["response"]["perCriterion"],
        suggestedTotalScore=result["response"]["suggestedTotalScore"],
        suggestedFeedback=result["response"]["suggestedFeedback"],
        tokenUsage=result["tokenUsage"],
        status=result.get("status", "COMPLETED"),
        evidence=reference_blocks,
        evaluatorConfig=result.get("evaluatorConfig"),
    )
    tx_db.add(ev_run)
    tx_db.commit()
    tx_db.refresh(ev_run)
    return _serialize_evaluation(ev_run)


def _serialize_evaluation(ev: EvaluationRun) -> dict[str, Any]:
    return {
        "id": ev.id,
        "submissionId": ev.submissionId,
        "versionId": ev.versionId,
        "perCriterionScore": ev.perCriterionScore,
        "suggestedTotalScore": ev.suggestedTotalScore,
        "suggestedFeedback": ev.suggestedFeedback,
        "tokenUsage": ev.tokenUsage,
        "status": ev.status,
        "evidence": ev.evidence,
        "evaluatorConfig": ev.evaluatorConfig,
        "rubricVersionSnapshot": ev.rubricVersionSnapshot,
        "createdAt": ev.createdAt.isoformat() if ev.createdAt else None,
    }


@submissions_router.post(
    "/submissions/{submission_id}/grade",
    dependencies=[Depends(rate_limit("ai-draft", max_requests=60, window_seconds=600))],
)
async def grade_submission_endpoint(
    submission_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    loaded = _load_gradable_submission(submission_id, current_user, db)
    record_activity(
        action="AI_DRAFT_START",
        actor=current_user,
        target_type="SUBMISSION",
        target_id=submission_id,
    )
    try:
        ctx = await _ready_context(loaded)
        reference_blocks = await _reference_evidence(ctx)
        result = await _run_evaluation(ctx, reference_blocks)
    except EvaluationFailedError as e:
        record_error(
            source="AI_PIPELINE",
            severity="ERROR",
            method="POST",
            route="/submissions/{submission_id}/grade",
            http_status=503,
            error_type=type(e).__name__,
            message=str(e),
            user_id=str(current_user.id),
            user_role=current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role),
            meta={"submissionId": submission_id},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Draf AI tidak dapat dibuat: {e}",
        ) from e

    return {"success": True, "aiEvaluation": _save_evaluation(ctx, result, reference_blocks, db)}


SSE_TICK_SECONDS = 2.0
TOKENS_PER_CRITERION_ESTIMATE = 400


def _sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


async def _draft_job(loaded: _GradingContext | _RubricNeeded, job: grading_jobs.GradingJob) -> dict[str, Any]:
    ctx = await _ready_context(loaded, on_progress=lambda message: job.set_step(1, message, 15))
    job.set_step(2, "Mencari bagian jawaban yang relevan per kriteria…", 25)
    reference_blocks = await _reference_evidence(ctx)
    job.set_step(3, "Model membaca jawaban dan rubrik…", 40)
    # A long answer is read in several passes; the job shows which one is running.
    result = await _run_evaluation(ctx, reference_blocks, on_progress=job.note)
    job.set_step(4, "Menyimpan draf untuk ditinjau dosen…", 90)
    return await run_in_threadpool(_save_evaluation, ctx, result, reference_blocks)


@submissions_router.post(
    "/submissions/{submission_id}/grade/stream",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(rate_limit("ai-draft", max_requests=60, window_seconds=600))],
)
async def start_grade_submission_stream(
    submission_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Start (or reuse) an AI draft background job. Clients follow progress via GET /grade/stream."""
    loaded = _load_gradable_submission(submission_id, current_user, db)
    record_activity(
        action="AI_DRAFT_START",
        actor=current_user,
        target_type="SUBMISSION",
        target_id=submission_id,
        meta={"stream": True},
    )
    criteria_count = len(loaded.criteria) if isinstance(loaded, _GradingContext) else DRAFTED_CRITERIA_ESTIMATE
    job = grading_jobs.start(
        submission_id,
        lambda j: _draft_job(loaded, j),
        expected_tokens=TOKENS_PER_CRITERION_ESTIMATE * criteria_count,
        owner_id=current_user.id,
    )
    return {"started": True, **job.snapshot()}


@submissions_router.get("/submissions/{submission_id}/grade/stream")
async def grade_submission_stream(
    submission_id: str,
    request: Request,
    attach: bool = True,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Read-only SSE stream following an already-started AI draft job.

    Safe GET: never starts a grading job or spends AI tokens (CSRF Low hardening).
    Start the job first with ``POST /submissions/{submission_id}/grade/stream``.
    """
    _ = attach
    _load_owned_submission(submission_id, current_user, db)
    job = grading_jobs.get(submission_id)

    async def event_generator():
        if job is None:
            yield _sse("done", {"success": True, "aiEvaluation": None})
            return
        sent = 0
        yield _sse("status", job.snapshot())
        while True:
            for frame in job.history[sent:]:
                sent += 1
                yield _sse("status", frame)
            if job.task.done():
                break
            done, _ = await asyncio.wait({job.task}, timeout=SSE_TICK_SECONDS)
            if done:
                continue
            if await request.is_disconnected():
                return
            # Also keeps proxies and EventSource from timing out during long local inference.
            yield _sse("status", job.snapshot())

        if job.state == "done":
            yield _sse("done", {"success": True, "aiEvaluation": job.result})
        elif job.state == "cancelled":
            yield _sse("error", {"success": False, "message": grading_jobs.CANCELLED_MESSAGE})
        else:
            record_error(
                source="AI_PIPELINE",
                severity="ERROR",
                method="GET",
                route="/submissions/{submission_id}/grade/stream",
                http_status=503,
                error_type="EvaluationJobFailed",
                message=str(job.error or "Unknown AI job error"),
                user_id=str(current_user.id),
                user_role=current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role),
                meta={"submissionId": submission_id},
            )
            yield _sse("error", {"success": False, "message": f"Draf AI tidak dapat dibuat: {job.error}"})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@submissions_router.get("/submissions/{submission_id}/grade/job")
async def grade_job_status(
    submission_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """What a reopened review page should show. A finished job is reported once."""
    _load_owned_submission(submission_id, current_user, db)
    job = grading_jobs.get(submission_id)
    if job is None:
        # A draft the server stopped while restarting is reported once, not forgotten.
        lost = await run_in_threadpool(job_recovery.take_interrupted, db, submission_id, current_user.id)
        if lost:
            return {"state": "failed", "error": f"Draf AI tidak dapat dibuat: {lost}"}
        return {"state": "idle"}
    if job.is_running:
        return job.snapshot()
    grading_jobs.forget(submission_id)
    return {
        "state": job.state,
        "error": f"Draf AI tidak dapat dibuat: {job.error}" if job.state == "failed" else None,
    }


@submissions_router.post("/submissions/{submission_id}/grade/cancel")
async def grade_job_cancel(
    submission_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _load_owned_submission(submission_id, current_user, db)
    return {"cancelled": grading_jobs.cancel(submission_id)}


@submissions_router.post("/submissions/{submission_id}/finalize")
def finalize_grade(
    submission_id: str,
    req: FinalizeSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.DOSEN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Hanya dosen yang dapat memfinalisasi nilai")

    # Row lock until the commit below: two releases from the same snapshot run one after the
    # other, so the second sees the new releasedGradeId and gets 409 instead of a second grade.
    sub = db.query(Submission).filter(Submission.id == submission_id).with_for_update().first()
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pengumpulan tugas tidak ditemukan")

    if sub.assignment.class_.dosenId != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Anda bukan pengajar kelas ini")

    # Optimistic concurrency check
    if sub.activeVersionId != req.expectedSubmissionVersionId or sub.releasedGradeId != req.expectedReleasedGradeId:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Jawaban atau nilai telah berubah. Muat ulang sebelum merilis.",
        )

    # Released grades are final and cannot be overwritten.
    if sub.releasedGradeId is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Nilai sudah dirilis dan bersifat final. Nilai tidak dapat diubah lagi.",
        )

    max_score = float(sub.assignment.maxScore)
    final_score = float(req.finalScore)
    per_criterion_final: list[dict[str, Any]] | None = None

    if req.evaluationRunId:
        ev_run = (
            db.query(EvaluationRun)
            .filter(EvaluationRun.id == req.evaluationRunId, EvaluationRun.submissionId == submission_id)
            .first()
        )
        if not ev_run:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Draf AI yang dirujuk tidak ditemukan untuk tugas ini"
            )

    if req.perCriterion:
        rubric = sub.assignment.rubric
        if not rubric or not rubric.criteria:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Tugas tidak memiliki rubrik; kirim nilai total saja"
            )
        criteria_by_id = {cr.id: cr for cr in rubric.criteria}
        seen: set[str] = set()
        for item in req.perCriterion:
            cr = criteria_by_id.get(item.criterionId)
            if cr is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Kriteria {item.criterionId} bukan bagian dari rubrik tugas ini",
                )
            if item.criterionId in seen:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=f"Kriteria '{cr.label}' dikirim lebih dari sekali"
                )
            seen.add(item.criterionId)
            if item.finalScore > cr.maxScore:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Skor kriteria '{cr.label}' tidak boleh melebihi {cr.maxScore}",
                )
        missing = [cr.label for cr in rubric.criteria if cr.id not in seen]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=f"Skor final belum diisi untuk: {', '.join(missing)}"
            )

        per_criterion_final = [item.model_dump() for item in req.perCriterion]
        # The server, not the client, decides the weighted total.
        final_score = weighted_total(
            [{"criterionId": p["criterionId"], "score": p["finalScore"]} for p in per_criterion_final],
            [{"id": cr.id, "maxScore": cr.maxScore, "weight": cr.weight} for cr in rubric.criteria],
            max_score,
        )

    if final_score > max_score:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Skor tidak boleh melebihi skor maksimal tugas ({sub.assignment.maxScore})",
        )

    edited_from_ai = req.editedFromAI
    if per_criterion_final is not None:
        edited_from_ai = edited_from_ai or any(p["decision"] in ("edited", "rejected") for p in per_criterion_final)

    # Supersede previous released grade
    if req.expectedReleasedGradeId:
        prev_grade = (
            db.query(GradeRevision)
            .filter(
                GradeRevision.id == req.expectedReleasedGradeId,
                GradeRevision.submissionId == submission_id,
                GradeRevision.status == "RELEASED",
            )
            .first()
        )
        if prev_grade:
            prev_grade.status = "SUPERSEDED"

    new_grade = GradeRevision(
        submissionId=submission_id,
        versionId=req.expectedSubmissionVersionId,
        status="RELEASED",
        finalScore=final_score,
        finalFeedback=req.finalFeedback,
        isAIAssisted=req.isAIAssisted or bool(req.evaluationRunId),
        editedFromAI=edited_from_ai,
        gradedById=current_user.id,
        evaluationRunId=req.evaluationRunId,
        perCriterionFinal=per_criterion_final,
        changeReason=req.changeReason,
    )
    db.add(new_grade)
    db.flush()
    # One commit for the grade and the pointer to it, so the lock covers both.
    sub.releasedGradeId = new_grade.id
    db.commit()
    db.refresh(new_grade)
    record_activity(
        action="GRADE_FINALIZE",
        actor=current_user,
        target_type="SUBMISSION",
        target_id=submission_id,
        meta={
            "gradeId": str(new_grade.id),
            "isAIAssisted": bool(new_grade.isAIAssisted),
            "editedFromAI": bool(new_grade.editedFromAI),
        },
    )

    return {
        "success": True,
        "grade": {
            "id": new_grade.id,
            "submissionId": new_grade.submissionId,
            "versionId": new_grade.versionId,
            "status": new_grade.status,
            "finalScore": new_grade.finalScore,
            "finalFeedback": new_grade.finalFeedback,
            "isAIAssisted": new_grade.isAIAssisted,
            "editedFromAI": new_grade.editedFromAI,
            "evaluationRunId": new_grade.evaluationRunId,
            "perCriterionFinal": new_grade.perCriterionFinal,
            "changeReason": new_grade.changeReason,
            "gradedById": new_grade.gradedById,
            "createdAt": new_grade.createdAt.isoformat() if new_grade.createdAt else None,
        },
    }


@submissions_router.post("/submissions/{submission_id}/revert-finalize")
def revert_finalize_grade(
    submission_id: str,
    req: RevertFinalizeSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != Role.DOSEN:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    # Older clients may still request withdrawal. Check ownership before returning the conflict.
    sub = db.query(Submission).filter(Submission.id == submission_id).with_for_update().first()
    if not sub or sub.assignment.class_.dosenId != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    if sub.releasedGradeId != req.expectedReleasedGradeId:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Nilai aktif telah berubah. Muat ulang.")

    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="Nilai yang sudah dirilis bersifat final dan tidak dapat ditarik kembali.",
    )


@submissions_router.get("/submissions/{submission_id}/file")
def download_submission_file(
    submission_id: str,
    versionId: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sub = db.query(Submission).filter(Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    cls = sub.assignment.class_
    is_dosen = cls.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == cls.id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    is_owner = sub.mahasiswaId == current_user.id

    if not is_dosen and not is_assistant and not is_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    ver_id = versionId or sub.activeVersionId
    # Access was checked against submission_id, so the version must belong to that submission.
    ver = (
        db.query(SubmissionVersion)
        .filter(SubmissionVersion.id == ver_id, SubmissionVersion.submissionId == sub.id)
        .first()
    )
    if not ver or not ver.fileUrl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File tidak ditemukan")

    file_bytes = storage.get_sync(ver.fileUrl)
    media_type = DOCUMENT_MIME.get(SubmissionType(ver.type), "application/pdf")

    return Response(
        content=file_bytes,
        media_type=media_type,
        headers={"Content-Disposition": content_disposition("attachment", ver.fileName or "jawaban")},
    )


@submissions_router.get("/submissions/{submission_id}/pages/{page_number}/image")
def get_submission_page_image(
    submission_id: str,
    page_number: int,
    versionId: str | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sub = db.query(Submission).filter(Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    cls = sub.assignment.class_
    is_dosen = cls.dosenId == current_user.id
    enrollment = (
        db.query(Enrollment).filter(Enrollment.classId == cls.id, Enrollment.mahasiswaId == current_user.id).first()
    )
    is_assistant = enrollment and enrollment.role == ClassRole.ASSISTANT
    is_owner = sub.mahasiswaId == current_user.id

    if not is_dosen and not is_assistant and not is_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    ver_id = versionId or sub.activeVersionId
    page = (
        db.query(SubmissionPage)
        .join(SubmissionVersion, SubmissionVersion.id == SubmissionPage.submissionVersionId)
        .filter(
            SubmissionPage.submissionVersionId == ver_id,
            SubmissionPage.pageNumber == page_number,
            # Same rule as the file download: never a page of another submission.
            SubmissionVersion.submissionId == sub.id,
        )
        .first()
    )
    if not page or not page.imageUrl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Halaman gambar tidak ditemukan")

    file_bytes = storage.get_sync(page.imageUrl)
    allowed_image_mimes = {"image/jpeg", "image/png", "image/webp"}
    media_type = page.mimeType if page.mimeType in allowed_image_mimes else "image/jpeg"

    return Response(
        content=file_bytes,
        media_type=media_type,
        headers={"Content-Disposition": content_disposition("inline", page.imageName or f"page_{page_number}.jpg")},
    )
