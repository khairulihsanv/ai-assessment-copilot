"""Allow PowerPoint submissions without rewriting existing rows."""

from alembic import op

revision = "d1e2f3a4b5c6"
down_revision = "a1b2c3d4e5f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""ALTER TYPE "SubmissionType" ADD VALUE IF NOT EXISTS 'PPTX'""")


def downgrade() -> None:
    # Removing a PostgreSQL enum value would invalidate existing submissions.
    pass
