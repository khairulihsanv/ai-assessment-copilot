import logging

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from starlette.concurrency import run_in_threadpool

from app.models.enums import Role
from app.models.models import User
from app.security.dependencies import require_roles
from app.security.rate_limit import rate_limit
from app.services.ai.config import UseCase, key_installed, resolve
from app.services.extractor_service import (
    CorruptDocumentError,
    EmptyExtractedTextError,
    InvalidFormatError,
    extract_text_from_buffer,
)
from app.services.llm_client import check_health

logger = logging.getLogger(__name__)

ai_router = APIRouter(prefix="/ai", tags=["ai"])

# Students never call these: lecturers extract answer keys and check whether drafts can run (SEC-08).
staff_only = require_roles([Role.DOSEN, Role.ADMIN])


@ai_router.post(
    "/extract-text", dependencies=[Depends(rate_limit("extract-text", max_requests=30, window_seconds=600))]
)
async def extract_text_endpoint(
    file: UploadFile = File(...),
    current_user: User = Depends(staff_only),
):
    if not file or not file.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File tidak ditemukan")

    name_lower = file.filename.lower()
    file_type = None
    if name_lower.endswith(".pdf"):
        file_type = "PDF"
    elif name_lower.endswith(".docx"):
        file_type = "DOCX"
    elif name_lower.endswith(".txt"):
        file_type = "TXT"
    elif name_lower.endswith(".pptx"):
        file_type = "PPTX"
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tipe file tidak didukung. Harap unggah PDF, DOCX, TXT, atau PPTX.",
        )

    file_bytes = await file.read()
    if len(file_bytes) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ukuran file terlalu besar. Maksimal 10MB.",
        )

    try:
        text = await run_in_threadpool(extract_text_from_buffer, file_bytes, file_type)
        return {"success": True, "text": text}
    except (InvalidFormatError, EmptyExtractedTextError, CorruptDocumentError) as e:
        # Our own messages, written for the user.
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)) from e
    except Exception as exc:
        logger.exception("Text extraction failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal mengekstrak teks dari file. Pastikan file tidak rusak lalu coba lagi.",
        ) from exc


@ai_router.get("/status")
async def ai_status_endpoint(current_user: User = Depends(staff_only)):
    """Whether the configured model (and embedding model) can serve AI drafts right now."""
    return await check_health()


@ai_router.post("/test")
def ai_test_endpoint(current_user: User = Depends(staff_only)):
    cfg = resolve(UseCase.GRADING)
    return {
        "status": "ok",
        "provider": cfg.provider,
        "groq_configured": key_installed("groq"),
        "default_model": cfg.model,
    }
