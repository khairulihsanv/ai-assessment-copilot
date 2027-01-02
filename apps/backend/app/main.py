import logging
import traceback
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.logging_config import RequestLogMiddleware, configure_logging
from app.routers import (
    admin_ai_router,
    admin_router,
    ai_router,
    analytics_router,
    assignments_router,
    auth_router,
    classes_router,
    dashboard_router,
    documents_router,
    grades_router,
    health_router,
    reference_sets_router,
    rubrics_router,
    submissions_router,
    telemetry_router,
)
from app.security.body_limit import BodySizeLimitMiddleware
from app.security.headers import SecurityHeadersMiddleware
from app.services import grading_jobs, job_recovery
from app.services.observability import get_request_id, metrics_aggregator, record_error

configure_logging()
logger = logging.getLogger("dexa-backend")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Initializing Dexa Assessment FastAPI Backend...")
    # Schema management is strictly handled by Alembic migrations.
    # No auto-creation via Base.metadata.create_all to ensure reproducible schemas.
    yield
    logger.info("Shutting down Dexa Assessment Backend...")
    # AI drafts run in this process. Mark the running ones failed with a clear message (and remember
    # them for the lecturer) instead of letting them vanish.
    interrupted = await grading_jobs.interrupt_all()
    if interrupted:
        stored = job_recovery.record_interrupted(interrupted)
        logger.warning("Stopped %d running AI draft(s) for shutdown (%d recorded)", len(interrupted), stored)
    metrics_aggregator.flush()


# In production the backend is reachable from the internet (tunnel / VPS): do not publish
# the interactive docs or the full API map there.
_is_production = settings.ENVIRONMENT == "production"

app = FastAPI(
    title="Dexa Assessment API",
    description="Backend API for Dexa Assessment Copilot — built with FastAPI & Python",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if _is_production else "/docs",
    redoc_url=None if _is_production else "/redoc",
    openapi_url=None if _is_production else "/openapi.json",
)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    # Wildcard origins cannot be combined with credentials; the BFF calls us server-side anyway.
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    # Only what the browser really sends: direct uploads (POST + Authorization ticket) and nothing more.
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)


# Every response travels from this machine through the tunnel: compress JSON and documents.
# Server-sent events (AI draft progress) are excluded by Starlette, so they still stream.
app.add_middleware(GZipMiddleware, minimum_size=1024)

# Refuse oversized bodies before an endpoint reads them into memory (SEC-06).
app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.MAX_REQUEST_BODY_MB * 1024 * 1024)

# Defensive headers on every backend response, including downloads, inline images, errors, and SSE.
app.add_middleware(SecurityHeadersMiddleware, is_production=_is_production)

# Added last so it is outermost: it times and logs every request, including CORS preflights and errors.
app.add_middleware(RequestLogMiddleware)


@app.exception_handler(FileNotFoundError)
async def missing_file_handler(request: Request, exc: FileNotFoundError):
    # A stored file is gone (e.g. local disk lost on a free-plan restart). Say so; do not answer 500.
    logger.warning("Stored file missing for %s: %s", request.url.path, exc)
    return JSONResponse(
        status_code=404,
        content={"detail": "Berkas tidak ditemukan di penyimpanan. Minta pemilik mengunggah ulang."},
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Global unhandled error: {exc}", exc_info=exc)
    route_obj = request.scope.get("route")
    route_path = getattr(route_obj, "path", None) or request.url.path
    record_error(
        source="BACKEND",
        severity="CRITICAL",
        request_id=get_request_id(),
        method=request.method,
        route=route_path,
        http_status=500,
        error_type=type(exc).__name__,
        message=str(exc),
        stack_trace=traceback.format_exc(),
    )
    return JSONResponse(
        status_code=500,
        content={
            "error": "Terjadi kesalahan internal server.",
            "detail": str(exc) if settings.ENVIRONMENT != "production" else None,
        },
    )


# Include Routers
app.include_router(health_router)
app.include_router(auth_router)
app.include_router(classes_router)
app.include_router(assignments_router)
app.include_router(rubrics_router)
app.include_router(submissions_router)
app.include_router(documents_router)
app.include_router(reference_sets_router)
app.include_router(dashboard_router)
app.include_router(analytics_router)
app.include_router(grades_router)
app.include_router(ai_router)
app.include_router(admin_ai_router)
app.include_router(admin_router)
app.include_router(telemetry_router)
