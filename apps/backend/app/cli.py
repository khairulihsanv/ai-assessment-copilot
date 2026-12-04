"""Command line tasks that must not be reachable from the website.

    python -m app.cli create-admin --email admin@kampus.ac.id --name "Nama Admin"

The first administrator is created here and nowhere else: the public register form refuses the
ADMIN role. The password is read from a prompt, or from the ADMIN_PASSWORD environment variable
for scripted setups, and is never taken from a command-line argument (it would show up in the
process list and shell history).
"""

from __future__ import annotations

import argparse
import getpass
import os
import sys

from app import database
from app.models.enums import Role
from app.models.models import User
from app.schemas.auth import EMAIL_REGEX
from app.security.passwords import hash_password

MIN_PASSWORD_LENGTH = 12


def create_admin(email: str, name: str, password: str) -> str:
    """Create an ADMIN account. Returns its id. Raises ValueError with a message for the operator."""
    clean_email = email.strip().lower()
    if not EMAIL_REGEX.match(clean_email):
        raise ValueError("Email tidak valid.")
    if len(name.strip()) < 2:
        raise ValueError("Nama minimal 2 karakter.")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Kata sandi admin minimal {MIN_PASSWORD_LENGTH} karakter.")

    db = database.SessionLocal()
    try:
        if db.query(User).filter(User.email == clean_email).first():
            raise ValueError("Email sudah terdaftar. Gunakan email lain; akun yang ada tidak diubah.")
        user = User(name=name.strip(), email=clean_email, passwordHash=hash_password(password), role=Role.ADMIN)
        db.add(user)
        db.commit()
        return str(user.id)
    finally:
        db.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create-admin", help="Buat akun ADMIN pertama (tidak lewat form register).")
    create.add_argument("--email", required=True)
    create.add_argument("--name", required=True)
    args = parser.parse_args(argv)

    if args.command == "create-admin":
        password = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Kata sandi admin: ")
        if not os.environ.get("ADMIN_PASSWORD") and getpass.getpass("Ulangi kata sandi: ") != password:
            print("Kata sandi tidak sama.", file=sys.stderr)
            return 1
        try:
            user_id = create_admin(args.email, args.name, password)
        except ValueError as exc:
            print(f"Gagal: {exc}", file=sys.stderr)
            return 1
        print(f"Admin dibuat (id {user_id}). Masuk lewat halaman login lalu buka /admin/ai.")
        return 0
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
