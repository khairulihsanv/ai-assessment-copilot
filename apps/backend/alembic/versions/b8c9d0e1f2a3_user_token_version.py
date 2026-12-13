"""Token version per user, so logout revokes every session token issued before it

Revision ID: b8c9d0e1f2a3
Revises: a7b8c9d0e1f2
Create Date: 2026-12-13 09:00:00.000000

Non-destructive: one NOT NULL column with server default 0. Existing tokens carry no version and
are read as version 0, so nobody is logged out by the deployment itself.
"""

from collections.abc import Sequence
from typing import Union

import sqlalchemy as sa
from alembic import op

revision: str = "b8c9d0e1f2a3"
down_revision: Union[str, None] = "a7b8c9d0e1f2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("tokenVersion", sa.Integer(), server_default="0", nullable=False))


def downgrade() -> None:
    op.drop_column("users", "tokenVersion")
