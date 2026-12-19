"""Deleting a single chat message (history ids, done-event ids, ownership)."""
from __future__ import annotations

from fastapi.testclient import TestClient

import app.agent as agent_mod
import app.main as main_mod
from helpers import auth_headers, parse_sse


def _fake_llm(monkeypatch, reply: str = "好的。"):
    async def fake_chat_once(messages, tools=None, **kwargs):
        return {"role": "assistant", "content": "", "tool_calls": []}

    async def fake_chat_stream(messages, **kwargs):
        yield reply

    monkeypatch.setattr(agent_mod, "chat_once", fake_chat_once)
    monkeypatch.setattr(agent_mod, "chat_stream", fake_chat_stream)


def _send(client: TestClient, headers: dict, message: str, session_id: str) -> dict:
    with client.stream(
        "POST", "/api/chat/stream", headers=headers, json={"message": message, "session_id": session_id}
    ) as resp:
        assert resp.status_code == 200
        body = "".join(resp.iter_text())
    events = parse_sse(body)
    done = [e for e in events if e.get("type") == "done"][-1]
    return done


def test_history_returns_ids_and_delete_removes_one_message(monkeypatch):
    _fake_llm(monkeypatch, reply="记下了。")
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        done1 = _send(client, headers, "第一句", "del-a")
        assert isinstance(done1["user_message_id"], int) and isinstance(done1["assistant_message_id"], int)
        done2 = _send(client, headers, "第二句", "del-a")

        history = client.get("/api/chat/history", headers=headers, params={"session_id": "del-a"}).json()
        msgs = history["messages"]
        assert [m["content"] for m in msgs] == ["第一句", "记下了。", "第二句", "记下了。"]
        assert [m["id"] for m in msgs] == [
            done1["user_message_id"],
            done1["assistant_message_id"],
            done2["user_message_id"],
            done2["assistant_message_id"],
        ]

        # delete the first reply only; the rest stays intact and ordered
        resp = client.delete(f"/api/chat/message/{done1['assistant_message_id']}", headers=headers)
        assert resp.status_code == 200 and resp.json() == {"ok": True, "id": done1["assistant_message_id"]}
        msgs = client.get("/api/chat/history", headers=headers, params={"session_id": "del-a"}).json()["messages"]
        assert [m["content"] for m in msgs] == ["第一句", "第二句", "记下了。"]

        # deleting again reports 404
        assert client.delete(f"/api/chat/message/{done1['assistant_message_id']}", headers=headers).status_code == 404


def test_sessions_list_shrinks_when_last_message_deleted(monkeypatch):
    _fake_llm(monkeypatch, reply="收到。")
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        done = _send(client, headers, "你好", "del-b")
        sessions = client.get("/api/chat/sessions", headers=headers).json()["sessions"]
        assert any(s["session_id"] == "del-b" and s["count"] == 2 for s in sessions)

        client.delete(f"/api/chat/message/{done['user_message_id']}", headers=headers)
        sessions = client.get("/api/chat/sessions", headers=headers).json()["sessions"]
        assert any(s["session_id"] == "del-b" and s["count"] == 1 for s in sessions)

        client.delete(f"/api/chat/message/{done['assistant_message_id']}", headers=headers)
        sessions = client.get("/api/chat/sessions", headers=headers).json()["sessions"]
        assert all(s["session_id"] != "del-b" for s in sessions)


def test_cannot_delete_another_users_message(monkeypatch):
    _fake_llm(monkeypatch, reply="嗯。")
    with TestClient(main_mod.app) as client:
        owner = auth_headers(client)
        other = auth_headers(client)
        done = _send(client, owner, "私密内容", "del-c")

        resp = client.delete(f"/api/chat/message/{done['user_message_id']}", headers=other)
        assert resp.status_code == 404
        msgs = client.get("/api/chat/history", headers=owner, params={"session_id": "del-c"}).json()["messages"]
        assert len(msgs) == 2
        # unauthenticated / bad ids are rejected
        assert client.delete(f"/api/chat/message/{done['user_message_id']}").status_code == 401
        assert client.delete("/api/chat/message/abc", headers=owner).status_code == 422
