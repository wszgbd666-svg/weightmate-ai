"""Deterministic health analysis built only from real database rows.

Nothing here calls a model: the numbers are aggregated from the user's own
records, missing data is listed explicitly, and every conclusion carries a
non-medical disclaimer.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlmodel import Session, func, select

from .models import DailySummary, ExerciseLog, MealLog, StepLog, WeightLog, now
from .tools import (
    _bmr_dict,
    _exercise_when,
    _meal_when,
    day_bounds,
    get_profile_row,
    local_tzinfo,
    today_local,
    today_summary,
    user_tz_name,
)

DISCLAIMER = "以上为基于你本人记录数据的生活方式参考，不构成医疗诊断或用药建议。"


def _round(value: float, digits: int = 1) -> float:
    return round(float(value), digits)


def _advice(payload: dict[str, Any], floor_kcal: int | None, sex: str) -> list[str]:
    intake = payload["intake"]
    target = payload.get("target") or {}
    tips: list[str] = []
    if intake["meals"] == 0:
        tips.append("明天先记录一顿早餐（约 30 秒），有记录才看得出趋势。")
    kcal = intake["kcal"]
    suggested = target.get("suggested_kcal")
    if suggested and intake["meals"] > 0:
        if kcal > suggested * 1.12:
            tips.append("今天略高于目标，明天正常吃、不要补偿性少吃或跳餐。")
        elif kcal < suggested * 0.8:
            limit = floor_kcal or (1500 if sex == "male" else 1200)
            tips.append(f"今天摄入偏低；即使减脂，每日也不建议低于 {limit} kcal，可加一份主食或蛋白质。")
    latest_weight = (payload.get("weight") or {}).get("latest_kg")
    protein = intake["protein_g"]
    if latest_weight and intake["meals"] > 0 and protein < 1.2 * latest_weight:
        tips.append(f"蛋白质 {protein:.0f}g 偏少，可按每公斤体重 1.4–2.0g 分配到 3–4 餐（如鸡蛋、鸡胸肉、鱼虾、豆制品）。")
    if payload["exercise"]["count"] == 0:
        tips.append("今天没有运动记录，明天安排 20–30 分钟快走、八段锦或力量练习，量力而行。")
    if payload.get("steps") is None:
        tips.append("步数暂无数据：可在 App 首页查看步数或在智能体同步。")
    if not tips:
        tips.append("今天的饮食与活动节奏比较均衡，保持即可。")
    return tips[:3]


def _report_text(payload: dict[str, Any], sex: str, floor_kcal: int | None) -> str:
    day = payload["day"]
    intake = payload["intake"]
    parts: list[str] = [f"{day} 健康小结："]
    if intake["meals"] == 0:
        parts.append("饮食：今天没有记录任何饮食。")
    else:
        macro = payload.get("macro_energy_pct") or {}
        macro_text = (
            f"，供能占比 蛋白 {macro.get('protein_pct', 0):.0f}% / 碳水 {macro.get('carbs_pct', 0):.0f}%"
            f" / 脂肪 {macro.get('fat_pct', 0):.0f}%"
            if macro
            else ""
        )
        parts.append(
            f"饮食：{intake['meals']} 餐，约 {intake['kcal']:.0f} kcal"
            f"（蛋白 {intake['protein_g']:.0f}g / 碳水 {intake['carbs_g']:.0f}g / 脂肪 {intake['fat_g']:.0f}g）{macro_text}。"
        )
    exercise = payload["exercise"]
    if exercise["count"] == 0:
        parts.append("运动：无记录。")
    else:
        parts.append(
            f"运动：{exercise['count']} 次，共 {exercise['minutes']} 分钟，消耗约 {exercise['kcal']:.0f} kcal（估算）。"
        )
    if payload.get("steps") is None:
        parts.append("步数：无数据。")
    else:
        parts.append(f"步数：{payload['steps']} 步。")
    weight = payload.get("weight")
    if weight is None:
        parts.append("体重：暂无记录。")
    else:
        w = f"体重：最新 {weight['latest_kg']} kg"
        if weight.get("avg_7d_kg") is not None:
            w += f"，7 日均值 {weight['avg_7d_kg']} kg"
        if weight.get("change_today_kg") is not None:
            w += f"，今日变化 {weight['change_today_kg']:+.1f} kg"
        parts.append(w + "。")
    target = payload.get("target")
    if target and intake["meals"] > 0:
        diff = intake["kcal"] - target["suggested_kcal"]
        direction = "高" if diff > 0 else "低"
        parts.append(f"目标：建议摄入约 {target['suggested_kcal']} kcal，今日{direction} {abs(diff):.0f} kcal（估算目标，非医疗处方）。")
    elif target:
        parts.append(f"目标：建议摄入约 {target['suggested_kcal']} kcal（估算目标，非医疗处方）。")
    missing = payload.get("missing") or []
    parts.append("缺失：" + ("、".join(missing) if missing else "无") + "。")
    tips = _advice(payload, floor_kcal, sex)
    parts.append("次日建议：" + " ".join(f"{i + 1}) {tip}" for i, tip in enumerate(tips)))
    parts.append(DISCLAIMER)
    return "\n".join(parts)


def build_daily_report(session: Session, user_id: int, day: date | None = None) -> dict[str, Any]:
    """Aggregate one local day of real records into a structured report + text."""
    tz_name = user_tz_name(session, user_id)
    tz = local_tzinfo(tz_name)
    d = day or today_local(tz_name)
    start, end = day_bounds(d, tz_name)
    stats = today_summary(session, user_id, d, tz_name)
    meal_when = _meal_when()

    meals = list(
        session.exec(
            select(MealLog)
            .where(MealLog.user_id == user_id, meal_when >= start, meal_when < end)
            .order_by(meal_when.asc())
        ).all()
    )
    ex_when = _exercise_when()
    exercises = list(
        session.exec(
            select(ExerciseLog)
            .where(ExerciseLog.user_id == user_id, ex_when >= start, ex_when < end)
            .order_by(ex_when.asc())
        ).all()
    )
    step_row = session.exec(select(StepLog).where(StepLog.user_id == user_id, StepLog.day == d.isoformat())).first()

    # weight: latest overall, average over the 7 local days ending today, change within today
    seven_start, _ = day_bounds(d - timedelta(days=6), tz_name)
    _, seven_end = day_bounds(d, tz_name)
    recent_weights = list(
        session.exec(
            select(WeightLog)
            .where(WeightLog.user_id == user_id, WeightLog.created_at >= seven_start, WeightLog.created_at < seven_end)
            .order_by(WeightLog.created_at.asc())
        ).all()
    )
    latest = session.exec(
        select(WeightLog).where(WeightLog.user_id == user_id).order_by(WeightLog.created_at.desc()).limit(1)
    ).first()
    weight_payload: dict[str, Any] | None = None
    if latest is not None:
        today_weights = list(
            session.exec(
                select(WeightLog)
                .where(WeightLog.user_id == user_id, WeightLog.created_at >= start, WeightLog.created_at < end)
                .order_by(WeightLog.created_at.asc())
            ).all()
        )
        weight_payload = {
            "latest_kg": _round(latest.weight_kg, 1),
            "avg_7d_kg": _round(sum(w.weight_kg for w in recent_weights) / len(recent_weights), 1)
            if recent_weights
            else _round(latest.weight_kg, 1),
            "change_today_kg": _round(today_weights[-1].weight_kg - today_weights[0].weight_kg, 1)
            if len(today_weights) >= 2
            else None,
            "records_today": len(today_weights),
        }

    profile = get_profile_row(session, user_id)
    sex = profile.sex if profile else ""
    target: dict[str, Any] | None = None
    floor_kcal: int | None = None
    if profile and profile.sex in ("male", "female") and profile.age and profile.height_cm and latest:
        energy = _bmr_dict(latest.weight_kg, profile.height_cm, profile.age, profile.sex, profile.activity_level)
        target = {
            "tdee_kcal": energy["tdee_kcal"],
            "suggested_kcal": energy["suggested_intake_kcal"],
            "floor_kcal": energy["floor_kcal"],
        }
        floor_kcal = energy["floor_kcal"]

    missing: list[str] = []
    if stats["meals"] == 0:
        missing.append("饮食记录")
    if not exercises:
        missing.append("运动记录")
    if step_row is None:
        missing.append("步数")
    if weight_payload is None:
        missing.append("体重")

    p_energy, c_energy, f_energy = stats["protein_g"] * 4, stats["carbs_g"] * 4, stats["fat_g"] * 9
    macro_energy = p_energy + c_energy + f_energy
    macro_pct = (
        {
            "protein_pct": _round(100 * p_energy / macro_energy),
            "carbs_pct": _round(100 * c_energy / macro_energy),
            "fat_pct": _round(100 * f_energy / macro_energy),
        }
        if macro_energy > 0
        else None
    )

    payload: dict[str, Any] = {
        "day": d.isoformat(),
        "timezone": tz_name,
        "intake": {
            "kcal": stats["kcal"],
            "protein_g": stats["protein_g"],
            "carbs_g": stats["carbs_g"],
            "fat_g": stats["fat_g"],
            "meals": stats["meals"],
        },
        "macro_energy_pct": macro_pct,
        "meals": [
            {
                "food_name": m.food_name,
                "kcal": m.kcal,
                "protein_g": m.protein_g,
                "meal_type": m.meal_type,
                "eaten_at": (m.eaten_at or m.created_at).astimezone(tz).isoformat(),
            }
            for m in meals
        ],
        "exercise": {
            "count": len(exercises),
            "minutes": int(sum(e.duration_min for e in exercises)),
            "kcal": _round(sum(float(e.kcal_burned) for e in exercises)),
            "kcal_estimated": any(e.kcal_estimated for e in exercises),
            "records": [
                {
                    "activity": e.activity,
                    "duration_min": e.duration_min,
                    "intensity": e.intensity,
                    "kcal_burned": e.kcal_burned,
                }
                for e in exercises
            ],
        },
        "steps": int(step_row.steps) if step_row else None,
        "weight": weight_payload,
        "target": target,
        "goal_completion": {
            "kcal_diff": _round(stats["kcal"] - target["suggested_kcal"]) if target else None,
            "has_target": target is not None,
        },
        "missing": missing,
        "disclaimer": DISCLAIMER,
    }
    text = _report_text(payload, sex, floor_kcal)
    return {
        "day": d.isoformat(),
        "kcal": stats["kcal"],
        "protein_g": stats["protein_g"],
        "meals": stats["meals"],
        "text": text,
        "payload": payload,
        "missing": missing,
    }


def save_daily_report(session: Session, user_id: int, report: dict[str, Any]) -> DailySummary:
    """Idempotent upsert keyed by (user_id, day)."""
    import json

    row = session.exec(
        select(DailySummary).where(DailySummary.user_id == user_id, DailySummary.day == report["day"])
    ).first()
    if row is None:
        row = DailySummary(user_id=user_id, day=report["day"])
    row.kcal = float(report["kcal"])
    row.protein_g = float(report["protein_g"])
    row.meals = int(report["meals"])
    row.text = report["text"]
    row.payload_json = json.dumps(report["payload"], ensure_ascii=False)
    row.missing = ";".join(report["missing"])
    row.created_at = now()
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def report_row_to_dict(row: DailySummary) -> dict[str, Any]:
    import json

    try:
        payload = json.loads(row.payload_json or "{}")
    except json.JSONDecodeError:
        payload = {}
    return {
        "day": row.day,
        "kcal": row.kcal,
        "protein_g": row.protein_g,
        "meals": row.meals,
        "text": row.text,
        "payload": payload,
        "missing": [m for m in (row.missing or "").split(";") if m],
    }
