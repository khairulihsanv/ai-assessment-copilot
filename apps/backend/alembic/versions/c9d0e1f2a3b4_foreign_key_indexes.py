"""Indexes on the foreign keys that lists and access checks filter on

Measured with scripts/seed_perf.py + scripts/bench_api.py (docs/performance/PERFORMANCE_AUDIT.md).
Postgres does not index a foreign key by itself: "a lecturer's classes", "a class's tasks",
"a student's submissions" and the cascades of a delete each scanned the whole table.
Only adds indexes; IF NOT EXISTS so a database where someone already added one by hand still upgrades.

Revision ID: c9d0e1f2a3b4
Revises: b8c9d0e1f2a3
Create Date: 2026-12-13
"""

from collections.abc import Sequence

from alembic import op

revision: str = "c9d0e1f2a3b4"
down_revision: str | None = "b8c9d0e1f2a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

INDEXES = [
    ("classes_dosenId_idx", "classes", "dosenId"),
    ("assignments_classId_idx", "assignments", "classId"),
    ("assignments_rubricId_idx", "assignments", "rubricId"),
    ("rubrics_classId_idx", "rubrics", "classId"),
    ("rubric_criteria_rubricId_idx", "rubric_criteria", "rubricId"),
    ("enrollments_mahasiswaId_idx", "enrollments", "mahasiswaId"),
    ("submissions_mahasiswaId_idx", "submissions", "mahasiswaId"),
    ("evaluation_runs_submissionId_idx", "evaluation_runs", "submissionId"),
    ("grade_revisions_submissionId_idx", "grade_revisions", "submissionId"),
    ("grade_revisions_versionId_idx", "grade_revisions", "versionId"),
    ("documents_assignmentId_idx", "documents", "assignmentId"),
    ("reference_set_documents_documentVersionId_idx", "reference_set_documents", "documentVersionId"),
]


def upgrade() -> None:
    for name, table, column in INDEXES:
        op.create_index(name, table, [column], if_not_exists=True)


def downgrade() -> None:
    for name, table, _column in reversed(INDEXES):
        op.drop_index(name, table_name=table, if_exists=True)
