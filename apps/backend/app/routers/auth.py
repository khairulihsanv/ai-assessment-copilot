import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.enums import Role
from app.models.models import User, utc_now
from app.schemas.auth import LoginRequest, RegisterRequest, TokenResponse, UserResponse
from app.security.dependencies import get_current_user, login_rate_limiter
from app.security.passwords import hash_password, verify_password
from app.security.rate_limit import rate_limit
from app.security.tokens import create_access_token
from app.services.observability import record_activity

logger = logging.getLogger("auth")


def _mask_email(email: str) -> str:
    """b***@example.com: enough to spot abuse in logs without storing the address (SEC-12)."""
    local, _, domain = (email or "").strip().partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


def _secure_cookie() -> bool:
    # The BFF sets the browser cookie itself; this one only matters for direct API clients.
    return settings.ENVIRONMENT == "production"


auth_router = APIRouter(prefix="/auth", tags=["auth"])


@auth_router.post("/login", response_model=TokenResponse)
def login(req: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else "unknown"
    # Same normalisation as the lookup below, so "Budi@x.com" and "budi@x.com" share one limit.
    rate_key = f"{client_ip}:{req.email.lower().strip()}"

    if not login_rate_limiter.is_allowed(rate_key):
        logger.warning(f"Rate limit exceeded for login attempt from {client_ip}")
        record_activity(
            action="AUTH_LOGIN_FAILED",
            status="FAILED",
            ip_address=client_ip,
            meta={"reason": "RATE_LIMIT", "email": _mask_email(req.email)},
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Terlalu banyak percobaan login. Silakan tunggu 1 menit.",
        )

    try:
        user = db.query(User).filter(User.email == req.email.lower().strip()).first()
    except Exception as e:
        logger.error(f"Database error during login query: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gangguan koneksi database. Silakan coba sesaat lagi.",
        ) from e

    if not user:
        logger.info("Failed login attempt: account not found for %s", _mask_email(req.email))
        record_activity(
            action="AUTH_LOGIN_FAILED",
            status="FAILED",
            ip_address=client_ip,
            meta={"reason": "INVALID_CREDENTIALS", "email": _mask_email(req.email)},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email atau kata sandi tidak cocok. Silakan coba lagi.",
        )

    if not verify_password(req.password, user.passwordHash, email=user.email):
        logger.info(f"Failed login attempt: wrong password for user_id={user.id}")
        record_activity(
            action="AUTH_LOGIN_FAILED",
            status="FAILED",
            actor=user,
            ip_address=client_ip,
            meta={"reason": "INVALID_CREDENTIALS", "email": _mask_email(req.email)},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email atau kata sandi tidak cocok. Silakan coba lagi.",
        )

    if not getattr(user, "isActive", True):
        logger.info(f"Failed login attempt: disabled account user_id={user.id}")
        record_activity(
            action="AUTH_LOGIN_FAILED",
            status="FAILED",
            actor=user,
            ip_address=client_ip,
            meta={"reason": "ACCOUNT_DISABLED"},
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Akun Anda dinonaktifkan oleh administrator.",
        )

    user.lastLoginAt = utc_now()  # type: ignore[assignment]
    db.commit()
    record_activity(
        action="AUTH_LOGIN",
        actor=user,
        ip_address=client_ip,
    )

    token = create_access_token(
        {
            "sub": user.id,
            "email": user.email,
            "name": user.name,
            "role": user.role.value if hasattr(user.role, "value") else str(user.role),
            "tv": user.tokenVersion or 0,
        }
    )

    # Set HttpOnly, Secure, SameSite cookie
    response.set_cookie(
        key="dexa_session",
        value=token,
        httponly=True,
        secure=_secure_cookie(),
        samesite="lax",
        max_age=12 * 3600,
        path="/",
    )

    return TokenResponse(
        access_token=token,
        token_type="Bearer",
        user=UserResponse(
            id=user.id,
            name=user.name,
            email=user.email,
            role=user.role,
            avatarUrl=user.avatarUrl,
            isActive=bool(getattr(user, "isActive", True)),
            lastLoginAt=user.lastLoginAt,
            createdAt=user.createdAt,
        ),
    )


@auth_router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("register", max_requests=10, window_seconds=600, per="ip"))],
)
def register(req: RegisterRequest, response: Response, db: Session = Depends(get_db)):
    clean_email = req.email.lower().strip()

    # Disallow unauthorized arbitrary roles (only DOSEN or MAHASISWA)
    if req.role not in (Role.DOSEN, Role.MAHASISWA):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Role registrasi tidak sah.",
        )

    try:
        existing = db.query(User).filter(User.email == clean_email).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Email sudah terdaftar. Silakan gunakan email lain atau login.",
            )

        hashed = hash_password(req.password)
        new_user = User(
            name=req.name.strip(),
            email=clean_email,
            passwordHash=hashed,
            role=req.role,
            isActive=True,
            lastLoginAt=utc_now(),
        )
        db.add(new_user)
        db.commit()
        db.refresh(new_user)
        record_activity(
            action="AUTH_REGISTER",
            actor=new_user,
            target_type="USER",
            target_id=str(new_user.id),
        )
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        logger.error(f"Error registering user: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memproses pendaftaran. Periksa koneksi database Anda.",
        ) from e

    token = create_access_token(
        {
            "sub": new_user.id,
            "email": new_user.email,
            "name": new_user.name,
            "role": new_user.role.value if hasattr(new_user.role, "value") else str(new_user.role),
            "tv": new_user.tokenVersion or 0,
        }
    )

    response.set_cookie(
        key="dexa_session",
        value=token,
        httponly=True,
        secure=_secure_cookie(),
        samesite="lax",
        max_age=12 * 3600,
        path="/",
    )

    return TokenResponse(
        access_token=token,
        token_type="Bearer",
        user=UserResponse(
            id=new_user.id,
            name=new_user.name,
            email=new_user.email,
            role=new_user.role,
            avatarUrl=new_user.avatarUrl,
            isActive=bool(getattr(new_user, "isActive", True)),
            lastLoginAt=new_user.lastLoginAt,
            createdAt=new_user.createdAt,
        ),
    )


@auth_router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)):
    return UserResponse(
        id=current_user.id,
        name=current_user.name,
        email=current_user.email,
        role=current_user.role,
        avatarUrl=current_user.avatarUrl,
        isActive=bool(getattr(current_user, "isActive", True)),
        lastLoginAt=current_user.lastLoginAt,
        createdAt=current_user.createdAt,
    )


@auth_router.post("/logout")
def logout(response: Response, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """End every session of this user: tokens signed before now stop working (SEC-09)."""
    current_user.tokenVersion = (current_user.tokenVersion or 0) + 1  # type: ignore[assignment]
    db.commit()
    record_activity(action="AUTH_LOGOUT", actor=current_user)
    response.delete_cookie(key="dexa_session", path="/")
    return {"success": True, "message": "Berhasil logout"}
