"""Small helpers shared by the agent test modules."""
from __future__ import annotations

import asyncio
import uuid
from typing import Any

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.db import engine, get_or_create_user
from app.models import User
from app.tools import execute_tool


def auth_headers(client: TestClient, username: str | None = None) -> dict[str, str]:
    name = username or f"user_{uuid.uuid4().hex[:8]}"
    resp = client.post("/api/auth/token", json={"username": name})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['token']}"}


def new_user(prefix: str = "tool") -> int:
    """Create a fresh user directly in the DB and return its id."""
    name = f"{prefix}_{uuid.uuid4().hex[:8]}"
    with Session(engine) as session:
        return int(get_or_create_user(session, name).id)


def run_tool(session: Session, user_id: int, name: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
    return asyncio.run(execute_tool(session, user_id, name, args or {}))


def get_user(username: str) -> User:
    from sqlmodel import select

    with Session(engine) as session:
        user = session.exec(select(User).where(User.username == username)).first()
        assert user is not None
        return user


def parse_sse(body: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for block in body.split("\n\n"):
        data_line = next((line for line in block.splitlines() if line.startswith("data:")), None)
        if data_line:
            import json

            events.append(json.loads(data_line[5:].strip()))
    return events
