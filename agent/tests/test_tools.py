"""Unit tests for the Function Calling tool layer (validation, writes, reads, idempotency)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlmodel import Session, select

from app.db import engine
from app.models import ExerciseLog, MealLog, StepLog, UserMemory, WeightLog
from app.tools import TOOL_SCHEMAS, WRITE_TOOLS, execute_tool
from helpers import new_user, run_tool


def _schema_names() -> set[str]:
    return {item["function"]["name"] for item in TOOL_SCHEMAS}


def test_tool_registry_exposes_full_set():
    names = _schema_names()
    expected = {
        "log_meal", "log_weight", "today_summary", "calculate_bmr", "search_knowledge",
        "get_user_profile", "update_user_profile", "get_weight_history", "get_meal_history",
        "analyze_daily_calories", "add_exercise_record", "get_step_count",
        "generate_daily_summary", "remember_preference",
    }
    assert expected <= names
    assert WRITE_TOOLS <= expected
    assert "web_search" not in names  # only registered when SEARXNG_URL is configured


def test_log_meal_rejects_invalid_arguments_without_writing():
    uid = new_user("meal_bad")
    with Session(engine) as s:
        for args in (
            {"food_name": "测试", "kcal": -1},
            {"food_name": "测试", "kcal": 6000},
            {"food_name": "测试", "kcal": "很多"},
            {"food_name": "   ", "kcal": 100},
            {"kcal": 100},
            {"food_name": "测试", "kcal": 100, "meal_type": "brunch"},
            {"food_name": "测试", "kcal": 100, "protein_g": -5},
        ):
            res = run_tool(s, uid, "log_meal", args)
            assert res["ok"] is False, args
            assert res["error_code"] == "invalid_arguments", (args, res)
            assert "error" in res and "hint" in res
        # unknown tool / non-dict args
        assert run_tool(s, uid, "delete_everything", {})["error_code"] == "unknown_tool"
        assert run_tool(s, uid, "today_summary", "oops")["error_code"] == "invalid_arguments"  # type: ignore[arg-type]
        rows = s.exec(select(MealLog).where(MealLog.user_id == uid)).all()
        assert rows == []


def test_log_meal_writes_once_and_summarizes():
    uid = new_user("meal_ok")
    with Session(engine) as s:
        first = run_tool(s, uid, "log_meal", {"food_name": "鸡胸肉", "kcal": 330, "protein_g": 31, "meal_type": "lunch"})
        assert first["ok"] is True and first["deduplicated"] is False
        assert first["today"]["kcal"] == 330.0 and first["today"]["meals"] == 1
        # identical call within the dedupe window does not create a second row
        again = run_tool(s, uid, "log_meal", {"food_name": "鸡胸肉", "kcal": 330, "protein_g": 31, "meal_type": "lunch"})
        assert again["ok"] is True and again["deduplicated"] is True
        assert again["meal_id"] == first["meal_id"]
        # a different food is a separate record
        other = run_tool(s, uid, "log_meal", {"food_name": "米饭", "kcal": 260})
        assert other["deduplicated"] is False
        summary = run_tool(s, uid, "today_summary", {})
        assert summary["ok"] is True and summary["kcal"] == 590.0 and summary["meals"] == 2
        # zero-calorie entries are allowed (water/tea) but flagged as valid input
        zero = run_tool(s, uid, "log_meal", {"food_name": "黑咖啡", "kcal": 0})
        assert zero["ok"] is True
        rows = s.exec(select(MealLog).where(MealLog.user_id == uid)).all()
        assert len(rows) == 3
        assert all(r.confirmed is True and r.source == "agent" for r in rows)


def test_log_weight_bounds_and_dedupe():
    uid = new_user("weight")
    with Session(engine) as s:
        assert run_tool(s, uid, "log_weight", {"weight_kg": 5})["error_code"] == "invalid_arguments"
        assert run_tool(s, uid, "log_weight", {"weight_kg": 401})["error_code"] == "invalid_arguments"
        assert run_tool(s, uid, "log_weight", {"weight_kg": "abc"})["error_code"] == "invalid_arguments"
        first = run_tool(s, uid, "log_weight", {"weight_kg": 68.5})
        assert first["ok"] is True and first["deduplicated"] is False
        again = run_tool(s, uid, "log_weight", {"weight_kg": 68.5})
        assert again["ok"] is True and again["deduplicated"] is True and again["weight_id"] == first["weight_id"]
        rows = s.exec(select(WeightLog).where(WeightLog.user_id == uid)).all()
        assert len(rows) == 1


def test_calculate_bmr_validates_ranges_and_formula():
    uid = new_user("bmr")
    with Session(engine) as s:
        ok = run_tool(s, uid, "calculate_bmr", {"weight_kg": 72, "height_cm": 175, "age": 30, "sex": "male", "activity_level": "light"})
        assert ok["ok"] is True
        assert ok["bmr_kcal"] == 1669 and ok["tdee_kcal"] == 2295 and ok["suggested_intake_kcal"] == 1895
        # the suggested intake is clamped to the 1500 kcal floor for men
        low = run_tool(s, uid, "calculate_bmr", {"weight_kg": 45, "height_cm": 150, "age": 70, "sex": "male", "activity_level": "sedentary"})
        assert low["suggested_intake_kcal"] >= 1500
        for bad in (
            {"weight_kg": -5, "height_cm": 175, "age": 30, "sex": "male"},
            {"weight_kg": 72, "height_cm": 60, "age": 30, "sex": "male"},
            {"weight_kg": 72, "height_cm": 175, "age": 300, "sex": "male"},
            {"weight_kg": 72, "height_cm": 175, "age": 30, "sex": "other"},
        ):
            assert run_tool(s, uid, "calculate_bmr", bad)["error_code"] == "invalid_arguments", bad


def test_profile_roundtrip_and_validation():
    uid = new_user("profile")
    with Session(engine) as s:
        assert run_tool(s, uid, "get_user_profile", {})["profile"]["exists"] is False
        upd = run_tool(s, uid, "update_user_profile", {"sex": "female", "age": 28, "height_cm": 163, "target_weight_kg": 55, "goal_type": "lose"})
        assert upd["ok"] is True and upd["updated"] == ["age", "goal_type", "height_cm", "sex", "target_weight_kg"]
        prof = run_tool(s, uid, "get_user_profile", {})
        assert prof["profile"]["exists"] is True and prof["profile"]["age"] == 28
        assert run_tool(s, uid, "update_user_profile", {})["error_code"] == "invalid_arguments"
        assert run_tool(s, uid, "update_user_profile", {"age": 5})["error_code"] == "invalid_arguments"
        assert run_tool(s, uid, "update_user_profile", {"sex": "x"})["error_code"] == "invalid_arguments"


def test_weight_history_computes_change_and_handles_empty():
    uid = new_user("whist")
    with Session(engine) as s:
        empty = run_tool(s, uid, "get_weight_history", {"days": 7})
        assert empty["ok"] is True and empty["count"] == 0 and "没有体重记录" in empty["note"]
        assert run_tool(s, uid, "get_weight_history", {"days": 0})["error_code"] == "invalid_arguments"
        assert run_tool(s, uid, "get_weight_history", {"days": 400})["error_code"] == "invalid_arguments"
        base = datetime.now(timezone.utc) - timedelta(days=6)
        for i, kg in enumerate((72.0, 71.6, 71.2)):
            s.add(WeightLog(user_id=uid, weight_kg=kg, source="test", created_at=base + timedelta(days=2 * i)))
        s.commit()
        hist = run_tool(s, uid, "get_weight_history", {"days": 7})
        assert hist["count"] == 3
        assert hist["first_kg"] == 72.0 and hist["latest_kg"] == 71.2
        assert hist["change_kg"] == -0.8
        assert hist["min_kg"] == 71.2 and hist["max_kg"] == 72.0
        assert len(hist["records"]) == 3


def test_meal_history_and_daily_calorie_analysis():
    uid = new_user("analyze")
    with Session(engine) as s:
        assert run_tool(s, uid, "get_meal_history", {"days": 1})["count"] == 0
        assert run_tool(s, uid, "log_meal", {"food_name": "米饭", "kcal": 300, "protein_g": 6, "carbs_g": 66, "fat_g": 1})["ok"]
        assert run_tool(s, uid, "log_meal", {"food_name": "鸡胸肉", "kcal": 200, "protein_g": 40, "carbs_g": 0, "fat_g": 4})["ok"]
        hist = run_tool(s, uid, "get_meal_history", {"days": 2, "limit": 10})
        assert hist["count"] == 2 and hist["totals"]["kcal"] == 500.0
        analysis = run_tool(s, uid, "analyze_daily_calories", {})
        assert analysis["intake"]["kcal"] == 500.0 and analysis["intake"]["meals"] == 2
        pct = analysis["macro_energy_pct"]
        assert abs(pct["protein_pct"] + pct["carbs_pct"] + pct["fat_pct"] - 100.0) < 0.5
        assert analysis["target"] is None  # no profile yet -> no fabricated target
        assert "饮食记录" not in analysis["missing"]
        assert "运动记录" in analysis["missing"] and "步数" in analysis["missing"]
        # with profile + weight a target is computed from real data
        run_tool(s, uid, "update_user_profile", {"sex": "male", "age": 30, "height_cm": 175, "activity_level": "light"})
        run_tool(s, uid, "log_weight", {"weight_kg": 72})
        analysis2 = run_tool(s, uid, "analyze_daily_calories", {})
        assert analysis2["target"]["suggested_kcal"] == 1895
        assert analysis2["diff_kcal"] == round(500.0 - 1895, 1)


def test_exercise_record_estimated_and_explicit():
    uid = new_user("exercise")
    with Session(engine) as s:
        assert run_tool(s, uid, "add_exercise_record", {"activity": "快走", "duration_min": 0})["error_code"] == "invalid_arguments"
        assert run_tool(s, uid, "add_exercise_record", {"activity": "快走", "duration_min": 30, "intensity": "extreme"})["error_code"] == "invalid_arguments"
        est = run_tool(s, uid, "add_exercise_record", {"activity": "快走", "duration_min": 30, "intensity": "moderate"})
        assert est["ok"] is True and est["kcal_estimated"] is True
        assert est["kcal_burned"] == 135.0  # 4.5 MET * 60 kg (no weight on file) * 0.5 h
        again = run_tool(s, uid, "add_exercise_record", {"activity": "快走", "duration_min": 30, "intensity": "moderate"})
        assert again["deduplicated"] is True
        explicit = run_tool(s, uid, "add_exercise_record", {"activity": "游泳", "duration_min": 40, "kcal_burned": 300})
        assert explicit["kcal_estimated"] is False and explicit["kcal_burned"] == 300.0
        rows = s.exec(select(ExerciseLog).where(ExerciseLog.user_id == uid)).all()
        assert len(rows) == 2


def test_step_count_reports_missing_instead_of_guessing():
    uid = new_user("steps")
    with Session(engine) as s:
        res = run_tool(s, uid, "get_step_count", {})
        assert res["ok"] is True and res["steps"] is None and "不要猜测" in res["note"]
        s.add(StepLog(user_id=uid, day=res["day"], steps=6543, source="test"))
        s.commit()
        res2 = run_tool(s, uid, "get_step_count", {})
        assert res2["steps"] == 6543


def test_daily_summary_is_structured_and_idempotent():
    uid = new_user("summary")
    with Session(engine) as s:
        run_tool(s, uid, "update_user_profile", {"sex": "female", "age": 28, "height_cm": 163, "activity_level": "light"})
        run_tool(s, uid, "log_weight", {"weight_kg": 60})
        run_tool(s, uid, "log_meal", {"food_name": "燕麦酸奶碗", "kcal": 420, "protein_g": 20})
        first = run_tool(s, uid, "generate_daily_summary", {})
        assert first["ok"] is True
        assert "健康小结" in first["text"] and "缺失：" in first["text"]
        assert "饮食记录" not in first["missing"] and "运动记录" in first["missing"]
        assert first["payload"]["intake"]["kcal"] == 420.0
        assert first["payload"]["target"]["suggested_kcal"] >= 1200
        again = run_tool(s, uid, "generate_daily_summary", {})
        assert again["ok"] is True
        from app.models import DailySummary

        rows = s.exec(select(DailySummary).where(DailySummary.user_id == uid)).all()
        assert len(rows) == 1 and rows[0].day == first["day"]
        assert rows[0].payload_json.startswith("{")


def test_remember_preference_is_deduplicated():
    uid = new_user("memory")
    with Session(engine) as s:
        first = run_tool(s, uid, "remember_preference", {"kind": "restriction", "content": "乳糖不耐受，不喝牛奶"})
        assert first["ok"] is True and first["deduplicated"] is False
        again = run_tool(s, uid, "remember_preference", {"kind": "restriction", "content": "乳糖不耐受，不喝牛奶"})
        assert again["deduplicated"] is True and again["memory_id"] == first["memory_id"]
        assert run_tool(s, uid, "remember_preference", {"content": "a"})["error_code"] == "invalid_arguments"
        rows = s.exec(select(UserMemory).where(UserMemory.user_id == uid)).all()
        assert len(rows) == 1 and rows[0].source == "user_confirmed"


def test_search_knowledge_flags_low_confidence_and_clamps_k():
    uid = new_user("rag")
    with Session(engine) as s:
        ok = run_tool(s, uid, "search_knowledge", {"query": "八段锦 动作要点", "k": 3})
        assert ok["ok"] is True and ok["low_confidence"] is False
        assert ok["hits"][0]["source"].startswith("qigong")
        assert all(hit["score"] >= 0.08 for hit in ok["hits"])
        assert run_tool(s, uid, "search_knowledge", {"query": "八段锦", "k": 99})["error_code"] == "invalid_arguments"
        miss = run_tool(s, uid, "search_knowledge", {"query": "量子纠缠与相对论", "k": 3})
        assert miss["ok"] is True and miss["low_confidence"] is True
        assert all(hit["score"] < 0.14 for hit in miss["hits"])
        assert "不要编造来源" in miss["note"]
