import pytest

from app.config import settings
from app.services import storage_service
from app.services.storage_service import S3Storage, StorageService, build_storage


class FakeClientError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class FakeS3Client:
    """Just enough of boto3's S3 client: put_object / get_object / delete_object over a dict."""

    def __init__(self):
        self.objects: dict[tuple[str, str], bytes] = {}

    def put_object(self, Bucket, Key, Body):
        self.objects[(Bucket, Key)] = bytes(Body)

    def get_object(self, Bucket, Key):
        if (Bucket, Key) not in self.objects:
            raise FakeClientError("NoSuchKey")
        data = self.objects[(Bucket, Key)]

        class Body:
            def read(self_inner):
                return data

        return {"Body": Body()}

    def delete_object(self, Bucket, Key):
        self.objects.pop((Bucket, Key), None)


@pytest.mark.parametrize(
    "make", [lambda tmp: StorageService(str(tmp)), lambda tmp: S3Storage(FakeS3Client(), "bkt", "dexa")]
)
def test_both_storages_save_read_and_delete(tmp_path, make):
    store = make(tmp_path)
    key = store.save_sync("Laporan Akhir.PDF", b"isi berkas")
    assert key.endswith(".pdf") and "Laporan" not in key
    assert store.get_sync(key) == b"isi berkas"
    store.delete_sync(key)
    with pytest.raises(FileNotFoundError):
        store.get_sync(key)


@pytest.mark.parametrize("make", [lambda tmp: StorageService(str(tmp)), lambda tmp: S3Storage(FakeS3Client(), "bkt")])
def test_odd_extensions_are_not_kept_and_traversal_is_flattened(tmp_path, make):
    store = make(tmp_path)
    assert "." not in store.save_sync("x." + "a" * 40, b"1")
    assert "." not in store.save_sync("x.p/h p", b"1")
    key = store.save_sync("a.pdf", b"aman")
    assert store.get_sync(f"../../{key}") == b"aman"


def test_s3_storage_uses_its_prefix_and_bucket():
    client = FakeS3Client()
    store = S3Storage(client, "bkt", "/dexa/")
    key = store.save_sync("a.docx", b"x")
    assert list(client.objects) == [("bkt", f"dexa/{key}")]


def test_default_storage_is_the_local_disk():
    assert settings.STORAGE_BACKEND == "local"
    assert isinstance(build_storage(), StorageService)


def test_s3_backend_needs_its_settings(monkeypatch):
    monkeypatch.setattr(settings, "STORAGE_BACKEND", "s3")
    monkeypatch.setattr(settings, "S3_BUCKET", "")
    with pytest.raises(RuntimeError, match="S3_BUCKET"):
        build_storage()


def test_s3_backend_builds_a_client_from_settings(monkeypatch):
    monkeypatch.setattr(settings, "STORAGE_BACKEND", "s3")
    monkeypatch.setattr(settings, "S3_BUCKET", "bkt")
    monkeypatch.setattr(settings, "S3_ACCESS_KEY_ID", "id")
    monkeypatch.setattr(settings, "S3_SECRET_ACCESS_KEY", "secret")
    monkeypatch.setattr(settings, "S3_ENDPOINT_URL", "https://example.r2.cloudflarestorage.com")
    built = build_storage()
    assert isinstance(built, S3Storage)
    assert built.bucket == "bkt"
    assert storage_service.storage is not built  # the module-level storage is built once at import
