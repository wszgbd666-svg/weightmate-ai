"""Function-calling tools the agent can invoke.

Every tool validates its arguments through a Pydantic model, returns a
JSON-serialisable dict and is described by an OpenAI-style schema in
TOOL_SCHEMAS. Tools listed in WRITE_TOOLS are never executed directly by the
agent loop: it signs a confirmation token and the write only happens after the
user approves it via POST /api/chat/confirm.
"""
from __future__ import annotations

import json
import logging
from collections.abc import Callable
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlmodel import Session, func, select

from .config import settings
from .models import (
    DailySummary,
    ExerciseLog,
    MealLog,
    StepLog,
    UserMemory,
    UserProfile,
    WeightLog,
    now,
)
from .rag import rag

logger = logging.getLogger("weightmate.tools")

ACTIVITY_FACTORS = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
    "very_active": 1.9,
}
MET_BY_INTENSITY = {"low": 2.8, "moderate": 4.5, "high": 7.0}
MEAL_TYPE_LABELS = {"breakfast": "早餐", "lunch": "午餐", "dinner": "晚餐", "snack": "加餐", "meal": "饮食"}
DEFAULT_TZ = "Asia/Shanghai"
CONFIRM_TTL_SECONDS = 300
DEDUPE_WINDOW = timedelta(minutes=10)


class ToolError(Exception):
    """A validation/business error that is safe and useful to show the model."""

    def __init__(self, code: str, message: str, hint: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.hint = hint


# ---------------------------------------------------------------------------
# 时间与时区
# ---------------------------------------------------------------------------


def local_tzinfo(tz_name: str | None = None):
    if tz_name:
        try:
            return ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, ValueError):
            pass
    return datetime.now().astimezone().tzinfo or timezone.utc


def today_local(tz_name: str | None = None) -> date:
    return datetime.now(local_tzinfo(tz_name)).date()


def day_bounds(day: date | None = None, tz_name: str | None = None) -> tuple[datetime, datetime]:
    """Local calendar day boundaries for the user's timezone, as UTC-aware datetimes."""
    tz = local_tzinfo(tz_name)
    d = day or datetime.now(tz).date()
    start = datetime.combine(d, time.min, tzinfo=tz)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def _to_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=local_tzinfo(None))
    return value.astimezone(timezone.utc)


def _iso(value: datetime | None) -> str | None:
    return value.astimezone(timezone.utc).isoformat() if value else None


def get_profile_row(session: Session, user_id: int) -> UserProfile | None:
    return session.exec(select(UserProfile).where(UserProfile.user_id == user_id)).first()


def user_tz_name(session: Session, user_id: int) -> str:
    row = get_profile_row(session, user_id)
    return (row.timezone if row and row.timezone else "") or DEFAULT_TZ


def _latest_weight(session: Session, user_id: int) -> WeightLog | None:
    return session.exec(
        select(WeightLog).where(WeightLog.user_id == user_id).order_by(WeightLog.created_at.desc()).limit(1)
    ).first()


def _meal_when():
    return func.coalesce(MealLog.eaten_at, MealLog.created_at)


def _exercise_when():
    return func.coalesce(ExerciseLog.started_at, ExerciseLog.created_at)


# ---------------------------------------------------------------------------
# 聚合与基础计算
# ---------------------------------------------------------------------------


def today_summary(session: Session, user_id: int, day: date | None = None, tz_name: str | None = None) -> dict[str, Any]:
    """Meals + macros for one local calendar day, plus the latest recorded weight."""
    tz_name = tz_name or user_tz_name(session, user_id)
    d = day or today_local(tz_name)
    start, end = day_bounds(d, tz_name)
    when = _meal_when()
    row = session.exec(
        select(
            func.coalesce(func.sum(MealLog.kcal), 0.0),
            func.coalesce(func.sum(MealLog.protein_g), 0.0),
            func.coalesce(func.sum(MealLog.carbs_g), 0.0),
            func.coalesce(func.sum(MealLog.fat_g), 0.0),
            func.count(MealLog.id),
        ).where(MealLog.user_id == user_id, when >= start, when < end)
    ).one()
    latest_weight = _latest_weight(session, user_id)
    return {
        "day": d.isoformat(),
        "kcal": round(float(row[0] or 0), 1),
        "protein_g": round(float(row[1] or 0), 1),
        "carbs_g": round(float(row[2] or 0), 1),
        "fat_g": round(float(row[3] or 0), 1),
        "meals": int(row[4] or 0),
        "latest_weight_kg": round(latest_weight.weight_kg, 1) if latest_weight else None,
    }


def _bmr_dict(weight_kg: float, height_cm: float, age: int, sex: str, activity_level: str) -> dict[str, Any]:
    factor = ACTIVITY_FACTORS.get(activity_level, 1.375)
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age
    bmr = base + (5 if sex == "male" else -161)
    tdee = bmr * factor
    floor = 1500 if sex == "male" else 1200
    suggested = max(int(round(tdee - 400)), floor)
    return {
        "bmr_kcal": int(round(bmr)),
        "tdee_kcal": int(round(tdee)),
        "suggested_intake_kcal": suggested,
        "suggested_deficit_kcal": suggested,
        "floor_kcal": floor,
        "formula": "Mifflin-St Jeor",
        "note": f"建议每日摄入不低于 {floor} kcal（{'男' if sex == 'male' else '女'}）；缺口按 TDEE-400 估算并受下限保护",
    }


def _meal_dict(m: MealLog) -> dict[str, Any]:
    return {
        "id": m.id,
        "food_name": m.food_name,
        "kcal": m.kcal,
        "protein_g": m.protein_g,
        "carbs_g": m.carbs_g,
        "fat_g": m.fat_g,
        "meal_type": m.meal_type,
        "source": m.source,
        "eaten_at": _iso(m.eaten_at or m.created_at),
    }


# ---------------------------------------------------------------------------
# 工具参数模型（Pydantic 校验）
# ---------------------------------------------------------------------------


class _Args(BaseModel):
    model_config = ConfigDict(extra="ignore")


class LogMealArgs(_Args):
    food_name: str = Field(min_length=1, max_length=120)
    kcal: float = Field(ge=0, le=5000)
    protein_g: float = Field(default=0, ge=0, le=500)
    carbs_g: float = Field(default=0, ge=0, le=1000)
    fat_g: float = Field(default=0, ge=0, le=500)
    meal_type: Literal["breakfast", "lunch", "dinner", "snack", "meal"] = "meal"
    eaten_at: datetime | None = None

    @field_validator("food_name")
    @classmethod
    def _clean_food_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("food_name 不能为空")
        return value


class LogWeightArgs(_Args):
    weight_kg: float = Field(ge=20, le=400)
    note: str = Field(default="", max_length=120)


class BmrArgs(_Args):
    weight_kg: float = Field(ge=20, le=400)
    height_cm: float = Field(ge=100, le=250)
    age: int = Field(ge=10, le=120)
    sex: Literal["male", "female"]
    activity_level: Literal["sedentary", "light", "moderate", "active", "very_active"] = "light"


class SearchKnowledgeArgs(_Args):
    query: str = Field(min_length=1, max_length=200)
    k: int = Field(default=3, ge=1, le=5)


class SearchMyDocsArgs(_Args):
    query: str = Field(min_length=1, max_length=200)
    k: int = Field(default=4, ge=1, le=6)


class WeightHistoryArgs(_Args):
    days: int = Field(default=7, ge=1, le=365)


class MealHistoryArgs(_Args):
    days: int = Field(default=1, ge=1, le=30)
    limit: int = Field(default=20, ge=1, le=50)


class DayArgs(_Args):
    day: date | None = None


class AddExerciseArgs(_Args):
    activity: str = Field(min_length=1, max_length=40)
    duration_min: int = Field(ge=1, le=600)
    intensity: Literal["low", "moderate", "high"] = "moderate"
    kcal_burned: float | None = Field(default=None, ge=0, le=5000)
    started_at: datetime | None = None
    note: str = Field(default="", max_length=200)

    @field_validator("activity")
    @classmethod
    def _clean_activity(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("activity 不能为空")
        return value


class UpdateProfileArgs(_Args):
    sex: Literal["male", "female"] | None = None
    age: int | None = Field(default=None, ge=10, le=120)
    height_cm: float | None = Field(default=None, ge=100, le=250)
    activity_level: Literal["sedentary", "light", "moderate", "active", "very_active"] | None = None
    target_weight_kg: float | None = Field(default=None, ge=20, le=400)
    goal_type: Literal["lose", "gain", "maintain"] | None = None
    weekly_rate_kg: float | None = Field(default=None, ge=0, le=1.5)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)

    @model_validator(mode="after")
    def _at_least_one(self) -> "UpdateProfileArgs":
        if all(value is None for value in self.model_dump().values()):
            raise ValueError("至少提供一个要修改的字段")
        return self


class RememberArgs(_Args):
    kind: Literal["preference", "goal", "restriction", "other"] = "preference"
    content: str = Field(min_length=2, max_length=200)

    @field_validator("content")
    @classmethod
    def _clean_content(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("content 不能为空")
        return value


class EmptyArgs(_Args):
    pass


# ---------------------------------------------------------------------------
# 工具实现
# ---------------------------------------------------------------------------


def _log_meal(session: Session, user_id: int, a: LogMealArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    eaten = _to_utc(a.eaten_at) or now()
    when = _meal_when()
    start, end = day_bounds(eaten.astimezone(local_tzinfo(tz_name)).date(), tz_name)
    existing = session.exec(
        select(MealLog)
        .where(
            MealLog.user_id == user_id,
            MealLog.food_name == a.food_name,
            func.abs(MealLog.kcal - a.kcal) < 1.0,
            when >= start,
            when < end,
            MealLog.created_at >= now() - DEDUPE_WINDOW,
        )
        .order_by(MealLog.id.desc())
        .limit(1)
    ).first()
    if existing:
        return {
            "ok": True,
            "meal_id": existing.id,
            "deduplicated": True,
            "meal": _meal_dict(existing),
            "today": today_summary(session, user_id, tz_name=tz_name),
        }
    meal = MealLog(
        user_id=user_id,
        food_name=a.food_name,
        kcal=a.kcal,
        protein_g=a.protein_g,
        carbs_g=a.carbs_g,
        fat_g=a.fat_g,
        meal_type=a.meal_type,
        source="agent",
        eaten_at=eaten,
        confirmed=True,
    )
    session.add(meal)
    session.commit()
    session.refresh(meal)
    return {
        "ok": True,
        "meal_id": meal.id,
        "deduplicated": False,
        "meal": _meal_dict(meal),
        "today": today_summary(session, user_id, tz_name=tz_name),
    }


def _log_weight(session: Session, user_id: int, a: LogWeightArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    start, end = day_bounds(None, tz_name)
    existing = session.exec(
        select(WeightLog)
        .where(
            WeightLog.user_id == user_id,
            func.abs(WeightLog.weight_kg - a.weight_kg) < 0.05,
            WeightLog.created_at >= start,
            WeightLog.created_at < end,
        )
        .order_by(WeightLog.id.desc())
        .limit(1)
    ).first()
    if existing:
        return {"ok": True, "weight_id": existing.id, "weight_kg": existing.weight_kg, "deduplicated": True}
    row = WeightLog(user_id=user_id, weight_kg=a.weight_kg, note=a.note, source="agent")
    session.add(row)
    session.commit()
    session.refresh(row)
    return {"ok": True, "weight_id": row.id, "weight_kg": row.weight_kg, "deduplicated": False}


def _today_summary(session: Session, user_id: int, _a: EmptyArgs) -> dict[str, Any]:
    return {"ok": True, **today_summary(session, user_id)}


def _calculate_bmr(session: Session, user_id: int, a: BmrArgs) -> dict[str, Any]:
    return {"ok": True, **_bmr_dict(a.weight_kg, a.height_cm, a.age, a.sex, a.activity_level)}


def _search_knowledge(session: Session, user_id: int, a: SearchKnowledgeArgs) -> dict[str, Any]:
    meta = rag.search_with_meta(a.query, k=a.k)
    result: dict[str, Any] = {
        "ok": True,
        "query": a.query,
        "hits": meta["hits"],
        "low_confidence": meta["low_confidence"],
    }
    if meta["low_confidence"]:
        result["note"] = "知识库没有找到足够相关的条目：请直接说明知识库未覆盖、不确定，不要编造来源。涉及疾病、用药或异常指标时建议就医。"
    return result


def _search_my_documents(session: Session, user_id: int, a: SearchMyDocsArgs) -> dict[str, Any]:
    from .private_docs import search_user_docs

    return search_user_docs(session, user_id, a.query, k=a.k)


def _get_user_profile(session: Session, user_id: int, _a: EmptyArgs) -> dict[str, Any]:
    row = get_profile_row(session, user_id)
    latest = _latest_weight(session, user_id)
    profile: dict[str, Any] = {
        "exists": row is not None,
        "sex": row.sex if row else "",
        "age": row.age if row else None,
        "height_cm": row.height_cm if row else None,
        "activity_level": row.activity_level if row else "light",
        "target_weight_kg": row.target_weight_kg if row else None,
        "goal_type": row.goal_type if row else "",
        "weekly_rate_kg": row.weekly_rate_kg if row else None,
        "timezone": row.timezone if row else DEFAULT_TZ,
    }
    out: dict[str, Any] = {"ok": True, "profile": profile, "latest_weight_kg": round(latest.weight_kg, 1) if latest else None}
    if latest and row and row.height_cm:
        out["bmi"] = round(latest.weight_kg / ((row.height_cm / 100) ** 2), 1)
        if row.target_weight_kg is not None:
            out["gap_to_target_kg"] = round(latest.weight_kg - row.target_weight_kg, 1)
    if row and row.sex in ("male", "female") and row.age and row.height_cm and latest:
        out["energy"] = _bmr_dict(latest.weight_kg, row.height_cm, row.age, row.sex, row.activity_level)
    if row is None:
        out["note"] = "尚无用户资料。需要时先询问性别、年龄、身高、活动量和目标体重，再调用 update_user_profile（需用户确认）。"
    return out


def _update_user_profile(session: Session, user_id: int, a: UpdateProfileArgs) -> dict[str, Any]:
    row = get_profile_row(session, user_id)
    if row is None:
        row = UserProfile(user_id=user_id, timezone=DEFAULT_TZ)
    changes = a.model_dump(exclude_none=True)
    for key, value in changes.items():
        setattr(row, key, value)
    row.updated_at = now()
    session.add(row)
    session.commit()
    session.refresh(row)
    profile = {key: getattr(row, key) for key in ProfileOutKeys}
    return {"ok": True, "updated": sorted(changes.keys()), "profile": profile}


ProfileOutKeys = (
    "sex",
    "age",
    "height_cm",
    "activity_level",
    "target_weight_kg",
    "goal_type",
    "weekly_rate_kg",
    "timezone",
)


def _get_weight_history(session: Session, user_id: int, a: WeightHistoryArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    tz = local_tzinfo(tz_name)
    today = today_local(tz_name)
    start_day = today - timedelta(days=a.days - 1)
    start, _ = day_bounds(start_day, tz_name)
    rows = list(
        session.exec(
            select(WeightLog)
            .where(WeightLog.user_id == user_id, WeightLog.created_at >= start)
            .order_by(WeightLog.created_at.asc())
        ).all()
    )
    if not rows:
        return {
            "ok": True,
            "days": a.days,
            "count": 0,
            "records": [],
            "note": f"最近 {a.days} 天没有体重记录，无法判断趋势。可以请用户先记录一次体重，或明确说明没有数据。",
        }
    first, last = float(rows[0].weight_kg), float(rows[-1].weight_kg)
    seven_start, _ = day_bounds(today - timedelta(days=6), tz_name)
    recent = [float(r.weight_kg) for r in rows if r.created_at >= seven_start]
    profile = get_profile_row(session, user_id)
    target = profile.target_weight_kg if profile else None
    out: dict[str, Any] = {
        "ok": True,
        "days": a.days,
        "count": len(rows),
        "first_kg": round(first, 1),
        "latest_kg": round(last, 1),
        "change_kg": round(last - first, 2),
        "min_kg": round(min(float(r.weight_kg) for r in rows), 1),
        "max_kg": round(max(float(r.weight_kg) for r in rows), 1),
        "avg_7d_kg": round(sum(recent) / len(recent), 1) if recent else round(last, 1),
        "records": [
            {"date": r.created_at.astimezone(tz).date().isoformat(), "weight_kg": round(float(r.weight_kg), 1)}
            for r in rows[-30:]
        ],
        "note": "体重存在日常波动，请结合 7 日均值与变化趋势判断；单次读数不作为结论。",
    }
    if target is not None:
        out["target_weight_kg"] = round(float(target), 1)
        out["gap_to_target_kg"] = round(last - float(target), 1)
    return out


def _get_meal_history(session: Session, user_id: int, a: MealHistoryArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    tz = local_tzinfo(tz_name)
    today = today_local(tz_name)
    start, _ = day_bounds(today - timedelta(days=a.days - 1), tz_name)
    _, end = day_bounds(today, tz_name)
    when = _meal_when()
    rows = list(
        session.exec(
            select(MealLog)
            .where(MealLog.user_id == user_id, when >= start, when < end)
            .order_by(when.desc())
            .limit(a.limit)
        ).all()
    )
    meals = []
    for m in rows:
        item = _meal_dict(m)
        stamp = m.eaten_at or m.created_at
        item["date"] = stamp.astimezone(tz).date().isoformat()
        item["eaten_at"] = stamp.astimezone(tz).isoformat()
        meals.append(item)
    totals = {
        "kcal": round(sum(float(m.kcal) for m in rows), 1),
        "protein_g": round(sum(float(m.protein_g) for m in rows), 1),
        "carbs_g": round(sum(float(m.carbs_g) for m in rows), 1),
        "fat_g": round(sum(float(m.fat_g) for m in rows), 1),
        "meals": len(rows),
    }
    return {
        "ok": True,
        "days": a.days,
        "count": len(rows),
        "meals": meals,
        "totals": totals,
        "note": "" if rows else f"最近 {a.days} 天没有饮食记录。",
    }


def _analyze_daily_calories(session: Session, user_id: int, a: DayArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    s = today_summary(session, user_id, a.day, tz_name)
    d = date.fromisoformat(s["day"])
    start, end = day_bounds(d, tz_name)
    exc_when = _exercise_when()
    exercise_count = int(
        session.exec(
            select(func.count(ExerciseLog.id)).where(
                ExerciseLog.user_id == user_id, exc_when >= start, exc_when < end
            )
        ).one()
        or 0
    )
    step_row = session.exec(
        select(StepLog).where(StepLog.user_id == user_id, StepLog.day == s["day"])
    ).first()
    missing = []
    if s["meals"] == 0:
        missing.append("饮食记录")
    if exercise_count == 0:
        missing.append("运动记录")
    if step_row is None:
        missing.append("步数")

    p_energy, c_energy, f_energy = s["protein_g"] * 4, s["carbs_g"] * 4, s["fat_g"] * 9
    macro_energy = p_energy + c_energy + f_energy
    macro_pct = (
        {
            "protein_pct": round(100 * p_energy / macro_energy, 1),
            "carbs_pct": round(100 * c_energy / macro_energy, 1),
            "fat_pct": round(100 * f_energy / macro_energy, 1),
        }
        if macro_energy > 0
        else None
    )

    profile = get_profile_row(session, user_id)
    latest = _latest_weight(session, user_id)
    target = None
    if (
        profile
        and profile.sex in ("male", "female")
        and profile.age
        and profile.height_cm
        and latest
    ):
        energy = _bmr_dict(latest.weight_kg, profile.height_cm, profile.age, profile.sex, profile.activity_level)
        target = {
            "tdee_kcal": energy["tdee_kcal"],
            "suggested_kcal": energy["suggested_intake_kcal"],
            "floor_kcal": energy["floor_kcal"],
            "basis": "按最新体重 + 用户资料用 Mifflin-St Jeor 估算",
        }
    return {
        "ok": True,
        "day": s["day"],
        "intake": {
            "kcal": s["kcal"],
            "protein_g": s["protein_g"],
            "carbs_g": s["carbs_g"],
            "fat_g": s["fat_g"],
            "meals": s["meals"],
        },
        "macro_energy_pct": macro_pct,
        "target": target,
        "diff_kcal": round(s["kcal"] - target["suggested_kcal"], 1) if target else None,
        "exercise": {"count": exercise_count},
        "steps": step_row.steps if step_row else None,
        "missing": missing,
        "note": "估算目标不是医疗处方；如当日无记录，请如实说明无数据。" if target is None else "",
    }


def _add_exercise_record(session: Session, user_id: int, a: AddExerciseArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    started = _to_utc(a.started_at) or now()
    exc_when = _exercise_when()
    day_start, day_end = day_bounds(started.astimezone(local_tzinfo(tz_name)).date(), tz_name)
    existing = session.exec(
        select(ExerciseLog)
        .where(
            ExerciseLog.user_id == user_id,
            ExerciseLog.activity == a.activity,
            ExerciseLog.duration_min == a.duration_min,
            exc_when >= day_start,
            exc_when < day_end,
            ExerciseLog.created_at >= now() - DEDUPE_WINDOW,
        )
        .order_by(ExerciseLog.id.desc())
        .limit(1)
    ).first()
    if existing:
        return {
            "ok": True,
            "exercise_id": existing.id,
            "deduplicated": True,
            "activity": existing.activity,
            "duration_min": existing.duration_min,
            "intensity": existing.intensity,
            "kcal_burned": round(float(existing.kcal_burned), 1),
            "kcal_estimated": existing.kcal_estimated,
        }

    estimated = a.kcal_burned is None
    if estimated:
        latest = _latest_weight(session, user_id)
        weight = float(latest.weight_kg) if latest else 60.0
        met = MET_BY_INTENSITY[a.intensity]
        kcal = round(met * weight * (a.duration_min / 60), 1)
        basis = f"公式估算：{met} MET × {weight:.0f} kg × {a.duration_min} 分钟（体重未知时按 60 kg）"
    else:
        kcal = float(a.kcal_burned or 0)
        basis = "用户提供"

    row = ExerciseLog(
        user_id=user_id,
        activity=a.activity,
        duration_min=a.duration_min,
        intensity=a.intensity,
        kcal_burned=kcal,
        kcal_estimated=estimated,
        note=a.note,
        source="agent",
        started_at=started,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return {
        "ok": True,
        "exercise_id": row.id,
        "deduplicated": False,
        "activity": row.activity,
        "duration_min": row.duration_min,
        "intensity": row.intensity,
        "kcal_burned": round(float(row.kcal_burned), 1),
        "kcal_estimated": estimated,
        "basis": basis,
        "disclaimer": "消耗为估算值，不是实测数据" if estimated else "",
    }


def _get_step_count(session: Session, user_id: int, a: DayArgs) -> dict[str, Any]:
    tz_name = user_tz_name(session, user_id)
    day = (a.day or today_local(tz_name)).isoformat()
    row = session.exec(select(StepLog).where(StepLog.user_id == user_id, StepLog.day == day)).first()
    if row:
        return {"ok": True, "day": day, "steps": int(row.steps), "source": row.source}
    return {
        "ok": True,
        "day": day,
        "steps": None,
        "note": f"{day} 没有步数数据（App 端步数尚未同步）。不要猜测步数，直接告诉用户暂无步数记录。",
    }


def _generate_daily_summary(session: Session, user_id: int, a: DayArgs) -> dict[str, Any]:
    from .analysis import build_daily_report, save_daily_report  # local import: analysis imports this module

    report = build_daily_report(session, user_id, a.day)
    save_daily_report(session, user_id, report)
    return {
        "ok": True,
        "day": report["day"],
        "text": report["text"],
        "missing": report["missing"],
        "kcal": report["kcal"],
        "protein_g": report["protein_g"],
        "meals": report["meals"],
        "payload": report["payload"],
    }


def _remember_preference(session: Session, user_id: int, a: RememberArgs) -> dict[str, Any]:
    existing = session.exec(
        select(UserMemory).where(UserMemory.user_id == user_id, UserMemory.content == a.content)
    ).first()
    if existing:
        return {"ok": True, "memory_id": existing.id, "deduplicated": True}
    row = UserMemory(user_id=user_id, kind=a.kind, content=a.content, source="user_confirmed")
    session.add(row)
    session.commit()
    session.refresh(row)
    return {"ok": True, "memory_id": row.id, "deduplicated": False, "kind": row.kind, "content": row.content}


# ---------------------------------------------------------------------------
# 注册表：schema / 参数模型 / 执行函数 / 预览文案
# ---------------------------------------------------------------------------

_TOOLS: dict[str, tuple[type[BaseModel], Callable[[Session, int, Any], dict[str, Any]]]] = {
    "log_meal": (LogMealArgs, _log_meal),
    "log_weight": (LogWeightArgs, _log_weight),
    "today_summary": (EmptyArgs, _today_summary),
    "calculate_bmr": (BmrArgs, _calculate_bmr),
    "search_knowledge": (SearchKnowledgeArgs, _search_knowledge),
    "search_my_documents": (SearchMyDocsArgs, _search_my_documents),
    "get_user_profile": (EmptyArgs, _get_user_profile),
    "update_user_profile": (UpdateProfileArgs, _update_user_profile),
    "get_weight_history": (WeightHistoryArgs, _get_weight_history),
    "get_meal_history": (MealHistoryArgs, _get_meal_history),
    "analyze_daily_calories": (DayArgs, _analyze_daily_calories),
    "add_exercise_record": (AddExerciseArgs, _add_exercise_record),
    "get_step_count": (DayArgs, _get_step_count),
    "generate_daily_summary": (DayArgs, _generate_daily_summary),
    "remember_preference": (RememberArgs, _remember_preference),
}

WRITE_TOOLS = frozenset(
    {"log_meal", "log_weight", "add_exercise_record", "update_user_profile", "remember_preference"}
)


def _schema(name: str, description: str, properties: dict[str, Any] | None = None, required: list[str] | None = None) -> dict[str, Any]:
    params: dict[str, Any] = {"type": "object", "properties": properties or {}}
    if required:
        params["required"] = required
    return {"type": "function", "function": {"name": name, "description": description, "parameters": params}}


_NUM = {"type": "number"}
_INT = {"type": "integer"}
_STR = {"type": "string"}

TOOL_SCHEMAS: list[dict[str, Any]] = [
    _schema(
        "log_meal",
        "记录一条饮食（食物名、热量与三大营养素）。用户说吃了什么时先调用；写入前系统会请用户确认。kcal 必须 0–5000。",
        {
            "food_name": {"type": "string", "description": "食物名称"},
            "kcal": {"type": "number", "description": "热量（千卡，0–5000）"},
            "protein_g": {"type": "number", "description": "蛋白质（克）"},
            "carbs_g": {"type": "number", "description": "碳水（克）"},
            "fat_g": {"type": "number", "description": "脂肪（克）"},
            "meal_type": {"type": "string", "enum": ["breakfast", "lunch", "dinner", "snack", "meal"]},
            "eaten_at": {"type": "string", "description": "进食时间 ISO8601（补记过去某一餐时传，不传为现在）"},
        },
        ["food_name", "kcal"],
    ),
    _schema(
        "log_weight",
        "记录体重（kg，20–400）。用户报告体重时调用；写入前系统会请用户确认。",
        {"weight_kg": {"type": "number", "description": "体重，千克（20–400）"}, "note": {"type": "string"}},
        ["weight_kg"],
    ),
    _schema("today_summary", "查询用户今天的饮食汇总（热量、蛋白、碳水、脂肪、餐数）和最新体重。"),
    _schema(
        "calculate_bmr",
        "按 Mifflin-St Jeor 公式计算基础代谢 BMR、每日总消耗 TDEE 与建议摄入（受 1200/1500 kcal 下限保护）。",
        {
            "weight_kg": {"type": "number", "description": "20–400"},
            "height_cm": {"type": "number", "description": "100–250"},
            "age": {"type": "integer", "description": "10–120"},
            "sex": {"type": "string", "enum": ["male", "female"]},
            "activity_level": {"type": "string", "enum": list(ACTIVITY_FACTORS)},
        },
        ["weight_kg", "height_cm", "age", "sex"],
    ),
    _schema(
        "search_knowledge",
        "检索 WeightMate 知识库（营养、运动、中医体质、养生功法、日常管理、安全边界）。回答专业问题前先检索；返回 low_confidence=true 时不得编造来源。",
        {"query": {"type": "string"}, "k": {"type": "integer", "minimum": 1, "maximum": 5, "default": 3}},
        ["query"],
    ),
    _schema(
        "search_my_documents",
        "检索当前用户本人上传的私有资料（体检报告、术后康复计划、饮食/训练方案等）。"
        "当用户提到「我的报告 / 体检 / 手术后康复 / 根据我上传的资料」或需要依据个人医疗/康复文件回答时，必须先调用；"
        "只返回当前用户自己的资料片段，回答需注明《文件名》，不得编造资料中没有的数值或诊断。",
        {"query": {"type": "string"}, "k": {"type": "integer", "minimum": 1, "maximum": 6, "default": 4}},
        ["query"],
    ),
    _schema("get_user_profile", "查询用户资料（性别、年龄、身高、活动量、目标体重、目标类型、时区）及 BMI / 能量估算。"),
    _schema(
        "update_user_profile",
        "更新用户资料（只传要修改的字段）。需用户确认后才写入。",
        {
            "sex": {"type": "string", "enum": ["male", "female"]},
            "age": {"type": "integer", "description": "10–120"},
            "height_cm": {"type": "number", "description": "100–250"},
            "activity_level": {"type": "string", "enum": list(ACTIVITY_FACTORS)},
            "target_weight_kg": {"type": "number", "description": "20–400"},
            "goal_type": {"type": "string", "enum": ["lose", "gain", "maintain"]},
            "weekly_rate_kg": {"type": "number", "description": "每周目标变化 kg（0–1.5）"},
            "timezone": {"type": "string", "description": "IANA 时区，如 Asia/Shanghai"},
        },
    ),
    _schema(
        "get_weight_history",
        "查询最近 N 天（默认 7，最多 365）的体重记录，并计算变化量、区间、7 日均值与目标差距。回答「最近体重下降了吗」这类问题前必须调用。",
        {"days": {"type": "integer", "minimum": 1, "maximum": 365, "default": 7}},
    ),
    _schema(
        "get_meal_history",
        "查询最近 N 天（默认 1，最多 30）的饮食记录与合计热量/营养素。",
        {"days": {"type": "integer", "minimum": 1, "maximum": 30, "default": 1}, "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20}},
    ),
    _schema(
        "analyze_daily_calories",
        "分析某一天（默认今天）的热量摄入、三大营养素供能占比、与目标摄入的差值，并列出缺失的数据项。",
        {"day": {"type": "string", "description": "YYYY-MM-DD，不传为今天"}},
    ),
    _schema(
        "add_exercise_record",
        "记录一条运动（活动名、时长、强度；消耗可给 kcal_burned，不给则按 MET 公式估算并标注为估算）。需用户确认后才写入。",
        {
            "activity": {"type": "string", "description": "如：快走、跑步、八段锦、力量训练"},
            "duration_min": {"type": "integer", "description": "1–600 分钟"},
            "intensity": {"type": "string", "enum": ["low", "moderate", "high"]},
            "kcal_burned": {"type": "number", "description": "用户提供的消耗，千卡；不传则自动估算"},
            "started_at": {"type": "string", "description": "ISO8601 开始时间，不传为现在"},
            "note": {"type": "string"},
        },
        ["activity", "duration_min"],
    ),
    _schema("get_step_count", "获取某一天（默认今天）的步数。没有数据时 steps 为 null，必须如实说明，不得猜测。", {"day": {"type": "string", "description": "YYYY-MM-DD"}}),
    _schema("generate_daily_summary", "根据真实数据生成某一天（默认今天）的每日健康总结（饮食、运动、步数、体重、目标完成度、缺失项、次日建议）。", {"day": {"type": "string", "description": "YYYY-MM-DD"}}),
    _schema(
        "remember_preference",
        "记住用户明确确认的长期偏好/目标/限制（如「不吃香菜」「乳糖不耐受」「每周练三次八段锦」）。只保存用户亲口确认的事实，不保存模型猜测。需用户确认后才写入。",
        {"kind": {"type": "string", "enum": ["preference", "goal", "restriction", "other"]}, "content": {"type": "string", "description": "一句话，2–200 字"}},
        ["content"],
    ),
]


async def _web_search(args: dict[str, Any]) -> dict[str, Any]:
    """Optional SearXNG search, enabled only when SEARXNG_URL is configured."""
    if not settings.searxng_url:
        return {"ok": False, "error_code": "not_configured", "error": "联网搜索未配置"}
    query = str((args or {}).get("query") or "").strip()
    if not query:
        return {"ok": False, "error_code": "invalid_arguments", "error": "query 不能为空"}
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(f"{settings.searxng_url}/search", params={"q": query, "format": "json"})
            resp.raise_for_status()
            data = resp.json()
        return {
            "ok": True,
            "hits": [
                {"title": r.get("title"), "url": r.get("url"), "snippet": str(r.get("content", ""))[:200]}
                for r in (data.get("results") or [])[:5]
            ],
        }
    except Exception as exc:  # noqa: BLE001 - search is best effort
        logger.warning("web_search failed: %s", exc)
        return {"ok": False, "error_code": "tool_failed", "error": "联网搜索失败，请稍后重试"}


def build_preview(name: str, model: BaseModel) -> str:
    """One-line Chinese preview of what a pending write will do."""
    d = model.model_dump()
    if name == "log_meal":
        label = MEAL_TYPE_LABELS.get(d["meal_type"], "饮食")
        when = f"（{d['eaten_at'].strftime('%m-%d %H:%M')}）" if d.get("eaten_at") else ""
        return (
            f"记录{label}：{d['food_name']}，约 {d['kcal']:.0f} kcal（蛋白 {d['protein_g']:.0f}g / "
            f"碳水 {d['carbs_g']:.0f}g / 脂肪 {d['fat_g']:.0f}g）{when}"
        )
    if name == "log_weight":
        return f"记录体重：{d['weight_kg']:g} kg" + (f"（{d['note']}）" if d.get("note") else "")
    if name == "add_exercise_record":
        kcal = f"，消耗 {d['kcal_burned']:.0f} kcal" if d.get("kcal_burned") is not None else "，消耗按公式估算"
        return f"记录运动：{d['activity']} {d['duration_min']} 分钟（强度 {d['intensity']}）{kcal}"
    if name == "update_user_profile":
        changed = {k: v for k, v in d.items() if v is not None}
        return "更新用户资料：" + "，".join(f"{k}={v}" for k, v in changed.items())
    if name == "remember_preference":
        return f"记住偏好（{d['kind']}）：{d['content']}"
    return f"执行工具 {name}"


# ---------------------------------------------------------------------------
# 校验与执行
# ---------------------------------------------------------------------------


def _err_text(err: dict[str, Any]) -> str:
    ctx = err.get("ctx") or {}
    kind = err.get("type", "")
    if kind == "missing":
        return "缺少必填字段"
    if kind == "greater_than_equal":
        return f"不能小于 {ctx.get('ge')}"
    if kind == "greater_than":
        return f"必须大于 {ctx.get('gt')}"
    if kind == "less_than_equal":
        return f"不能大于 {ctx.get('le')}"
    if kind == "less_than":
        return f"必须小于 {ctx.get('lt')}"
    if kind in ("literal_error", "string_pattern_mismatch"):
        return "取值不在允许范围内"
    if kind == "string_too_short":
        return "内容过短"
    if kind == "string_too_long":
        return "内容过长"
    if kind in ("datetime_parsing", "datetime_from_date_parsing", "date_from_datetime_parsing"):
        return "日期/时间格式不正确"
    return str(err.get("msg", "格式不正确"))


def validate_tool_args(name: str, args: Any) -> BaseModel:
    if name not in _TOOLS:
        raise ToolError("unknown_tool", f"未知工具：{name}", "只能使用已提供的工具。")
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise ToolError("invalid_arguments", "工具参数必须是 JSON 对象")
    model_cls, _ = _TOOLS[name]
    try:
        return model_cls.model_validate(args)
    except ValidationError as exc:
        details = []
        for err in exc.errors()[:3]:
            loc = ".".join(str(part) for part in err.get("loc", ())) or "参数"
            details.append(f"{loc} {_err_text(err)}")
        raise ToolError(
            "invalid_arguments",
            "参数校验失败：" + "；".join(details),
            "请按工具参数 schema 修正后重试；不要编造数据，也不要告诉用户已经成功。",
        ) from exc


if settings.searxng_url:
    TOOL_SCHEMAS.append(
        _schema(
            "web_search",
            "联网搜索最新信息（新闻、价格、实时资料）。",
            {"query": {"type": "string"}},
            ["query"],
        )
    )


async def execute_tool(session: Session, user_id: int, name: str, args: dict[str, Any]) -> dict[str, Any]:
    """Validate arguments and run a tool. Never raises: failures become `{ok: false, ...}`."""
    try:
        if name == "web_search":
            return await _web_search(args)
        model = validate_tool_args(name, args)
        _, handler = _TOOLS[name]
        result = handler(session, user_id, model)
        if isinstance(result, dict):
            result.setdefault("ok", True)
            return result
        return {"ok": True, "data": result}
    except ToolError as exc:
        out: dict[str, Any] = {"ok": False, "error_code": exc.code, "error": exc.message}
        if exc.hint:
            out["hint"] = exc.hint
        return out
    except Exception:  # noqa: BLE001 - tool failures are reported to the model, never leaked raw
        logger.exception("tool %s failed for user %s", name, user_id)
        try:
            session.rollback()
        except Exception:  # noqa: BLE001
            pass
        return {
            "ok": False,
            "error_code": "tool_failed",
            "error": "工具执行失败，请稍后重试或换一种方式。",
            "hint": "如实告诉用户本次操作未成功，不要声称已完成。",
        }


def confirmation_message(name: str, result: dict[str, Any]) -> str:
    """Deterministic user-facing sentence after a confirmed write."""
    if not result.get("ok"):
        return f"操作未成功：{result.get('error') or '未知错误'}"
    if name == "log_meal":
        meal = result.get("meal") or {}
        today = result.get("today") or {}
        prefix = "该记录已存在，未重复写入：" if result.get("deduplicated") else "已记录："
        return (
            f"{prefix}{meal.get('food_name', '')}，{float(meal.get('kcal', 0)):.0f} kcal。"
            f"今日累计 {float(today.get('kcal', 0)):.0f} kcal（{today.get('meals', 0)} 餐），"
            f"蛋白质 {float(today.get('protein_g', 0)):.0f} g。"
        )
    if name == "log_weight":
        prefix = "今天已记录过该体重，未重复写入：" if result.get("deduplicated") else "已记录体重："
        return f"{prefix}{result.get('weight_kg')} kg。"
    if name == "add_exercise_record":
        estimated = "（估算值）" if result.get("kcal_estimated") else ""
        return (
            f"已记录运动：{result.get('activity')} {result.get('duration_min')} 分钟，"
            f"消耗约 {float(result.get('kcal_burned', 0)):.0f} kcal{estimated}。"
        )
    if name == "update_user_profile":
        return "用户资料已更新。"
    if name == "remember_preference":
        return "已记住这条偏好，之后会按它来给建议。"
    return "操作已完成。"


def parse_tool_arguments(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        return {}
