"""Idempotent, additive schema migration for existing databases.

`SQLModel.metadata.create_all` creates new tables but never alters existing
ones, so columns added to tables that already exist on a deployed instance are
applied here with plain `ALTER TABLE ... ADD COLUMN` / `CREATE INDEX IF NOT
EXISTS`. Nothing is dropped or renamed: old data stays readable.
"""
from __future__ import annotations

import logging

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

logger = logging.getLogger("weightmate.migrate")

# table -> {column: DDL fragment} for columns introduced after the first release
_COLUMNS: dict[str, dict[str, str]] = {
    "users": {
        "password_hash": "VARCHAR NOT NULL DEFAULT ''",
    },
    "meal_logs": {
        "eaten_at": "DATETIME",
        "confirmed": "BOOLEAN NOT NULL DEFAULT 0",
        "client_id": "VARCHAR NOT NULL DEFAULT ''",
        "updated_at": "DATETIME",
    },
    "weight_logs": {
        "note": "VARCHAR NOT NULL DEFAULT ''",
        "client_id": "VARCHAR NOT NULL DEFAULT ''",
        "updated_at": "DATETIME",
    },
    "chat_logs": {
        "session_id": "VARCHAR NOT NULL DEFAULT 'default'",
    },
    "exercise_logs": {
        "client_id": "VARCHAR NOT NULL DEFAULT ''",
        "updated_at": "DATETIME",
    },
    "daily_summaries": {
        "payload_json": "VARCHAR NOT NULL DEFAULT '{}'",
        "missing": "VARCHAR NOT NULL DEFAULT ''",
    },
}

_INDEXES = (
    "CREATE INDEX IF NOT EXISTS ix_chat_logs_session_id ON chat_logs (session_id)",
    "CREATE INDEX IF NOT EXISTS ix_meal_logs_eaten_at ON meal_logs (eaten_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_daily_summary_user_day ON daily_summaries (user_id, day)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_step_logs_user_day ON step_logs (user_id, day)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_session ON chat_sessions (user_id, session_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_docs_user_key ON sync_docs (user_id, key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_logs_user_client ON meal_logs (user_id, client_id) WHERE client_id != ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_weight_logs_user_client ON weight_logs (user_id, client_id) WHERE client_id != ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_exercise_logs_user_client ON exercise_logs (user_id, client_id) WHERE client_id != ''",
)


def run_migrations(engine: Engine) -> None:
    """Bring an existing database up to the current model without losing data."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    with engine.begin() as conn:
        for table, columns in _COLUMNS.items():
            if table not in tables:
                continue
            existing = {col["name"] for col in inspector.get_columns(table)}
            for name, ddl in columns.items():
                if name in existing:
                    continue
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
                logger.info("migration: added %s.%s", table, name)
        for statement in _INDEXES:
            try:
                conn.execute(text(statement))
            except Exception as exc:  # noqa: BLE001 - a duplicate-key clash must not stop startup
                logger.warning("migration: index skipped [%s]: %s", statement, exc)
