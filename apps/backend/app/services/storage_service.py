import re
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote

from app.config import settings


def content_disposition(disposition: str, filename: str) -> str:
    """A Content-Disposition header that survives any file name.

    Headers are sent as latin-1, so a name like "Laporan – Bab 1.pdf" would crash the
    response. The plain ``filename`` gets an ASCII fallback, ``filename*`` the real name.
    """
    ascii_name = re.sub(r'[^\x20-\x7e]|["\\]', "_", filename).strip() or "file"
    return f"{disposition}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"


_SAFE_EXTENSION = re.compile(r"\.[a-z0-9]{1,10}")


def _stored_name(filename: str) -> str:
    """A random object name that keeps a short, plain extension (never the user's whole file name)."""
    ext = Path(filename).suffix.lower()
    if not _SAFE_EXTENSION.fullmatch(ext):
        ext = ""
    return f"{uuid.uuid4().hex}{ext}"


class StorageService:
    """Files on the local disk (STORAGE_DIR). The default; on Render's free plan the disk is lost on restart."""

    def __init__(self, base_dir: str = settings.STORAGE_DIR):
        self.base_dir = Path(base_dir)
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _get_path(self, object_key: str) -> Path:
        # Prevent directory traversal
        safe_name = Path(object_key).name
        return self.base_dir / safe_name

    def save_sync(self, filename: str, data: bytes) -> str:
        unique_name = _stored_name(filename)
        target_path = self.base_dir / unique_name
        target_path.write_bytes(data)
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
    """Files in an S3-compatible bucket (Cloudflare R2, AWS S3, MinIO, Backblaze B2).

    Same three methods and the same object keys as ``StorageService``, so the routers do not care.
    Switched on with STORAGE_BACKEND=s3 (see ``build_storage``); ``client`` is a boto3 S3 client.
    """

    def __init__(self, client: Any, bucket: str, prefix: str = ""):
        self.client = client
        self.bucket = bucket
        self.prefix = prefix.strip("/")

    def _key(self, object_key: str) -> str:
        name = Path(object_key).name  # same traversal rule as the local disk
        return f"{self.prefix}/{name}" if self.prefix else name

    def save_sync(self, filename: str, data: bytes) -> str:
        name = _stored_name(filename)
        self.client.put_object(Bucket=self.bucket, Key=self._key(name), Body=data)
        return name

    def get_sync(self, object_key: str) -> bytes:
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=self._key(object_key))
        except Exception as exc:  # noqa: BLE001 - botocore ClientError, matched by its code below
            code = getattr(exc, "response", {}).get("Error", {}).get("Code", "")
            if code in ("NoSuchKey", "404", "NotFound"):
                raise FileNotFoundError(f"File not found: {object_key}") from exc
            raise
        return bytes(response["Body"].read())

    def delete_sync(self, object_key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=self._key(object_key))


def build_storage() -> StorageService | S3Storage:
    """The storage chosen by STORAGE_BACKEND: ``local`` (default) or ``s3``. Fails fast on a half-set s3 config."""
    if settings.STORAGE_BACKEND != "s3":
        return StorageService()

    missing = [
        name
        for name, value in (
            ("S3_BUCKET", settings.S3_BUCKET),
            ("S3_ACCESS_KEY_ID", settings.S3_ACCESS_KEY_ID),
            ("S3_SECRET_ACCESS_KEY", settings.S3_SECRET_ACCESS_KEY),
        )
        if not value
    ]
    if missing:
        raise RuntimeError(f"STORAGE_BACKEND=s3 needs {', '.join(missing)} to be set.")

    import boto3  # imported here: local setups never load it

    client = boto3.client(
        "s3",
        endpoint_url=settings.S3_ENDPOINT_URL or None,
        region_name=settings.S3_REGION or None,
        aws_access_key_id=settings.S3_ACCESS_KEY_ID,
        aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
    )
    return S3Storage(client, settings.S3_BUCKET, settings.S3_KEY_PREFIX)


storage = build_storage()
