"""Database engine, session dependency and demo seed data."""
from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine, select

from .config import settings
from .migrate import run_migrations
from .models import MealLog, User, UserProfile, WeightLog

_connect_args = (
    {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
)
engine = create_engine(settings.database_url, connect_args=_connect_args, echo=False)

if settings.database_url.startswith("sqlite"):

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _connection_record) -> None:  # noqa: ANN001
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


def init_db() -> None:
    """Create tables, migrate older databases in place, seed the demo account."""
    SQLModel.metadata.create_all(engine)
    run_migrations(engine)
    with Session(engine) as session:
        user = session.exec(select(User).where(User.username == "demo")).first()
        if user is None:
            user = User(username="demo", display_name="演示用户")
            session.add(user)
            session.commit()
            session.refresh(user)

            session.add(
                MealLog(
                    user_id=user.id,
                    food_name="燕麦牛奶早餐",
                    kcal=380,
                    protein_g=18,
                    carbs_g=52,
                    fat_g=11,
                    meal_type="breakfast",
                    source="seed",
                    confirmed=True,
                )
            )
            session.add(WeightLog(user_id=user.id, weight_kg=72.4, source="seed"))
            session.add(
                UserProfile(
                    user_id=user.id,
                    sex="male",
                    age=30,
                    height_cm=175,
                    activity_level="light",
                    target_weight_kg=68.0,
                    goal_type="lose",
                    weekly_rate_kg=0.5,
                    timezone="Asia/Shanghai",
                )
            )
            session.commit()


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session


def get_or_create_user(session: Session, username: str, display_name: str = "") -> User:
    user = session.exec(select(User).where(User.username == username)).first()
    if user is None:
        user = User(username=username, display_name=display_name or username)
        session.add(user)
        session.commit()
        session.refresh(user)
    return user
