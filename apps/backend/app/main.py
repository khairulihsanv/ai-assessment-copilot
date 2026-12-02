import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.logging_config import RequestLogMiddleware, setup_logging
from app.routers import (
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
)

setup_logging()
logger = logging.getLogger("dexa-backend")


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.services import grading_jobs

    logger.info("Initializing Dexa Assessment FastAPI Backend...")
    # Schema management is strictly handled by Alembic migrations.
    # No auto-creation via Base.metadata.create_all to ensure reproducible schemas.
    # Drafts that were running when the previous process died are reported as failed.
    await asyncio.to_thread(grading_jobs.recover_interrupted)
    yield
    logger.info("Shutting down Dexa Assessment Backend...")
    # Running drafts end as failed with a clear message instead of disappearing.
    await grading_jobs.shutdown()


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
    allow_methods=["*"],
    allow_headers=["*"],
)


# Every response travels from this machine through the tunnel: compress JSON and documents.
# Server-sent events (AI draft progress) are excluded by Starlette, so they still stream.
app.add_middleware(GZipMiddleware, minimum_size=1024)
# Outermost: one structured log line per request (no bodies), X-Request-ID on every response.
app.add_middleware(RequestLogMiddleware)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error("Global unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={"error": "Terjadi kesalahan internal server.", "detail": str(exc) if settings.ENVIRONMENT != "production" else None},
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
