"""Pydantic request schemas for the administrator API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.enums import Role
from app.schemas.auth import EMAIL_REGEX


class ErrorStatusUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["OPEN", "ACKNOWLEDGED", "RESOLVED"]


class AdminCreateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    role: Role
    isActive: bool = True

    @field_validator("email")
    @classmethod
    def validate_email_format(cls, v: str) -> str:
        clean = v.strip().lower()
        if not EMAIL_REGEX.match(clean):
            raise ValueError("Email tidak valid")
        return clean


class AdminUpdateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=2, max_length=100)
    email: str | None = Field(default=None, min_length=3, max_length=255)
    role: Role | None = None
    isActive: bool | None = None

    @field_validator("email")
    @classmethod
    def validate_email_format(cls, v: str | None) -> str | None:
        if v is None:
            return None
        clean = v.strip().lower()
        if not EMAIL_REGEX.match(clean):
            raise ValueError("Email tidak valid")
        return clean


class AdminResetPasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    newPassword: str = Field(min_length=8, max_length=128)


class MaintenancePruneRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    retentionDays: int = Field(default=60, ge=7, le=365)
