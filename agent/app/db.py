"""Database engine, session dependency and demo seed data."""
from __future__ import annotations

from collections.abc import Generator

from sqlmodel import Session, SQLModel, create_engine, select

from .config import settings
from .models import MealLog, User, WeightLog

_connect_args = (
    {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
)
engine = create_engine(settings.database_url, connect_args=_connect_args, echo=False)


def init_db() -> None:
    """Create tables and a demo account with a couple of sample records."""
    SQLModel.metadata.create_all(engine)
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
                )
            )
            session.add(WeightLog(user_id=user.id, weight_kg=72.4, source="seed"))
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
