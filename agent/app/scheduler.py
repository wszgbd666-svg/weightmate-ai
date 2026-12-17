"""Nightly scheduled job: build and store a structured daily report per user.

The report is generated from real database rows only (see `analysis.py`).
Each run upserts by (user_id, day), so re-running never duplicates a row. If the
process was down at the scheduled time, `run_missed_summary_if_needed` catches
up once on the next start.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta

from sqlmodel import Session, select

from .analysis import build_daily_report, save_daily_report
from .config import settings
from .db import engine
from .models import DailySummary, User

logger = logging.getLogger("weightmate.scheduler")


def generate_daily_summaries(user_id: int | None = None) -> list[dict]:
    """Create/update today's DailySummary for one user (or every user)."""
    created: list[dict] = []
    with Session(engine) as session:
        query = select(User)
        if user_id is not None:
            query = query.where(User.id == user_id)
        users = session.exec(query).all()
        for user in users:
            report = build_daily_report(session, user.id)
            row = save_daily_report(session, user.id, report)
            created.append(
                {
                    "user_id": user.id,
                    "username": user.username,
                    "day": row.day,
                    "kcal": row.kcal,
                    "protein_g": row.protein_g,
                    "meals": row.meals,
                    "text": row.text,
                    "missing": report["missing"],
                }
            )
    return created


def run_missed_summary_if_needed() -> int:
    """On startup, generate today's report for users who don't have one yet, if the time has passed."""
    now = datetime.now()
    scheduled = now.replace(hour=settings.nightly_hour, minute=settings.nightly_minute, second=0, microsecond=0)
    if now < scheduled:
        return 0
    count = 0
    with Session(engine) as session:
        for user in session.exec(select(User)).all():
            report = build_daily_report(session, user.id)
            existing = session.exec(
                select(DailySummary).where(DailySummary.user_id == user.id, DailySummary.day == report["day"])
            ).first()
            if existing is None:
                save_daily_report(session, user.id, report)
                count += 1
    if count:
        logger.info("catch-up summary generated for %d users", count)
    return count


async def nightly_loop() -> None:
    """Sleep until the next configured HH:MM local time, then run the summary job."""
    while True:
        now = datetime.now()
        target = now.replace(
            hour=settings.nightly_hour, minute=settings.nightly_minute, second=0, microsecond=0
        )
        if target <= now:
            target += timedelta(days=1)
        await asyncio.sleep(max(1.0, (target - now).total_seconds()))
        try:
            rows = generate_daily_summaries()
            logger.info("nightly summary generated for %d users", len(rows))
        except Exception:  # noqa: BLE001 - keep the loop alive
            logger.exception("nightly summary job failed")
        await asyncio.sleep(1)
