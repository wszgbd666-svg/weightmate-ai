"""Bidirectional phone↔web sync contract: idempotent by client_id, tombstones, docs, isolation."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi.testclient import TestClient

import app.main as main_mod


def _register(client: TestClient) -> tuple[dict, str]:
    email = f"sync_{uuid.uuid4().hex[:8]}@example.com"
    resp = client.post("/api/auth/register", json={"username": email, "password": "sync-pass-1"})
    assert resp.status_code == 201, resp.text
    body = resp.json()
    return {"Authorization": f"Bearer {body['token']}"}, email


def test_sync_roundtrip_and_idempotent_upsert():
    meal_id = str(uuid.uuid4())
    weight_id = str(uuid.uuid4())
    ex_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    with TestClient(main_mod.app) as client:
        headers, _ = _register(client)

        payload = {
            "device": "test",
            "meals": [{
                "client_id": meal_id,
                "food_name": "手机记录的鸡胸肉",
                "kcal": 280,
                "protein_g": 42,
                "carbs_g": 0,
                "fat_g": 6,
                "meal_type": "lunch",
                "eaten_at": now,
                "source": "app",
            }],
            "weights": [{"client_id": weight_id, "weight_kg": 69.4, "measured_at": now, "note": "晨起"}],
            "exercises": [{
                "client_id": ex_id,
                "activity": "walking",
                "duration_min": 30,
                "intensity": "moderate",
                "kcal_burned": 120,
                "started_at": now,
            }],
            "profile": {"sex": "male", "heightCm": 175, "activityLevel": "light", "updatedAt": now},
            "goal": {"type": "lose", "targetWeightKg": 66, "weeklyRateKg": 0.4, "updatedAt": now},
        }
        first = client.post("/api/sync", headers=headers, json=payload)
        assert first.status_code == 200, first.text
        data = first.json()
        assert [m["client_id"] for m in data["meals"]] == [meal_id]
        assert data["meals"][0]["food_name"] == "手机记录的鸡胸肉"
        assert data["weights"][0]["client_id"] == weight_id and data["weights"][0]["weight_kg"] == 69.4
        assert data["exercises"][0]["client_id"] == ex_id and data["exercises"][0]["activity"] == "walking"
        assert data["profile"]["heightCm"] == 175 and data["goal"]["targetWeightKg"] == 66

        # the web endpoints / summary / AI tools read the same rows
        summary = client.get("/api/summary/today", headers=headers).json()
        assert summary["kcal"] == 280 and summary["meals"] == 1 and summary["latest_weight_kg"] == 69.4
        meals = client.get("/api/logs/meals", headers=headers).json()
        assert len(meals) == 1 and meals[0]["client_id"] == meal_id
        exercises = client.get("/api/logs/exercises", headers=headers).json()
        assert len(exercises) == 1 and exercises[0]["activity"] == "walking"

        # pushing the same client_id again updates instead of duplicating
        payload["meals"][0]["kcal"] = 300
        second = client.post("/api/sync", headers=headers, json=payload).json()
        assert len(second["meals"]) == 1 and second["meals"][0]["kcal"] == 300
        assert client.get("/api/summary/today", headers=headers).json()["kcal"] == 300

        # a web-created meal gets a client_id and shows up in the next sync
        web_meal = client.post(
            "/api/logs/meals", headers=headers, json={"food_name": "网页加的燕麦", "kcal": 180, "meal_type": "breakfast"}
        )
        assert web_meal.status_code == 201 and web_meal.json()["client_id"]
        web_client_id = web_meal.json()["client_id"]
        third = client.post("/api/sync", headers=headers, json=payload).json()
        assert {m["client_id"] for m in third["meals"]} == {meal_id, web_client_id}

        # tombstone deletes only the addressed record
        tomb = dict(payload)
        tomb["deleted"] = [{"kind": "meal", "client_id": meal_id}]
        fourth = client.post("/api/sync", headers=headers, json=tomb).json()
        assert [m["client_id"] for m in fourth["meals"]] == [web_client_id]
        assert client.delete(f"/api/logs/meals/{web_meal.json()['id']}", headers=headers).status_code == 200

        # older profile doc is ignored (LWW)
        older = dict(payload)
        older["profile"] = {"sex": "male", "heightCm": 160, "activityLevel": "light", "updatedAt": "2020-01-01T00:00:00Z"}
        fifth = client.post("/api/sync", headers=headers, json=older).json()
        assert fifth["profile"]["heightCm"] == 175


def test_sync_is_per_account():
    with TestClient(main_mod.app) as client:
        ha, _ = _register(client)
        hb, _ = _register(client)
        now = datetime.now(timezone.utc).isoformat()
        shared_id = str(uuid.uuid4())
        a = client.post("/api/sync", headers=ha, json={
            "meals": [{"client_id": shared_id, "food_name": "A 的午餐", "kcal": 400, "eaten_at": now}],
        }).json()
        assert len(a["meals"]) == 1
        # B cannot see A's data, and a tombstone from B does not delete A's row
        b = client.post("/api/sync", headers=hb, json={"deleted": [{"kind": "meal", "client_id": shared_id}]}).json()
        assert b["meals"] == []
        again = client.post("/api/sync", headers=ha, json={}).json()
        assert len(again["meals"]) == 1
        assert client.post("/api/sync", json={}).status_code == 401
