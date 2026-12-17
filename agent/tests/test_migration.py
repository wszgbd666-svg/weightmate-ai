"""The v1.0 schema (5 tables, no v1.1 columns) must upgrade in place without losing rows."""
from __future__ import annotations

import pathlib
import tempfile

from sqlalchemy import inspect, text
from sqlmodel import SQLModel, Session, create_engine, select

from app.migrate import run_migrations
from app.models import ChatLog, DailySummary, MealLog, User

OLD_SCHEMA = [
    """CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR NOT NULL UNIQUE, display_name VARCHAR NOT NULL, created_at DATETIME NOT NULL)""",
    """CREATE TABLE meal_logs (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, food_name VARCHAR NOT NULL, kcal FLOAT NOT NULL, protein_g FLOAT NOT NULL, carbs_g FLOAT NOT NULL, fat_g FLOAT NOT NULL, meal_type VARCHAR NOT NULL, source VARCHAR NOT NULL, created_at DATETIME NOT NULL)""",
    """CREATE TABLE weight_logs (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, weight_kg FLOAT NOT NULL, source VARCHAR NOT NULL, created_at DATETIME NOT NULL)""",
    """CREATE TABLE chat_logs (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, role VARCHAR NOT NULL, content VARCHAR NOT NULL, created_at DATETIME NOT NULL)""",
    """CREATE TABLE daily_summaries (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, day VARCHAR NOT NULL, kcal FLOAT NOT NULL, protein_g FLOAT NOT NULL, meals INTEGER NOT NULL, text VARCHAR NOT NULL, created_at DATETIME NOT NULL)""",
]


def test_old_database_is_upgraded_in_place():
    db_path = pathlib.Path(tempfile.gettempdir()) / "wm_agent_migration_test.db"
    if db_path.exists():
        db_path.unlink()
    engine = create_engine(f"sqlite:///{db_path.as_posix()}", connect_args={"check_same_thread": False})
    with engine.begin() as conn:
        for ddl in OLD_SCHEMA:
            conn.execute(text(ddl))
        conn.execute(text("INSERT INTO users (id, username, display_name, created_at) VALUES (1, 'demo', '演示用户', '2026-12-16 00:00:00')"))
        conn.execute(text("INSERT INTO meal_logs (id, user_id, food_name, kcal, protein_g, carbs_g, fat_g, meal_type, source, created_at) VALUES (1, 1, '燕麦', 300, 10, 50, 5, 'breakfast', 'seed', '2026-12-16 01:00:00')"))
        conn.execute(text("INSERT INTO daily_summaries (id, user_id, day, kcal, protein_g, meals, text, created_at) VALUES (1, 1, '2026-12-16', 300, 10, 1, '旧版总结', '2026-12-16 13:00:00')"))

    # 1st pass: new tables + new columns + indexes
    SQLModel.metadata.create_all(engine)
    run_migrations(engine)
    # 2nd pass must be a no-op (idempotent)
    run_migrations(engine)

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    assert {"user_profiles", "exercise_logs", "step_logs", "chat_sessions", "user_memories"} <= tables
    assert {"eaten_at", "confirmed"} <= {c["name"] for c in inspector.get_columns("meal_logs")}
    assert "note" in {c["name"] for c in inspector.get_columns("weight_logs")}
    assert "session_id" in {c["name"] for c in inspector.get_columns("chat_logs")}
    assert {"payload_json", "missing"} <= {c["name"] for c in inspector.get_columns("daily_summaries")}
    indexes = {idx["name"] for idx in inspector.get_indexes("daily_summaries")}
    assert "uq_daily_summary_user_day" in indexes

    # old rows survive and read through the new models
    with Session(engine) as session:
        user = session.exec(select(User).where(User.username == "demo")).one()
        meal = session.get(MealLog, 1)
        assert meal.food_name == "燕麦" and meal.kcal == 300 and meal.source == "seed"
        assert meal.eaten_at is None and meal.confirmed is False
        chat = ChatLog(user_id=1, role="user", content="旧对话")  # new column has a default
        session.add(chat)
        session.commit()
        summary = session.get(DailySummary, 1)
        assert summary.text == "旧版总结" and summary.payload_json == "{}" and summary.missing == ""
        session.add(DailySummary(user_id=1, day="2026-12-17"))
        session.commit()
        assert len(session.exec(select(DailySummary).where(DailySummary.user_id == 1)).all()) == 2
    engine.dispose()
    db_path.unlink(missing_ok=True)
