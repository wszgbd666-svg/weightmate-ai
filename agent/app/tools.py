"""Function-calling tools the agent can invoke.

Every tool returns a JSON-serialisable dict and is described by an OpenAI-style
schema in TOOL_SCHEMAS. All DB access goes through the caller's SQLModel session.
"""
from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

import httpx
from sqlmodel import Session, func, select

from .config import settings
from .models import MealLog, WeightLog
from .rag import rag

ACTIVITY_FACTORS = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
    "very_active": 1.9,
}


def day_bounds(day: date | None = None) -> tuple[datetime, datetime]:
    """Local calendar day boundaries, converted to UTC-aware datetimes for SQLite comparison."""
    local_tz = datetime.now().astimezone().tzinfo
    d = day or datetime.now().date()
    start = datetime.combine(d, time.min, tzinfo=local_tz)
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def today_summary(session: Session, user_id: int, day: date | None = None) -> dict[str, Any]:
    start, end = day_bounds(day)
    row = session.exec(
        select(
            func.coalesce(func.sum(MealLog.kcal), 0.0),
            func.coalesce(func.sum(MealLog.protein_g), 0.0),
            func.count(MealLog.id),
        ).where(
            MealLog.user_id == user_id,
            MealLog.created_at >= start,
            MealLog.created_at < end,
        )
    ).one()
    latest_weight = session.exec(
        select(WeightLog).where(WeightLog.user_id == user_id).order_by(WeightLog.created_at.desc()).limit(1)
    ).first()
    return {
        "day": (day or date.today()).isoformat(),
        "kcal": round(float(row[0] or 0), 1),
        "protein_g": round(float(row[1] or 0), 1),
        "meals": int(row[2] or 0),
        "latest_weight_kg": round(latest_weight.weight_kg, 1) if latest_weight else None,
    }


def log_meal(session: Session, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    meal = MealLog(
        user_id=user_id,
        food_name=str(args["food_name"])[:120],
        kcal=float(args["kcal"]),
        protein_g=float(args.get("protein_g") or 0),
        carbs_g=float(args.get("carbs_g") or 0),
        fat_g=float(args.get("fat_g") or 0),
        meal_type=str(args.get("meal_type") or "meal")[:20],
        source="agent",
    )
    session.add(meal)
    session.commit()
    session.refresh(meal)
    summary = today_summary(session, user_id)
    return {"ok": True, "meal_id": meal.id, "today": summary}


def log_weight(session: Session, user_id: int, args: dict[str, Any]) -> dict[str, Any]:
    weight = float(args["weight_kg"])
    if not (20 <= weight <= 400):
        return {"ok": False, "error": "体重数值超出合理范围（20–400 kg）"}
    row = WeightLog(user_id=user_id, weight_kg=weight, source="agent")
    session.add(row)
    session.commit()
    session.refresh(row)
    return {"ok": True, "weight_id": row.id, "weight_kg": weight}


def calculate_bmr(args: dict[str, Any]) -> dict[str, Any]:
    weight = float(args["weight_kg"])
    height = float(args["height_cm"])
    age = int(args["age"])
    sex = str(args.get("sex") or "female").lower()
    factor = ACTIVITY_FACTORS.get(str(args.get("activity_level") or "light"), 1.375)
    base = 10 * weight + 6.25 * height - 5 * age
    bmr = base + (5 if sex == "male" else -161)
    tdee = bmr * factor
    return {
        "bmr_kcal": round(bmr),
        "tdee_kcal": round(tdee),
        "suggested_deficit_kcal": round(tdee - 400),
        "note": "建议每日摄入不低于 1200 kcal（女）/ 1500 kcal（男）",
    }


def search_knowledge(args: dict[str, Any]) -> dict[str, Any]:
    hits = rag.search(str(args["query"]), k=int(args.get("k") or 3))
    return {"hits": hits}


async def web_search(args: dict[str, Any]) -> dict[str, Any]:
    """Optional: search through a local SearXNG instance if configured."""
    if not settings.searxng_url:
        return {"hits": [], "note": "未配置 SearchXNG，已跳过联网搜索"}
    query = str(args["query"])
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(
                f"{settings.searxng_url}/search",
                params={"q": query, "format": "json"},
            )
            resp.raise_for_status()
            data = resp.json()
        results = [
            {"title": r.get("title"), "url": r.get("url"), "snippet": r.get("content", "")[:200]}
            for r in (data.get("results") or [])[:5]
        ]
        return {"hits": results}
    except Exception as exc:  # noqa: BLE001 - search is best-effort
        return {"hits": [], "error": str(exc)}


TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "log_meal",
            "description": "记录一条饮食（食物名、热量与三大营养素）。用户说吃了什么时调用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "food_name": {"type": "string", "description": "食物名称"},
                    "kcal": {"type": "number", "description": "热量（千卡）"},
                    "protein_g": {"type": "number", "description": "蛋白质（克）"},
                    "carbs_g": {"type": "number", "description": "碳水（克）"},
                    "fat_g": {"type": "number", "description": "脂肪（克）"},
                    "meal_type": {"type": "string", "description": "breakfast/lunch/dinner/snack"},
                },
                "required": ["food_name", "kcal"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "log_weight",
            "description": "记录体重（kg）。用户报告体重时调用。",
            "parameters": {
                "type": "object",
                "properties": {"weight_kg": {"type": "number", "description": "体重，千克"}},
                "required": ["weight_kg"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "today_summary",
            "description": "查询用户今天的饮食汇总（热量、蛋白、餐数）和最新体重。",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "calculate_bmr",
            "description": "按 Mifflin-St Jeor 公式计算基础代谢 BMR 与每日总消耗 TDEE。",
            "parameters": {
                "type": "object",
                "properties": {
                    "weight_kg": {"type": "number"},
                    "height_cm": {"type": "number"},
                    "age": {"type": "integer"},
                    "sex": {"type": "string", "enum": ["male", "female"]},
                    "activity_level": {
                        "type": "string",
                        "enum": list(ACTIVITY_FACTORS),
                    },
                },
                "required": ["weight_kg", "height_cm", "age", "sex"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "description": "检索 WeightMate 知识库（营养学、中医体质、八段锦/太极/金刚功等养生功法）。回答专业问题前先检索。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "k": {"type": "integer", "default": 3},
                },
                "required": ["query"],
            },
        },
    },
]

if settings.searxng_url:
    TOOL_SCHEMAS.append(
        {
            "type": "function",
            "function": {
                "name": "web_search",
                "description": "联网搜索最新信息（新闻、价格、实时资料）。",
                "parameters": {
                    "type": "object",
                    "properties": {"query": {"type": "string"}},
                    "required": ["query"],
                },
            },
        }
    )


async def execute_tool(
    session: Session, user_id: int, name: str, args: dict[str, Any]
) -> dict[str, Any]:
    """Dispatch a tool call by name. Unknown tools return an error object."""
    try:
        if name == "log_meal":
            return log_meal(session, user_id, args)
        if name == "log_weight":
            return log_weight(session, user_id, args)
        if name == "today_summary":
            return today_summary(session, user_id)
        if name == "calculate_bmr":
            return calculate_bmr(args)
        if name == "search_knowledge":
            return search_knowledge(args)
        if name == "web_search":
            return await web_search(args)
        return {"ok": False, "error": f"未知工具：{name}"}
    except Exception as exc:  # noqa: BLE001 - tool errors are reported to the model
        return {"ok": False, "error": str(exc)}


def parse_tool_arguments(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        return {}
