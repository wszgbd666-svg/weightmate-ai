"""Dashboard targets/series, chat session listing, CSV export and profile→sync docs."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlmodel import Session, select

import app.main as main_mod
from app.db import engine
from app.models import User


def _account(client: TestClient) -> tuple[dict, str]:
    email = f"dash_{uuid.uuid4().hex[:8]}@example.com"
    resp = client.post("/api/auth/register", json={"username": email, "password": "dash-pass-1"})
    assert resp.status_code == 201, resp.text
    return {"Authorization": f"Bearer {resp.json()['token']}"}, email


def test_dashboard_profile_targets_and_sync_docs():
    with TestClient(main_mod.app) as client:
        headers, email = _account(client)
        # empty account: no targets yet
        d0 = client.get("/api/dashboard", headers=headers).json()
        assert d0["profile_complete"] is False and d0["targets"] is None
        assert len(d0["series"]["days"]) == 7

        # set profile + goal from the web
        put = client.put("/api/profile", headers=headers, json={
            "sex": "male", "age": 30, "height_cm": 175, "activity_level": "light",
            "goal_type": "lose", "target_weight_kg": 68, "weekly_rate_kg": 0.5,
        })
        assert put.status_code == 200, put.text
        client.post("/api/logs/meals", headers=headers, json={"food_name": "午饭", "kcal": 600, "protein_g": 40, "meal_type": "lunch", "source": "web"})
        client.post("/api/logs/weights", headers=headers, json={"weight_kg": 72.0})
        client.put("/api/steps", headers=headers, json={"steps": 5432})

        d = client.get("/api/dashboard", headers=headers).json()
        assert d["profile_complete"] is True
        t = d["targets"]
        assert t["bmr_kcal"] > 1500 and t["tdee_kcal"] > t["bmr_kcal"]
        assert t["intake_kcal"] == max(t["tdee_kcal"] - 400, t["floor_kcal"]) or t["intake_kcal"] == t["floor_kcal"]
        assert t["protein_g"] == round(1.6 * 72.0)
        assert d["today"]["kcal"] == 600 and d["steps_today"] == 5432
        assert d["weight_goal"]["target_weight_kg"] == 68 and d["weight_goal"]["latest_weight_kg"] == 72.0
        assert d["series"]["days"][-1]["kcal"] == 600 and d["series"]["days"][-1]["steps"] == 5432
        assert d["series"]["weight"][-1]["kg"] == 72.0

        # web edits are published to sync docs so the phone can pull them
        docs = client.post("/api/sync", headers=headers, json={}).json()
        assert docs["profile"]["heightCm"] == 175 and docs["profile"]["activityLevel"] == "light"
        assert docs["goal"]["targetWeightKg"] == 68 and docs["goal"]["type"] == "lose"


def test_chat_sessions_and_export_csv():
    with TestClient(main_mod.app) as client:
        headers, email = _account(client)
        client.post("/api/logs/meals", headers=headers, json={"food_name": "燕麦, 牛奶", "kcal": 300, "meal_type": "breakfast", "source": "web"})
        client.post("/api/logs/weights", headers=headers, json={"weight_kg": 70.1})
        client.post("/api/logs/exercises", headers=headers, json={"activity": "walking", "duration_min": 20, "intensity": "moderate"})

        with Session(engine) as s:
            user = s.exec(select(User).where(User.username == email)).first()
            from app.memory import save_turn
            save_turn(s, user.id, "sess-a", "今天吃了多少", "你记录了一条早餐")
            save_turn(s, user.id, "sess-b", "帮我推荐晚餐", "可以试试清淡的高蛋白晚餐")

        sessions = client.get("/api/chat/sessions", headers=headers).json()["sessions"]
        ids = [x["session_id"] for x in sessions]
        assert set(ids) == {"sess-a", "sess-b"}
        assert all(x["count"] >= 1 and x["preview"] for x in sessions)

        csv_resp = client.get("/api/export.csv", headers=headers)
        assert csv_resp.status_code == 200
        assert "text/csv" in csv_resp.headers["content-type"]
        assert "attachment" in csv_resp.headers["content-disposition"]
        text = csv_resp.text
        assert text.startswith("\ufeff")
        for needle in ["饮食记录", "燕麦, 牛奶", "体重记录", "70.1", "运动记录", "walking", "每日步数"]:
            assert needle in text
        assert client.get("/api/dashboard").status_code == 401
