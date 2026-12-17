"""Agent loop tests with a scripted fake LLM: real-time tool events, confirmation, fallbacks."""
from __future__ import annotations

import json
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session, select

import app.agent as agent_mod
import app.main as main_mod
from app.db import engine
from app.models import MealLog, WeightLog
from helpers import auth_headers, new_user, parse_sse


def _tool_call(name: str, args: dict[str, Any], call_id: str = "call_1") -> dict[str, Any]:
    return {"id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}


def _script(monkeypatch, steps: list[Any], reply: str = "好的，已完成。"):
    """chat_once returns the scripted messages in order; chat_stream yields `reply`."""
    pending = list(steps)
    seen: list[list[dict[str, Any]]] = []

    async def fake_chat_once(messages, tools=None, **kwargs):
        seen.append([dict(m) for m in messages])
        if not pending:
            return {"role": "assistant", "content": "", "tool_calls": []}
        item = pending.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    async def fake_chat_stream(messages, **kwargs):
        yield reply

    monkeypatch.setattr(agent_mod, "chat_once", fake_chat_once)
    monkeypatch.setattr(agent_mod, "chat_stream", fake_chat_stream)
    return seen


def _post_sse(client: TestClient, headers: dict[str, str], message: str) -> tuple[int, str, list[dict[str, Any]]]:
    with client.stream("POST", "/api/chat/stream", headers=headers, json={"message": message}) as resp:
        body = "".join(resp.iter_text())
        return resp.status_code, body, parse_sse(body)


def _meal_count(username: str) -> int:
    with Session(engine) as session:
        from app.db import get_or_create_user

        user = get_or_create_user(session, username)
        return len(session.exec(select(MealLog).where(MealLog.user_id == user.id)).all())


def test_write_tool_emits_confirm_and_does_not_write_until_approved(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("log_meal", {"food_name": "鸡胸肉", "kcal": 330, "protein_g": 31, "meal_type": "lunch"})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    seen = _script(monkeypatch, steps, reply="请确认下面的记录卡片。")
    with TestClient(main_mod.app) as client:
        username = "loop_confirm_user"
        headers = auth_headers(client, username)
        status, body, events = _post_sse(client, headers, "帮我记录午饭吃了鸡胸肉")
        assert status == 200
        confirms = [e for e in events if e.get("type") == "confirm"]
        assert len(confirms) == 1
        confirm = confirms[0]
        assert confirm["tool"] == "log_meal" and "鸡胸肉" in confirm["preview"]
        types = [e["type"] for e in events]
        assert "delta" in types and types[-1] == "done"
        # the model was told this is pending, not done
        tool_msgs = [m for m in seen[-1] if m.get("role") == "tool"]
        assert tool_msgs and "pending_user_confirmation" in tool_msgs[-1]["content"]
        # nothing written yet
        assert _meal_count(username) == 0

        # another user cannot approve someone else's token
        other = auth_headers(client)
        assert client.post("/api/chat/confirm", headers=other, json={"token": confirm["token"]}).status_code == 403

        # owner approves -> written exactly once
        ok = client.post("/api/chat/confirm", headers=headers, json={"token": confirm["token"], "approve": True})
        assert ok.status_code == 200
        data = ok.json()
        assert data["ok"] is True and data["approved"] is True
        assert "已记录" in data["message"] and "330" in data["message"]
        assert _meal_count(username) == 1

        # replaying the token does not duplicate the meal
        replay = client.post("/api/chat/confirm", headers=headers, json={"token": confirm["token"], "approve": True})
        assert replay.status_code == 200 and replay.json()["ok"] is True
        assert "未重复写入" in replay.json()["message"]
        assert _meal_count(username) == 1


def test_cancelled_confirmation_writes_nothing(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("log_weight", {"weight_kg": 66.6})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    _script(monkeypatch, steps)
    with TestClient(main_mod.app) as client:
        username = "loop_cancel_user"
        headers = auth_headers(client, username)
        _, _, events = _post_sse(client, headers, "体重 66.6")
        confirm = [e for e in events if e.get("type") == "confirm"][0]
        res = client.post("/api/chat/confirm", headers=headers, json={"token": confirm["token"], "approve": False})
        assert res.status_code == 200 and res.json()["approved"] is False
        with Session(engine) as session:
            from app.db import get_or_create_user

            user = get_or_create_user(session, username)
            assert session.exec(select(WeightLog).where(WeightLog.user_id == user.id)).all() == []
        # an expired/tampered token is rejected
        bad = confirm["token"][:-2] + ("aa" if not confirm["token"].endswith("aa") else "bb")
        assert client.post("/api/chat/confirm", headers=headers, json={"token": bad}).status_code == 400


def test_invalid_write_arguments_never_emit_confirm(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("log_meal", {"food_name": "坏数据", "kcal": -500})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    seen = _script(monkeypatch, steps)
    with TestClient(main_mod.app) as client:
        username = "loop_invalid_user"
        headers = auth_headers(client, username)
        _, _, events = _post_sse(client, headers, "记录一个负数热量")
        assert not [e for e in events if e.get("type") == "confirm"]
        tool_events = [e for e in events if e.get("type") == "tool"]
        assert tool_events and tool_events[0]["ok"] is False
        assert tool_events[0]["result"]["error_code"] == "invalid_arguments"
        tool_msgs = [m for m in seen[-1] if m.get("role") == "tool"]
        assert "参数校验失败" in tool_msgs[-1]["content"]
        assert _meal_count(username) == 0


def test_read_tool_runs_immediately_and_events_are_ordered(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("get_weight_history", {"days": 7})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    _script(monkeypatch, steps, reply="你最近 7 天体重下降了 0.6 kg。")
    with TestClient(main_mod.app) as client:
        username = "loop_history_user"
        headers = auth_headers(client, username)
        uid = new_user("loop_history_direct")
        with Session(engine) as session:
            session.add(WeightLog(user_id=uid, weight_kg=70.0, source="test"))
            session.commit()
        # give the authenticated user a weight record through the REST API
        assert client.post("/api/logs/weights", headers=headers, json={"weight_kg": 70.0}).status_code == 201
        status, body, events = _post_sse(client, headers, "我最近一周体重下降了吗？")
        assert status == 200
        types = [e["type"] for e in events]
        assert "tool" in types and "delta" in types and types[-1] == "done"
        assert types.index("tool") < types.index("delta") < types.index("done")
        tool_event = [e for e in events if e["type"] == "tool"][0]
        assert tool_event["name"] == "get_weight_history" and tool_event["ok"] is True
        assert tool_event["result"]["count"] == 1
        done = events[-1]
        assert done["reply"] == "你最近 7 天体重下降了 0.6 kg。"
        assert done["tool_calls"][0]["ok"] is True


def test_search_knowledge_emits_citations_in_realtime(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("search_knowledge", {"query": "八段锦 动作要点", "k": 2})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    _script(monkeypatch, steps, reply="八段锦讲究松静自然。参考：qigong › 八段锦的动作要点")
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        _, _, events = _post_sse(client, headers, "八段锦的动作要点是什么")
        types = [e["type"] for e in events]
        assert "citation" in types
        first_tool = types.index("tool")
        first_citation = types.index("citation")
        first_delta = types.index("delta")
        assert first_tool < first_citation < first_delta
        assert events[-1]["citations"] and len(events[-1]["citations"]) <= 2


def test_generic_llm_failure_falls_back_without_breaking_the_stream(monkeypatch):
    _script(monkeypatch, [RuntimeError("upstream exploded")])
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        status, body, events = _post_sse(client, headers, "你好")
        assert status == 200
        assert "event: delta" in body and events[-1]["type"] == "done"
        assert "暂时不可用" in events[-1]["reply"]


def test_sse_generator_reports_error_event_when_agent_crashes(monkeypatch):
    async def broken(*args, **kwargs):
        raise RuntimeError("boom")
        yield {}  # pragma: no cover

    monkeypatch.setattr(main_mod, "run_agent_events", broken)
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        status, body, events = _post_sse(client, headers, "你好")
        assert status == 200
        assert "event: error" in body
        assert events and events[-1]["type"] == "error"


def test_non_stream_chat_returns_pending_confirmation(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("remember_preference", {"kind": "preference", "content": "喜欢早上练八段锦"})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    _script(monkeypatch, steps, reply="要记住这条偏好吗？请确认。")
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        res = client.post("/api/chat", headers=headers, json={"message": "我喜欢早上练八段锦"})
        assert res.status_code == 200
        data = res.json()
        assert data["reply"] == "要记住这条偏好吗？请确认。"
        assert len(data["pending"]) == 1 and data["pending"][0]["tool"] == "remember_preference"
        assert data["tool_calls"][0]["pending"] is True
        assert data["model"]


def test_websocket_streams_events_and_supports_confirmation(monkeypatch):
    steps = [
        {"role": "assistant", "content": "", "tool_calls": [_tool_call("log_weight", {"weight_kg": 70.2})]},
        {"role": "assistant", "content": "", "tool_calls": []},
    ]
    _script(monkeypatch, steps, reply="请确认体重记录卡片。")
    with TestClient(main_mod.app) as client:
        resp = client.post("/api/auth/token", json={"username": "loop_ws_user"})
        token = resp.json()["token"]
        with client.websocket_connect(f"/ws/chat?token={token}") as ws:
            ws.send_json({"message": "体重 70.2", "history": []})
            events = []
            while True:
                evt = ws.receive_json()
                events.append(evt)
                if evt["type"] in ("done", "error"):
                    break
        confirms = [e for e in events if e["type"] == "confirm"]
        assert len(confirms) == 1 and events[-1]["type"] == "done"
        # confirm over REST works for a WebSocket-initiated confirmation too
        ok = client.post(
            "/api/chat/confirm",
            headers={"Authorization": f"Bearer {token}"},
            json={"token": confirms[0]["token"], "approve": True},
        )
        assert ok.status_code == 200 and ok.json()["ok"] is True
