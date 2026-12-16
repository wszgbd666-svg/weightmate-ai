"""Nightly scheduled job: generate and store a one-paragraph daily summary per user."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta

from sqlmodel import Session, select

from .config import settings
from .db import engine
from .models import DailySummary, User
from .tools import today_summary

logger = logging.getLogger("weightmate.scheduler")


def _summary_text(s: dict) -> str:
    if s["meals"] == 0:
        return "今天还没有记录饮食。明天花 30 秒补一条早餐，就能看到趋势。"
    return (
        f"今天共记录 {s['meals']} 餐、约 {round(s['kcal'])} kcal，蛋白质 {round(s['protein_g'])} g。"
        f"保持这个节奏，明天注意蛋白质和蔬菜的搭配。"
    )


def generate_daily_summaries() -> list[dict]:
    """Create/update today's DailySummary row for every user. Returns the rows."""
    created: list[dict] = []
    with Session(engine) as session:
        users = session.exec(select(User)).all()
        for user in users:
            stats = today_summary(session, user.id)
            row = session.exec(
                select(DailySummary).where(
                    DailySummary.user_id == user.id, DailySummary.day == stats["day"]
                )
            ).first()
            if row is None:
                row = DailySummary(user_id=user.id, day=stats["day"])
            row.kcal = stats["kcal"]
            row.protein_g = stats["protein_g"]
            row.meals = stats["meals"]
            row.text = _summary_text(stats)
            session.add(row)
            session.commit()
            session.refresh(row)
            created.append(
                {
                    "user_id": user.id,
                    "username": user.username,
                    "day": row.day,
                    "kcal": row.kcal,
                    "protein_g": row.protein_g,
                    "meals": row.meals,
                    "text": row.text,
                }
            )
    return created


async def nightly_loop() -> None:
    """Sleep until the next configured HH:MM local time, then run the summary job."""
    while True:
        now = datetime.now()
        target = now.replace(
            hour=settings.nightly_hour, minute=settings.nightly_minute, second=0, microsecond=0
        )
        if target <= now:
            target += timedelta(days=1)
        await asyncio.sleep((target - now).total_seconds())
        try:
            rows = generate_daily_summaries()
            logger.info("nightly summary generated for %d users", len(rows))
        except Exception:  # noqa: BLE001 - keep the loop alive
            logger.exception("nightly summary job failed")
