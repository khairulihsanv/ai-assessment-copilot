"""Test data for the E2E and integration tests, written through the backend's own models.

    echo '<json>' | python -m scripts.test_fixtures create|select|update|delete   (from apps/backend)

Reads one JSON document on stdin and prints the result as JSON on stdout. Runs only against the
disposable test database in TEST_DATABASE_URL (same rules as the pytest guard), never DATABASE_URL.

create  [{"ref": "dosen", "model": "User", "values": {...}}, ...]
        Rows are inserted in order, in one transaction. A value "$ref:<name>" becomes the id of an
        earlier row. For User, "password" is hashed into passwordHash. Enum columns take the enum
        name ("DOSEN"), date columns an ISO 8601 string. Prints {"<ref>": "<id>", ...}.
select  {"model": "DocumentChunk", "where": {...}, "fields": ["id", ...]}
        Prints the matching rows as a list of objects with the requested fields.
update  {"model": "Submission", "where": {"id": "..."}, "values": {...}}
        Prints {"updated": <count>}. Used for links that point both ways, such as a submission
        and its active version.
delete  {"model": "User", "where": {"id": ["a", "b"]}}
        A list value matches any of its items. Foreign keys cascade, so deleting users removes
        their classes, assignments and submissions. Prints {"deleted": <count>}.
"""

from __future__ import annotations

import json
import os
import secrets
import sys
import urllib.parse
from datetime import datetime
from enum import Enum
from typing import Any

FORBIDDEN_DB_WORDS = ("copilot", "prod", "production", "live")
LOOPBACK_HOSTS = ("localhost", "127.0.0.1", "::1", "postgres")


def require_test_database_url() -> str:
    url = os.environ.get("TEST_DATABASE_URL", "")
    parsed = urllib.parse.urlparse(url)
    name = parsed.path.lstrip("/").lower()
    if (
        parsed.scheme not in ("postgresql", "postgres")
        or parsed.hostname not in LOOPBACK_HOSTS
        or "test" not in name
        or any(word in name for word in FORBIDDEN_DB_WORDS)
    ):
        raise SystemExit("TEST_DATABASE_URL harus database tes lokal (nama mengandung 'test').")
    return url


# The app reads its settings when it is imported, so point it at the test database first. The
# signing secret is never used here, but app.config refuses to load without one.
os.environ["DATABASE_URL"] = require_test_database_url()
os.environ.setdefault("INTERNAL_API_SECRET", secrets.token_hex(32))

from sqlalchemy import DateTime, inspect  # noqa: E402
from sqlalchemy import Enum as SQLEnum  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import models  # noqa: E402
from app.security.passwords import hash_password  # noqa: E402


def model_class(name: str) -> Any:
    cls = getattr(models, name, None)
    if cls is None or not hasattr(cls, "__tablename__"):
        raise SystemExit(f"Model tidak dikenal: {name}")
    return cls


def is_datetime(column_type: Any) -> bool:
    # UTCDateTime is a TypeDecorator around DateTime, so look at what it wraps.
    return isinstance(getattr(column_type, "impl", column_type), DateTime)


def to_column_value(cls: Any, key: str, value: Any) -> Any:
    column = inspect(cls).columns.get(key)
    if column is None:
        raise SystemExit(f"{cls.__name__} tidak punya kolom {key}")
    if isinstance(value, str) and isinstance(column.type, SQLEnum) and column.type.enum_class:
        enum_class: type[Enum] = column.type.enum_class
        return enum_class[value]
    if isinstance(value, str) and is_datetime(column.type):
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    return value


def filters(cls: Any, where: dict[str, Any]) -> list[Any]:
    clauses = []
    for key, value in where.items():
        column = getattr(cls, key)
        if isinstance(value, list):
            clauses.append(column.in_([to_column_value(cls, key, v) for v in value]))
        else:
            clauses.append(column == to_column_value(cls, key, value))
    return clauses


def create(rows: list[dict[str, Any]], db: Any) -> dict[str, str]:
    ids: dict[str, str] = {}
    for row in rows:
        cls = model_class(row["model"])
        values = dict(row["values"])
        if "password" in values:
            values["passwordHash"] = hash_password(values.pop("password"))
        for key, value in values.items():
            if isinstance(value, str) and value.startswith("$ref:"):
                values[key] = ids[value.removeprefix("$ref:")]
            values[key] = to_column_value(cls, key, values[key])
        obj = cls(**values)
        db.add(obj)
        db.flush()
        if row.get("ref"):
            ids[row["ref"]] = obj.id
    return ids


def select(query: dict[str, Any], db: Any) -> list[dict[str, Any]]:
    cls = model_class(query["model"])
    rows = db.query(cls).filter(*filters(cls, query.get("where", {}))).all()
    out = []
    for obj in rows:
        item = {}
        for field in query["fields"]:
            value = getattr(obj, field)
            item[field] = value.name if isinstance(value, Enum) else value
        out.append(item)
    return out


def update(query: dict[str, Any], db: Any) -> dict[str, int]:
    cls = model_class(query["model"])
    where = query.get("where")
    if not where:
        raise SystemExit("update butuh where; mengubah seluruh tabel tidak diizinkan.")
    values = {key: to_column_value(cls, key, value) for key, value in query["values"].items()}
    count = db.query(cls).filter(*filters(cls, where)).update(values, synchronize_session=False)
    return {"updated": count}


def delete(query: dict[str, Any], db: Any) -> dict[str, int]:
    cls = model_class(query["model"])
    where = query.get("where")
    if not where:
        raise SystemExit("delete butuh where; menghapus seluruh tabel tidak diizinkan.")
    count = db.query(cls).filter(*filters(cls, where)).delete(synchronize_session=False)
    return {"deleted": count}


COMMANDS = {"create": create, "select": select, "update": update, "delete": delete}


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in COMMANDS:
        raise SystemExit("Pakai: python -m scripts.test_fixtures create|select|update|delete < data.json")
    payload = json.load(sys.stdin)
    db = SessionLocal()
    try:
        result = COMMANDS[sys.argv[1]](payload, db)
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()
    json.dump(result, sys.stdout, default=lambda v: v.isoformat() if isinstance(v, datetime) else str(v))


if __name__ == "__main__":
    main()
