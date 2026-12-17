"""Supabase mirror: mapping, opt-in behaviour, failure isolation, confirm hook."""
from __future__ import annotations

import asyncio
import json

import httpx
from fastapi.testclient import TestClient

import app.agent as agent_mod
import app.main as main_mod
from app.sync import SupabaseSink, map_exercise_type, parse_user_map
from helpers import auth_headers, parse_sse

UUID = "11111111-1111-1111-1111-111111111111"


def _run(coro):
    return asyncio.run(coro)


def _recording_sink(user_map=None, fail=False):
    captured: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        captured.append({"method": request.method, "url": str(request.url), "headers": dict(request.headers), "json": body})
        if fail:
            raise httpx.ConnectError("supabase down")
        return httpx.Response(201, json=[])

    sink = SupabaseSink(
        base_url="https://demo.supabase.co",
        service_key="service-role-key",
        user_map=user_map if user_map is not None else {"demo": UUID},
        transport=httpx.MockTransport(handler),
    )
    return sink, captured


def test_disabled_without_full_configuration():
    sink = SupabaseSink("", "", "")
    assert sink.enabled is False and sink.resolve("demo") is None
    assert _run(sink.push_meal("demo", {"food_name": "x", "kcal": 100})) is False
    assert SupabaseSink("https://a.supabase.co", "key", "").enabled is False
    assert SupabaseSink("", "key", {"demo": UUID}).enabled is False


def test_user_map_accepts_json_and_pairs():
    assert parse_user_map('{"Demo": "abc"}') == {"demo": "abc"}
    assert parse_user_map("demo=abc, bob = def") == {"demo": "abc", "bob": "def"}
    assert parse_user_map("") == {} and parse_user_map("garbage") == {}


def test_push_meal_maps_fields_and_source():
    sink, captured = _recording_sink()
    ok = _run(sink.push_meal("demo", {
        "food_name": "番茄炒蛋盖饭", "kcal": 650, "protein_g": 22, "carbs_g": 80, "fat_g": 24,
        "meal_type": "lunch", "eaten_at": "2026-12-17T04:30:00+00:00", "source": "agent",
    }))
    assert ok is True and len(captured) == 1
    req = captured[0]
    assert req["method"] == "POST" and req["url"].endswith("/rest/v1/food_records")
    assert req["headers"]["apikey"] == "service-role-key" and req["headers"]["authorization"] == "Bearer service-role-key"
    assert req["headers"]["prefer"] == "return=minimal"
    assert req["json"] == {
        "user_id": UUID, "consumed_at": "2026-12-17T04:30:00+00:00", "meal_type": "lunch",
        "name": "番茄炒蛋盖饭", "kcal": 650.0, "protein_g": 22.0, "carbs_g": 80.0, "fat_g": 24.0, "source": "manual",
    }
    # vision meals are labelled ai_estimate, generic 'meal' maps to snack
    _run(sink.push_meal("demo", {"food_name": "照片识别", "kcal": 300, "meal_type": "meal", "source": "vision"}))
    second = captured[1]["json"]
    assert second["source"] == "ai_estimate" and second["meal_type"] == "snack"
    # invalid rows are rejected before any request
    assert _run(sink.push_meal("demo", {"food_name": "", "kcal": 100})) is False
    assert _run(sink.push_meal("demo", {"food_name": "x", "kcal": 999999})) is False
    assert _run(sink.push_meal("nobody", {"food_name": "x", "kcal": 100})) is False
    assert len(captured) == 2


def test_push_weight_and_exercise_mapping():
    sink, captured = _recording_sink()
    assert _run(sink.push_weight("demo", 5)) is False  # out of range -> rejected
    assert _run(sink.push_weight("demo", 68.46, "2026-12-17T00:00:00+00:00")) is True
    req = captured[0]
    assert req["url"].endswith("/rest/v1/weight_records")
    assert req["json"] == {"user_id": UUID, "measured_at": "2026-12-17T00:00:00+00:00", "weight_kg": 68.5, "source": "manual"}

    assert map_exercise_type("快走 30 分钟") == "walking"
    assert map_exercise_type("慢跑") == "running"
    assert map_exercise_type("八段锦") == "workout"
    assert map_exercise_type("力量训练") == "strength"
    assert map_exercise_type("拉伸") == "yoga"
    assert map_exercise_type("桌游") == "other"

    assert _run(sink.push_exercise("demo", {"activity": "快走", "duration_min": 30, "intensity": "moderate", "kcal_burned": 135, "kcal_estimated": True})) is True
    body = captured[1]["json"]
    assert captured[1]["url"].endswith("/rest/v1/exercise_records")
    assert body["type"] == "walking" and body["duration_min"] == 30 and body["kcal_burned"] == 135 and body["source"] == "formula"
    assert _run(sink.push_exercise("demo", {"activity": "x", "duration_min": 0})) is False


def test_profile_goal_use_upsert_and_active_goal_patch():
    sink, captured = _recording_sink()
    profile = {"activity_level": "moderate", "timezone": "Asia/Shanghai", "goal_type": "lose", "target_weight_kg": 65, "weekly_rate_kg": 0.5}
    assert _run(sink.push_profile("demo", profile)) is True
    req = captured[0]
    assert req["method"] == "POST" and "on_conflict=id" in req["url"] and req["url"].split("?")[0].endswith("/rest/v1/user_profiles")
    assert "resolution=merge-duplicates" in req["headers"]["prefer"]
    assert req["json"]["id"] == UUID and req["json"]["activity_level"] == "moderate" and req["json"]["timezone"] == "Asia/Shanghai"

    assert _run(sink.push_goal("demo", profile)) is True
    goal = captured[1]
    assert goal["method"] == "PATCH" and goal["url"].split("?")[0].endswith("/rest/v1/health_goals")
    assert f"user_id=eq.{UUID}" in goal["url"] and "is_active=eq.true" in goal["url"]
    assert goal["json"]["type"] == "lose" and goal["json"]["target_weight_kg"] == 65.0

    assert _run(sink.push_goal("demo", {"activity_level": "light"})) is False  # no goal type -> no request
    assert len(captured) == 2


def test_dispatch_and_failure_is_swallowed():
    sink, captured = _recording_sink()
    _run(sink.push_tool_result("demo", "log_weight", {"ok": False, "error": "x"}))  # not ok -> ignored
    _run(sink.push_tool_result("demo", "log_weight", {"ok": True, "weight_kg": 70.0}))
    _run(sink.push_tool_result("demo", "log_meal", {"ok": True, "meal": {"food_name": "苹果", "kcal": 80, "eaten_at": "2026-12-17T01:00:00+00:00"}}))
    _run(sink.push_tool_result("demo", "add_exercise_record", {"ok": True, "activity": "慢跑", "duration_min": 20, "kcal_burned": 200, "kcal_estimated": False}))
    assert [c["url"].split("/rest/v1/")[1].split("?")[0] for c in captured] == ["weight_records", "food_records", "exercise_records"]

    failing, _ = _recording_sink(fail=True)
    # network error is logged and reported as False, never raised
    assert _run(failing.push_weight("demo", 70.0)) is False
    _run(failing.push_tool_result("demo", "log_weight", {"ok": True, "weight_kg": 70.0}))


def test_confirm_endpoint_mirrors_successful_write(monkeypatch):
    sink, captured = _recording_sink({"mirror_user": UUID})
    monkeypatch.setattr(main_mod, "sync_sink", sink)

    steps = [
        {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "log_meal", "arguments": json.dumps({"food_name": "鸡胸肉", "kcal": 330, "protein_g": 31, "meal_type": "lunch"})}}]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    pending = list(steps)

    async def fake_chat_once(messages, tools=None, **kwargs):
        return pending.pop(0) if pending else {"role": "assistant", "content": "", "tool_calls": []}

    async def fake_chat_stream(messages, **kwargs):
        yield "请确认。"

    monkeypatch.setattr(agent_mod, "chat_once", fake_chat_once)
    monkeypatch.setattr(agent_mod, "chat_stream", fake_chat_stream)

    with TestClient(main_mod.app) as client:
        headers = auth_headers(client, "mirror_user")
        with client.stream("POST", "/api/chat/stream", headers=headers, json={"message": "记录午饭"}) as resp:
            events = parse_sse("".join(resp.iter_text()))
        token = [e for e in events if e["type"] == "confirm"][0]["token"]
        assert captured == []  # nothing mirrored before the user confirms
        res = client.post("/api/chat/confirm", headers=headers, json={"token": token, "approve": True})
        assert res.status_code == 200 and res.json()["ok"] is True
        assert len(captured) == 1
        body = captured[0]["json"]
        assert body["user_id"] == UUID and body["name"] == "鸡胸肉" and body["kcal"] == 330.0
        # replaying the token dedupes and does not mirror a duplicate row
        replay = client.post("/api/chat/confirm", headers=headers, json={"token": token, "approve": True})
        assert replay.status_code == 200
        assert len(captured) == 1
