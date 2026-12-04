"""OCR facts per scanned page, and optional question numbers per rubric criterion

Revision ID: a7b8c9d0e1f2
Revises: f6a7b8c9d0e1
Create Date: 2026-12-05 09:00:00.000000

Non-destructive: adds nullable columns only. Existing pages keep NULL ("not known"); existing criteria
keep NULL (no question mapping).
"""

from collections.abc import Sequence
from typing import Union

import sqlalchemy as sa
from alembic import op

revision: str = "a7b8c9d0e1f2"
down_revision: Union[str, None] = "f6a7b8c9d0e1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("submission_pages", sa.Column("engine", sa.String(), nullable=True))
    op.add_column("submission_pages", sa.Column("ocrConfidence", sa.Float(), nullable=True))
    op.add_column("submission_pages", sa.Column("ocrTokens", sa.Integer(), nullable=True))
    op.add_column("submission_pages", sa.Column("editRatio", sa.Float(), nullable=True))
    op.add_column("submission_pages", sa.Column("studentEdited", sa.Boolean(), nullable=True))
    op.add_column("rubric_criteria", sa.Column("questionRefs", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("rubric_criteria", "questionRefs")
    for column in ("studentEdited", "editRatio", "ocrTokens", "ocrConfidence", "engine"):
        op.drop_column("submission_pages", column)
