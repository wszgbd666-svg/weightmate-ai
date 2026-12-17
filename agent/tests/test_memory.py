"""Server-side memory: sessions, per-user isolation, context block, memories CRUD."""
from __future__ import annotations

from fastapi.testclient import TestClient
from sqlmodel import Session

import app.agent as agent_mod
import app.main as main_mod
from app.db import engine, get_or_create_user
from app.memory import build_messages, context_block, load_history, save_turn
from helpers import auth_headers, new_user, parse_sse


def _fake_llm(monkeypatch, reply: str = "好的。"):
    async def fake_chat_once(messages, tools=None, **kwargs):
        return {"role": "assistant", "content": "", "tool_calls": []}

    async def fake_chat_stream(messages, **kwargs):
        yield reply

    monkeypatch.setattr(agent_mod, "chat_once", fake_chat_once)
    monkeypatch.setattr(agent_mod, "chat_stream", fake_chat_stream)


def test_server_history_is_persisted_loaded_and_isolated():
    uid_a = new_user("mem_a")
    uid_b = new_user("mem_b")
    with Session(engine) as session:
        user_a = session.get(__import__("app.models", fromlist=["User"]).User, uid_a)
        save_turn(session, uid_a, "s1", "我喜欢跑步", "太好了，跑步是不错的习惯。")
        save_turn(session, uid_a, "s2", "另一个会话", "好的。")
        hist = load_history(session, uid_a, "s1")
        assert [h["role"] for h in hist] == ["user", "assistant"]
        assert hist[0]["content"] == "我喜欢跑步"
        assert load_history(session, uid_b, "s1") == []
        assert len(load_history(session, uid_a, "s2")) == 2
        # messages built for the model include server history and ignore stale client history
        messages = build_messages(
            session, user_a, "那我今天跑多久？", [{"role": "user", "content": "客户端旧历史"}], "s1", "SYS"
        )
        joined = "\n".join(m["content"] for m in messages)
        assert "SYS" in messages[0]["content"] and "我喜欢跑步" in joined
        assert "客户端旧历史" not in joined
        assert messages[-1] == {"role": "user", "content": "那我今天跑多久？"}


def test_client_history_is_used_only_when_server_has_none():
    uid = new_user("mem_client")
    with Session(engine) as session:
        user = session.get(__import__("app.models", fromlist=["User"]).User, uid)
        messages = build_messages(
            session, user, "继续", [{"role": "user", "content": "上一句"}, {"role": "assistant", "content": "上一答"}], "fresh", "SYS"
        )
        roles = [m["role"] for m in messages]
        assert roles == ["system", "user", "assistant", "user"]
        assert messages[1]["content"] == "上一句"


def test_chat_api_keeps_session_history_across_requests(monkeypatch):
    _fake_llm(monkeypatch, reply="记下了。")
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        for text in ("第一句", "第二句"):
            with client.stream("POST", "/api/chat/stream", headers=headers, json={"message": text, "session_id": "alpha"}) as resp:
                assert resp.status_code == 200
                list(resp.iter_text())
        history = client.get("/api/chat/history", headers=headers, params={"session_id": "alpha"}).json()
        assert [m["content"] for m in history["messages"]] == ["第一句", "记下了。", "第二句", "记下了。"]
        # another session is empty; another user sees nothing
        assert client.get("/api/chat/history", headers=headers, params={"session_id": "beta"}).json()["messages"] == []
        other = auth_headers(client)
        assert client.get("/api/chat/history", headers=other, params={"session_id": "alpha"}).json()["messages"] == []
        deleted = client.delete("/api/chat/history", headers=headers, params={"session_id": "alpha"})
        assert deleted.json()["deleted"] == 4
        assert client.get("/api/chat/history", headers=headers, params={"session_id": "alpha"}).json()["messages"] == []
        # invalid session id is rejected by validation
        assert client.post("/api/chat", headers=headers, json={"message": "x", "session_id": "bad id!"}).status_code == 422


def test_context_block_uses_real_profile_and_memories_only(monkeypatch):
    _fake_llm(monkeypatch, reply="好的。")
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client, "mem_ctx_user")
        assert client.put("/api/profile", headers=headers, json={"sex": "female", "age": 28, "height_cm": 163}).status_code == 200
        created = client.post("/api/memories", headers=headers, json={"kind": "restriction", "content": "乳糖不耐受，不喝牛奶"})
        assert created.status_code == 201
        with Session(engine) as session:
            user = get_or_create_user(session, "mem_ctx_user")
            block = context_block(session, user)
        assert "性别 女" in block and "年龄 28" in block and "乳糖不耐受" in block
        with Session(engine) as session:
            stranger = get_or_create_user(session, "mem_ctx_stranger")
            stranger_block = context_block(session, stranger)
        assert "乳糖不耐受" not in stranger_block and "年龄 28" not in stranger_block


def test_memories_endpoint_crud_and_isolation():
    with TestClient(main_mod.app) as client:
        headers = auth_headers(client)
        other = auth_headers(client)
        row = client.post("/api/memories", headers=headers, json={"kind": "goal", "content": "每周练三次八段锦"}).json()
        assert row["source"] == "user_explicit"
        # duplicate content returns the same row
        again = client.post("/api/memories", headers=headers, json={"kind": "goal", "content": "每周练三次八段锦"}).json()
        assert again["id"] == row["id"]
        assert len(client.get("/api/memories", headers=headers).json()) == 1
        assert client.get("/api/memories", headers=other).json() == []
        assert client.delete(f"/api/memories/{row['id']}", headers=other).status_code == 404
        assert client.delete(f"/api/memories/{row['id']}", headers=headers).status_code == 200
        assert client.get("/api/memories", headers=headers).json() == []
        assert client.post("/api/memories", headers=headers, json={"kind": "bad", "content": "xx"}).status_code == 422
