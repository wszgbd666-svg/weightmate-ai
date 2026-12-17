"""API smoke tests (offline: LLM key is blanked so the agent takes its fallback path)."""
from __future__ import annotations

import os
import pathlib
import sys

TEST_DB = pathlib.Path(__file__).parent / "test_agent.db"
if TEST_DB.exists():
    TEST_DB.unlink()
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB.as_posix()}"
os.environ["LLM_API_KEY"] = ""
os.environ["VISION_API_KEY"] = ""
os.environ["VISION_MODEL"] = ""
os.environ["APP_SECRET"] = "test-secret"
os.environ["ALLOW_FREE_SIGNUP"] = "1"
os.environ["USER_PASSWORDS"] = ""

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


def _auth_headers(client: TestClient):
    resp = client.post("/api/auth/token", json={"username": "tester"})
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['token']}"}


def test_health():
    with TestClient(app) as client:
        data = client.get("/api/health").json()
        assert data["status"] == "ok"
        assert data["knowledge_chunks"] > 0


def test_auth_required():
    with TestClient(app) as client:
        assert client.get("/api/me").status_code == 401
        assert client.get("/api/logs/meals").status_code == 401


def test_token_and_me():
    with TestClient(app) as client:
        headers = _auth_headers(client)
        me = client.get("/api/me", headers=headers).json()
        assert me["username"] == "tester"


def test_meals_crud_and_validation():
    with TestClient(app) as client:
        headers = _auth_headers(client)
        # invalid body → 422 (Pydantic validation)
        bad = client.post("/api/logs/meals", headers=headers, json={"food_name": "", "kcal": -1})
        assert bad.status_code == 422

        created = client.post(
            "/api/logs/meals",
            headers=headers,
            json={"food_name": "鸡胸肉沙拉", "kcal": 420, "protein_g": 35},
        )
        assert created.status_code == 201
        meal_id = created.json()["id"]

        listed = client.get("/api/logs/meals", headers=headers).json()
        assert any(m["id"] == meal_id for m in listed)

        deleted = client.delete(f"/api/logs/meals/{meal_id}", headers=headers)
        assert deleted.status_code == 200
        assert client.delete(f"/api/logs/meals/{meal_id}", headers=headers).status_code == 404


def test_weight_create():
    with TestClient(app) as client:
        headers = _auth_headers(client)
        resp = client.post("/api/logs/weights", headers=headers, json={"weight_kg": 68.5})
        assert resp.status_code == 201
        assert resp.json()["weight_kg"] == 68.5
        assert client.post("/api/logs/weights", headers=headers, json={"weight_kg": 5}).status_code == 422


def test_knowledge_search():
    with TestClient(app) as client:
        # knowledge search is a protected endpoint (it was public before v1.1)
        assert client.get("/api/knowledge/search", params={"q": "八段锦"}).status_code == 401
        headers = _auth_headers(client)
        resp = client.get("/api/knowledge/search", params={"q": "八段锦 动作要点"}, headers=headers)
        assert resp.status_code == 200
        hits = resp.json()["hits"]
        assert hits and any("八段锦" in h["snippet"] or "八段锦" in h["source"] for h in hits)


def test_chat_validation_and_fallback_stream():
    with TestClient(app) as client:
        headers = _auth_headers(client)
        assert client.post("/api/chat", headers=headers, json={"message": ""}).status_code == 422

        with client.stream(
            "POST", "/api/chat/stream", headers=headers, json={"message": "今天吃了多少？"}
        ) as resp:
            assert resp.status_code == 200
            body = "".join(resp.iter_text())
        assert "event: delta" in body
        assert "event: done" in body


def test_vision_food_requires_configuration():
    with TestClient(app) as client:
        headers = _auth_headers(client)
        files = {"file": ("food.jpg", b"\xff\xd8\xff\xe0" + b"0" * 64, "image/jpeg")}
        resp = client.post("/api/vision/food", headers=headers, files=files)
        assert resp.status_code == 503
