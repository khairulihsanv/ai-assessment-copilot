"""Add admin observability tables and user active/last-login columns.

Non-destructive migration: adds nullable/defaulted columns to users and creates
error_events, activity_logs, and http_metrics_hourly with supporting indexes.

Revision ID: e2f3a4b5c6d7
Revises: d1e2f3a4b5c6
Create Date: 2027-01-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "e2f3a4b5c6d7"
down_revision: str | None = "d1e2f3a4b5c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _json_type():
    return sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql")


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("isActive", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "users",
        sa.Column("lastLoginAt", sa.DateTime(), nullable=True),
    )

    op.create_table(
        "error_events",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("fingerprint", sa.String(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("severity", sa.String(), nullable=False, server_default="ERROR"),
        sa.Column("status", sa.String(), nullable=False, server_default="OPEN"),
        sa.Column("requestId", sa.String(), nullable=True),
        sa.Column("method", sa.String(), nullable=True),
        sa.Column("route", sa.String(), nullable=True),
        sa.Column("httpStatus", sa.Integer(), nullable=True),
        sa.Column("errorType", sa.String(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("stackTrace", sa.Text(), nullable=True),
        sa.Column("userId", sa.String(), nullable=True),
        sa.Column("userRole", sa.String(), nullable=True),
        sa.Column("meta", _json_type(), nullable=True),
        sa.Column("occurrences", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("firstSeenAt", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("lastSeenAt", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("resolvedById", sa.String(), nullable=True),
        sa.Column("resolvedAt", sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_error_events_fingerprint", "error_events", ["fingerprint"])
    op.create_index("ix_error_events_source", "error_events", ["source"])
    op.create_index("ix_error_events_status", "error_events", ["status"])
    op.create_index("ix_error_events_requestId", "error_events", ["requestId"])
    op.create_index("ix_error_events_lastSeenAt", "error_events", ["lastSeenAt"])
    op.create_index("ix_error_events_status_last_seen", "error_events", ["status", "lastSeenAt"])
    op.create_index("ix_error_events_source_last_seen", "error_events", ["source", "lastSeenAt"])

    op.create_table(
        "activity_logs",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("actorId", sa.String(), nullable=True),
        sa.Column("actorName", sa.String(), nullable=True),
        sa.Column("actorRole", sa.String(), nullable=True),
        sa.Column("action", sa.String(), nullable=False),
        sa.Column("targetType", sa.String(), nullable=True),
        sa.Column("targetId", sa.String(), nullable=True),
        sa.Column("status", sa.String(), nullable=False, server_default="SUCCESS"),
        sa.Column("requestId", sa.String(), nullable=True),
        sa.Column("ipAddress", sa.String(), nullable=True),
        sa.Column("meta", _json_type(), nullable=True),
        sa.Column("createdAt", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_activity_logs_actorId", "activity_logs", ["actorId"])
    op.create_index("ix_activity_logs_actorRole", "activity_logs", ["actorRole"])
    op.create_index("ix_activity_logs_action", "activity_logs", ["action"])
    op.create_index("ix_activity_logs_requestId", "activity_logs", ["requestId"])
    op.create_index("ix_activity_logs_createdAt", "activity_logs", ["createdAt"])
    op.create_index("ix_activity_logs_action_created", "activity_logs", ["action", "createdAt"])

    op.create_table(
        "http_metrics_hourly",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("bucketStart", sa.DateTime(), nullable=False),
        sa.Column("method", sa.String(), nullable=False),
        sa.Column("route", sa.String(), nullable=False),
        sa.Column("totalCount", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error4xxCount", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error5xxCount", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("totalDurationMs", sa.Float(), nullable=False, server_default="0"),
        sa.Column("maxDurationMs", sa.Float(), nullable=False, server_default="0"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "bucketStart",
            "method",
            "route",
            name="http_metrics_hourly_bucket_method_route_key",
        ),
    )
    op.create_index("ix_http_metrics_hourly_bucketStart", "http_metrics_hourly", ["bucketStart"])


def downgrade() -> None:
    op.drop_index("ix_http_metrics_hourly_bucketStart", table_name="http_metrics_hourly")
    op.drop_table("http_metrics_hourly")

    op.drop_index("ix_activity_logs_action_created", table_name="activity_logs")
    op.drop_index("ix_activity_logs_createdAt", table_name="activity_logs")
    op.drop_index("ix_activity_logs_requestId", table_name="activity_logs")
    op.drop_index("ix_activity_logs_action", table_name="activity_logs")
    op.drop_index("ix_activity_logs_actorRole", table_name="activity_logs")
    op.drop_index("ix_activity_logs_actorId", table_name="activity_logs")
    op.drop_table("activity_logs")

    op.drop_index("ix_error_events_source_last_seen", table_name="error_events")
    op.drop_index("ix_error_events_status_last_seen", table_name="error_events")
    op.drop_index("ix_error_events_lastSeenAt", table_name="error_events")
    op.drop_index("ix_error_events_requestId", table_name="error_events")
    op.drop_index("ix_error_events_status", table_name="error_events")
    op.drop_index("ix_error_events_source", table_name="error_events")
    op.drop_index("ix_error_events_fingerprint", table_name="error_events")
    op.drop_table("error_events")

    op.drop_column("users", "lastLoginAt")
    op.drop_column("users", "isActive")
