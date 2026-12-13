"""AI settings per use case, their audit log, AI usage counters, and the ADMIN role

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2026-12-04 09:00:00.000000

Non-destructive: adds three tables and one value to the "Role" enum. Nothing is dropped or rewritten.
Downgrade drops the three tables. The ADMIN value stays in the enum (PostgreSQL cannot remove an enum
value); it is harmless when no user has it.
"""

from collections.abc import Sequence
from typing import Union

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e1"
down_revision: Union[str, None] = "e5f6a7b8c9d0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A new enum value cannot be used in the transaction that adds it; nothing here uses it.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE \"Role\" ADD VALUE IF NOT EXISTS 'ADMIN'")

    op.create_table(
        "ai_settings",
        sa.Column("use_case", sa.String(), primary_key=True),
        sa.Column("provider", sa.String(), nullable=True),
        sa.Column("model", sa.String(), nullable=True),
        sa.Column("timeout_seconds", sa.Float(), nullable=True),
        sa.Column("max_prompt_tokens", sa.Integer(), nullable=True),
        sa.Column("max_retries", sa.Integer(), nullable=True),
        sa.Column("reasoning_effort", sa.String(), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=True),
        sa.Column("fallback_enabled", sa.Boolean(), nullable=True),
        sa.Column("fallback_model", sa.String(), nullable=True),
        sa.Column("input_cost_per_mtok", sa.Float(), nullable=True),
        sa.Column("output_cost_per_mtok", sa.Float(), nullable=True),
        sa.Column("updated_by", sa.String(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "ai_settings_audit",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("use_case", sa.String(), nullable=False),
        sa.Column("changed_by", sa.String(), nullable=False),
        sa.Column("changed_by_name", sa.String(), nullable=False),
        sa.Column("changed_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("changes", sa.dialects.postgresql.JSONB(), nullable=False),
    )
    op.create_index("ix_ai_settings_audit_use_case", "ai_settings_audit", ["use_case"])
    op.create_index("ix_ai_settings_audit_changed_at", "ai_settings_audit", ["changed_at"])
    op.create_table(
        "ai_usage",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("use_case", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("model", sa.String(), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("completion_tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("success", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("latency_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_ai_usage_created_use_case", "ai_usage", ["created_at", "use_case"])


def downgrade() -> None:
    op.drop_index("ix_ai_usage_created_use_case", table_name="ai_usage")
    op.drop_table("ai_usage")
    op.drop_index("ix_ai_settings_audit_changed_at", table_name="ai_settings_audit")
    op.drop_index("ix_ai_settings_audit_use_case", table_name="ai_settings_audit")
    op.drop_table("ai_settings_audit")
    op.drop_table("ai_settings")
