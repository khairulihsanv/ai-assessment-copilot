"""Where uploaded files live: local disk (default) or an S3-compatible bucket.

``STORAGE_BACKEND=local`` keeps files under ``STORAGE_DIR``. That is right for Docker with a
volume, but a host without a persistent disk (Render free tier) loses every file on restart
or redeploy. ``STORAGE_BACKEND=s3`` stores them in a bucket instead (Cloudflare R2, AWS S3,
MinIO, ...), configured with the ``S3_*`` variables. Object keys are the same in both, so the
database does not change when switching; existing files have to be copied across by hand.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import quote

from app.config import settings


def content_disposition(disposition: str, filename: str) -> str:
    """A Content-Disposition header that survives any file name.

    Headers are sent as latin-1, so a name like "Laporan – Bab 1.pdf" would crash the
    response. The plain ``filename`` gets an ASCII fallback, ``filename*`` the real name.
    """
    ascii_name = re.sub(r'[^\x20-\x7e]|["\\]', "_", filename).strip() or "file"
    return f"{disposition}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"


def _new_key(filename: str) -> str:
    return f"{uuid.uuid4().hex}{Path(filename).suffix}"


def _safe_key(object_key: str) -> str:
    # Keys are flat names; anything with a path is cut to its last part (no traversal).
    return Path(object_key).name


class Storage(Protocol):
    def save_sync(self, filename: str, data: bytes) -> str: ...
    def get_sync(self, object_key: str) -> bytes: ...
    def delete_sync(self, object_key: str) -> None: ...


class StorageService:
    """Local disk storage (default)."""

    def __init__(self, base_dir: str = settings.STORAGE_DIR):
        self.base_dir = Path(base_dir)
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _get_path(self, object_key: str) -> Path:
        return self.base_dir / _safe_key(object_key)

    def save_sync(self, filename: str, data: bytes) -> str:
        unique_name = _new_key(filename)
        (self.base_dir / unique_name).write_bytes(data)
        return unique_name

    def get_sync(self, object_key: str) -> bytes:
        target_path = self._get_path(object_key)
        if not target_path.exists():
            raise FileNotFoundError(f"File not found: {object_key}")
        return target_path.read_bytes()

    def delete_sync(self, object_key: str) -> None:
        target_path = self._get_path(object_key)
        if target_path.exists():
            target_path.unlink()


class S3Storage:
    """S3-compatible bucket storage (Cloudflare R2, AWS S3, MinIO)."""

    def __init__(self, bucket: str, client: Any, prefix: str = ""):
        if not bucket:
            raise RuntimeError("STORAGE_BACKEND=s3 membutuhkan S3_BUCKET.")
        self.bucket = bucket
        self.client = client
        self.prefix = prefix.strip("/")

    @classmethod
    def from_settings(cls) -> S3Storage:
        import boto3  # only needed when this backend is chosen
        from botocore.config import Config

        client = boto3.client(
            "s3",
            endpoint_url=settings.S3_ENDPOINT_URL or None,
            region_name=settings.S3_REGION or "auto",
            aws_access_key_id=settings.S3_ACCESS_KEY_ID or None,
            aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY or None,
            config=Config(retries={"max_attempts": 3, "mode": "standard"}, connect_timeout=10, read_timeout=60),
        )
        return cls(settings.S3_BUCKET, client, settings.S3_PREFIX)

    def _key(self, object_key: str) -> str:
        name = _safe_key(object_key)
        return f"{self.prefix}/{name}" if self.prefix else name

    def save_sync(self, filename: str, data: bytes) -> str:
        unique_name = _new_key(filename)
        self.client.put_object(Bucket=self.bucket, Key=self._key(unique_name), Body=data)
        return unique_name

    def get_sync(self, object_key: str) -> bytes:
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=self._key(object_key))
        except Exception as exc:
            code = getattr(exc, "response", {}).get("Error", {}).get("Code")
            if code in ("NoSuchKey", "404", "NotFound"):
                raise FileNotFoundError(f"File not found: {object_key}") from exc
            raise
        return response["Body"].read()

    def delete_sync(self, object_key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=self._key(object_key))


def build_storage() -> Storage:
    if settings.STORAGE_BACKEND == "s3":
        return S3Storage.from_settings()
    return StorageService()


storage: Storage = build_storage()
