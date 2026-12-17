"""REST surface added/extended in v1.1: profile, CRUD, exercises, steps, reports, error handling."""
from __future__ import annotations

from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from starlette.websockets import WebSocketDisconnect

import app.main as main_mod
from app.db import engine
from app.models import DailySummary
from helpers import auth_headers, parse_sse


def test_profile_get_put_and_validation():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        assert client.get("/api/profile", headers=headers).json()["timezone"] == "Asia/Shanghai"
        bad = client.put("/api/profile", headers=headers, json={"age": 5})
        assert bad.status_code == 422
        body = bad.json()
        assert body["code"] == "validation_error" and body["message"] == "请求参数校验失败"
        assert client.put("/api/profile", headers=headers, json={"unknown": 1}).status_code == 422
        assert client.put("/api/profile", headers=headers, json={}).status_code == 422
        ok = client.put("/api/profile", headers=headers, json={"sex": "male", "age": 31, "height_cm": 176, "goal_type": "lose", "target_weight_kg": 70})
        assert ok.status_code == 200
        data = ok.json()
        assert data["sex"] == "male" and data["age"] == 31 and data["target_weight_kg"] == 70
        assert client.get("/api/profile", headers=headers).json()["height_cm"] == 176


def test_meal_patch_and_cross_user_write_is_rejected():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        other = auth_headers(client)
        meal = client.post("/api/logs/meals", headers=headers, json={"food_name": "牛肉面", "kcal": 520}).json()
        assert meal["confirmed"] is True and meal["eaten_at"] is not None
        patched = client.patch(f"/api/logs/meals/{meal['id']}", headers=headers, json={"kcal": 480, "food_name": "牛肉面（少面）"})
        assert patched.status_code == 200 and patched.json()["kcal"] == 480
        assert client.patch(f"/api/logs/meals/{meal['id']}", headers=headers, json={"kcal": -5}).status_code == 422
        assert client.patch(f"/api/logs/meals/{meal['id']}", headers=headers, json={}).status_code == 422
        assert client.patch(f"/api/logs/meals/{meal['id']}", headers=other, json={"kcal": 1}).status_code == 404
        assert client.delete(f"/api/logs/meals/{meal['id']}", headers=other).status_code == 404
        assert client.delete(f"/api/logs/meals/{meal['id']}", headers=headers).status_code == 200
        assert client.get("/api/logs/meals", headers=headers).json() == []


def test_weight_patch_delete_and_validation():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        other = auth_headers(client)
        created = client.post("/api/logs/weights", headers=headers, json={"weight_kg": 70.5, "note": "晨起"}).json()
        assert created["source"] == "web" and created["note"] == "晨起"
        patched = client.patch(f"/api/logs/weights/{created['id']}", headers=headers, json={"weight_kg": 70.1})
        assert patched.status_code == 200 and patched.json()["weight_kg"] == 70.1
        assert client.patch(f"/api/logs/weights/{created['id']}", headers=headers, json={"weight_kg": 5}).status_code == 422
        assert client.patch(f"/api/logs/weights/{created['id']}", headers=other, json={"weight_kg": 71}).status_code == 404
        assert client.delete(f"/api/logs/weights/{created['id']}", headers=other).status_code == 404
        assert client.delete(f"/api/logs/weights/{created['id']}", headers=headers).status_code == 200
        assert client.get("/api/logs/weights", headers=headers).json() == []


def test_exercises_create_estimate_list_delete():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        assert client.post("/api/logs/exercises", headers=headers, json={"activity": "跑步", "duration_min": 0}).status_code == 422
        created = client.post("/api/logs/exercises", headers=headers, json={"activity": "快走", "duration_min": 40, "intensity": "moderate"})
        assert created.status_code == 201
        row = created.json()
        assert row["kcal_estimated"] is True and row["kcal_burned"] == 180.0  # 4.5 MET * 60 kg * 2/3 h
        listed = client.get("/api/logs/exercises", headers=headers).json()
        assert len(listed) == 1 and listed[0]["id"] == row["id"]
        other = auth_headers(client)
        assert client.delete(f"/api/logs/exercises/{row['id']}", headers=other).status_code == 404
        assert client.delete(f"/api/logs/exercises/{row['id']}", headers=headers).status_code == 200


def test_steps_put_get_validation_and_isolation():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        other = auth_headers(client)
        empty = client.get("/api/steps", headers=headers).json()
        assert empty["steps"] is None and empty["day"]
        put = client.put("/api/steps", headers=headers, json={"steps": 8123})
        assert put.status_code == 200 and put.json()["steps"] == 8123
        assert client.get("/api/steps", headers=headers).json()["steps"] == 8123
        assert client.get("/api/steps", headers=other).json()["steps"] is None
        assert client.put("/api/steps", headers=headers, json={"steps": -1}).status_code == 422
        assert client.put("/api/steps", headers=headers, json={"steps": 500000}).status_code == 422
        day = (date.today() - timedelta(days=1)).isoformat()
        assert client.put("/api/steps", headers=headers, json={"steps": 4000, "day": day}).json()["day"] == day


def test_reports_summary_run_is_scoped_to_caller_and_reports_are_queryable():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        other = auth_headers(client)
        client.post("/api/logs/meals", headers=headers, json={"food_name": "燕麦粥", "kcal": 300, "protein_g": 10})
        run = client.post("/api/summary/run", headers=headers)
        assert run.status_code == 200
        data = run.json()
        assert data["generated"] == 1 and data["mine"]["kcal"] == 300.0
        assert "缺失" in data["mine"]["text"]
        today = date.today().isoformat()
        listing = client.get("/api/reports/daily", headers=headers).json()
        assert any(item["day"] == today for item in listing)
        detail = client.get(f"/api/reports/daily/{today}", headers=headers).json()
        assert detail["payload"]["intake"]["kcal"] == 300.0 and "运动记录" in detail["missing"]
        # the other user was not touched by the caller's summary/run
        with Session(engine) as session:
            from app.db import get_or_create_user

            user = get_or_create_user(session, "nobody_summary_check")
            assert session.exec(select(DailySummary).where(DailySummary.user_id == user.id)).all() == []
        future = (date.today() + timedelta(days=1)).isoformat()
        assert client.put(f"/api/reports/daily/{future}", headers=headers).status_code == 422
        regenerated = client.put(f"/api/reports/daily/{today}", headers=headers)
        assert regenerated.status_code == 200 and regenerated.json()["day"] == today


def test_internal_errors_return_structured_json(monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("database is on fire")

    monkeypatch.setattr(main_mod, "build_daily_report", boom)
    # raise_server_exceptions=False observes what a real HTTP client would get
    with TestClient(main_mod.app, raise_server_exceptions=False) as client:
        headers = auth_headers(client)
        res = client.post("/api/summary/run", headers=headers)
        assert res.status_code == 500
        assert res.json()["code"] == "internal_error"
        assert "fire" not in res.text  # internals are not leaked


def test_websocket_rejects_bad_token_and_empty_message():
    with TestClient(main_mod.app) as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws/chat?token=not-a-token") as ws:
                ws.receive_json()
        token = client.post("/api/auth/token", json={"username": "ws_bad_msg_user"}).json()["token"]
        with client.websocket_connect(f"/ws/chat?token={token}") as ws:
            ws.send_json({"message": "   "})
            assert ws.receive_json()["type"] == "error"
            ws.send_text("not json")
            assert ws.receive_json()["type"] == "error"


def test_meal_source_field_and_structured_video_response(monkeypatch):
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        ok = client.post("/api/logs/meals", headers=headers, json={"food_name": "照片识别", "kcal": 300, "source": "vision"})
        assert ok.status_code == 201 and ok.json()["source"] == "vision"
        assert client.post("/api/logs/meals", headers=headers, json={"food_name": "x", "kcal": 100, "source": "agent"}).status_code == 422
        assert client.post("/api/logs/meals", headers=headers, json={"food_name": "x", "kcal": 100}).json()["source"] == "web"

        monkeypatch.setattr(main_mod.settings, "vision_api_key", "test-key")
        monkeypatch.setattr(main_mod.settings, "vision_model", "test-model")

        async def fake_video(frames, question=""):
            return {
                "frames": [{"index": 1, "mime": "image/jpeg"}],
                "summary": "画面里有人在练八段锦。",
                "activity": {"is_exercise": True, "name": "八段锦", "confidence": 0.8},
                "issues": ["手臂偏低"],
                "suggestions": ["手臂抬平"],
                "confidence": 0.8,
            }

        monkeypatch.setattr(main_mod, "analyze_video_frames", fake_video)
        res = client.post("/api/vision/video", headers=headers, json={"frames": [{"mime": "image/jpeg", "data": "A" * 40}]})
        assert res.status_code == 200
        data = res.json()
        assert data["activity"]["name"] == "八段锦" and data["issues"] == ["手臂偏低"]
        assert "AI" in data["disclaimer"]
