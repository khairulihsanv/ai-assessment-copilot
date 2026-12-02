import time
from collections import defaultdict
from collections.abc import Callable

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.enums import Role
from app.models.models import User
from app.security.tokens import decode_access_token

security_bearer = HTTPBearer(auto_error=False)


# In-memory rate limiter for login
class RateLimiter:
    def __init__(self, max_requests: int = 10, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.attempts: defaultdict[str, list[float]] = defaultdict(list)
        self._last_sweep = time.time()

    def _sweep(self, now: float) -> None:
        """Forget keys with no recent attempts, so random emails cannot grow memory forever."""
        if now - self._last_sweep < self.window_seconds:
            return
        self._last_sweep = now
        for key in [k for k, times in self.attempts.items() if not times or now - times[-1] >= self.window_seconds]:
            del self.attempts[key]

    def is_allowed(self, key: str) -> bool:
        now = time.time()
        self._sweep(now)
        # Clean older entries
        self.attempts[key] = [t for t in self.attempts[key] if now - t < self.window_seconds]
        if len(self.attempts[key]) >= self.max_requests:
            return False
        self.attempts[key].append(now)
        return True


login_rate_limiter = RateLimiter(max_requests=10, window_seconds=60)


def extract_token(request: Request, creds: HTTPAuthorizationCredentials | None = None) -> str | None:
    """Extract token from Authorization header or cookie."""
    if creds and creds.credentials:
        return creds.credentials

    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        return auth_header[7:].strip()

    # Fallback to cookies
    cookie_token = (
        request.cookies.get("dexa_session")
        or request.cookies.get("session_token")
        or request.cookies.get("authjs.session-token")
    )
    if cookie_token:
        return cookie_token

    return None


UPLOAD_SCOPE = "upload"
# What an upload ticket may open. The frontend (BFF) issues one per upload.
UPLOAD_PURPOSES = ("submission", "scan-page", "reference-document")
# A ticket lives at most this long (the BFF issues 300 s; the margin covers clock skew).
UPLOAD_TICKET_MAX_SECONDS = 300 + 60


def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(security_bearer),
    db: Session = Depends(get_db),
) -> User:
    """
    Authenticate request via JWT token and resolve against database.
    Strictly rejects invalid signatures, expired tokens, invalid claims,
    and nonexistent users. Never fabricates dummy in-memory users.
    Scoped tokens (upload tickets, see ``upload_user``) are refused here.
    """
    return _authenticate(request, creds, db)


def upload_user(purpose: str) -> Callable:
    """Dependency like ``get_current_user`` that also accepts an upload ticket for ``purpose``.

    Vercel caps a request body that passes through the frontend at about 4.5 MB, so the
    browser uploads large files straight to the backend (``BACKEND_PUBLIC_URL``). It gets a
    ticket from the BFF for that one upload instead of its session: signed with
    ``INTERNAL_API_SECRET``, valid for 5 minutes, bound to the user (``sub``), the upload
    ``purpose``, the ``assignmentId`` and the exact request ``path``. A normal session token
    still works here, so local setups without ``BACKEND_PUBLIC_URL`` keep going through the BFF.
    """
    if purpose not in UPLOAD_PURPOSES:
        raise ValueError(f"Unknown upload purpose: {purpose}")

    def dependency(
        request: Request,
        creds: HTTPAuthorizationCredentials | None = Depends(security_bearer),
        db: Session = Depends(get_db),
    ) -> User:
        return _authenticate(request, creds, db, upload_purpose=purpose)

    return dependency


def max_body_bytes(limit: Callable[[], int], file_limit_mb: Callable[[], int]) -> Callable:
    """Refuse a request whose declared body is larger than ``limit()`` before reading it.

    Upload endpoints read the whole file into memory; checking Content-Length first means an
    oversized upload costs nothing. ``limit`` includes room for multipart framing; the message
    names ``file_limit_mb``, the limit people actually know. The endpoint still checks the real
    size of each file.
    """

    def dependency(request: Request) -> None:
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > limit():
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Ukuran unggahan melebihi batas {file_limit_mb()} MB per berkas.",
            )

    return dependency


def _check_upload_ticket(request: Request, payload: dict, purpose: str | None) -> None:
    """A ticket opens one upload endpoint, for one purpose and one assignment, briefly."""
    issued, expires = payload.get("iat"), payload.get("exp")
    lifetime_ok = (
        isinstance(issued, int | float)
        and isinstance(expires, int | float)
        and 0 < expires - issued <= UPLOAD_TICKET_MAX_SECONDS
    )
    assignment_id = request.path_params.get("assignment_id")
    valid = (
        purpose is not None
        and payload.get("scope") == UPLOAD_SCOPE
        and payload.get("purpose") == purpose
        and payload.get("path") == request.url.path
        and (assignment_id is None or payload.get("assignmentId") == assignment_id)
        and lifetime_ok
    )
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token unggah tidak berlaku untuk permintaan ini",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _authenticate(
    request: Request,
    creds: HTTPAuthorizationCredentials | None,
    db: Session,
    upload_purpose: str | None = None,
) -> User:
    token = extract_token(request, creds)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization header",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized: Invalid signature, expired token, or invalid issuer/audience",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if payload.get("scope") is not None:
        _check_upload_ticket(request, payload, upload_purpose)

    user_id = payload.get("sub") or payload.get("id")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token payload: missing subject",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Strictly verify user exists in database
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found in database or access revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # User's role and permissions are strictly derived from the validated database record
    return user


def require_roles(allowed_roles: list[Role]) -> Callable:
    def role_checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Forbidden: Akses khusus untuk role {[r.value for r in allowed_roles]}",
            )
        return current_user

    return role_checker


require_dosen = require_roles([Role.DOSEN])
require_mahasiswa = require_roles([Role.MAHASISWA])
