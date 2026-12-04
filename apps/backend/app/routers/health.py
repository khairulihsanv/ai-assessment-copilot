from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import readiness

health_router = APIRouter(tags=["health"])


@health_router.get("/health")
def health_check():
    """Liveness probe: verifies the HTTP API is accepting requests."""
    return {"status": "ok", "service": "dexa-assessment-fastapi"}


@health_router.get("/ready")
@health_router.get("/health/ready")
async def readiness_check(db: Session = Depends(get_db)):
    """Readiness probe: database reachable, migrations at the newest revision, AI model state.

    503 when the database or the migrations are not ready. ``ai`` is informational (a model that is
    down does not stop the API: lecturers grade by hand). No revisions, hosts or error text are returned.
    """
    checks = readiness.check_database_and_migrations(db)
    ok = checks["database"] == "connected" and checks["migrations"] == "current"
    body = {"status": "ready" if ok else "unavailable", **checks}
    if ok:
        body["ai"] = await readiness.check_ai()
    return JSONResponse(status_code=status.HTTP_200_OK if ok else status.HTTP_503_SERVICE_UNAVAILABLE, content=body)
