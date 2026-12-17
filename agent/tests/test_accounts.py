"""Self-service accounts: register / login, password hashing, per-user isolation."""
from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from sqlmodel import Session, select

import app.main as main_mod
from app.db import engine
from app.models import MealLog, User


def _client():
    return TestClient(main_mod.app)


def test_register_login_and_hashed_password():
    name = f"acct_{uuid.uuid4().hex[:8]}"
    with _client() as client:
        reg = client.post("/api/auth/register", json={"username": name, "password": "s3cret-pw", "display_name": "小明"})
        assert reg.status_code == 201, reg.text
        body = reg.json()
        assert body["username"] == name and body["display_name"] == "小明" and body["token"]

        me = client.get("/api/me", headers={"Authorization": f"Bearer {body['token']}"})
        assert me.status_code == 200
        assert me.json()["username"] == name and me.json()["has_password"] is True and me.json()["is_demo"] is False

        # duplicate username is refused
        dup = client.post("/api/auth/register", json={"username": name, "password": "another-pw"})
        assert dup.status_code == 409

        # login works only with the right password
        bad = client.post("/api/auth/login", json={"username": name, "password": "wrong-pw"})
        assert bad.status_code == 401
        ok = client.post("/api/auth/login", json={"username": name.upper(), "password": "s3cret-pw"})
        assert ok.status_code == 200 and ok.json()["username"] == name

        # the legacy device flow also accepts the registered password
        dev_bad = client.post("/api/auth/token", json={"username": name, "password": "wrong"})
        assert dev_bad.status_code == 401
        dev_ok = client.post("/api/auth/token", json={"username": name, "password": "s3cret-pw"})
        assert dev_ok.status_code == 200

    with Session(engine) as session:
        user = session.exec(select(User).where(User.username == name)).first()
        assert user is not None
        assert user.password_hash.startswith("pbkdf2_sha256$")
        assert "s3cret-pw" not in user.password_hash


def test_register_validation():
    with _client() as client:
        assert client.post("/api/auth/register", json={"username": "ab", "password": "123456"}).status_code == 422
        assert client.post("/api/auth/register", json={"username": "bad name!", "password": "123456"}).status_code == 422
        assert client.post("/api/auth/register", json={"username": "okname", "password": "123"}).status_code == 422
        assert client.post("/api/auth/login", json={"username": "nobody_here", "password": "whatever"}).status_code == 401
        # demo has no password so password login is refused (use guest flow instead)
        assert client.post("/api/auth/login", json={"username": "demo", "password": "whatever"}).status_code == 401


def test_accounts_are_isolated():
    a = f"iso_a_{uuid.uuid4().hex[:6]}"
    b = f"iso_b_{uuid.uuid4().hex[:6]}"
    with _client() as client:
        tok_a = client.post("/api/auth/register", json={"username": a, "password": "password-a"}).json()["token"]
        tok_b = client.post("/api/auth/register", json={"username": b, "password": "password-b"}).json()["token"]
        ha = {"Authorization": f"Bearer {tok_a}"}
        hb = {"Authorization": f"Bearer {tok_b}"}

        created = client.post(
            "/api/logs/meals",
            headers=ha,
            json={"food_name": "鸡胸肉沙拉", "kcal": 320, "protein_g": 31, "meal_type": "lunch", "source": "web"},
        )
        assert created.status_code == 201
        meal_id = created.json()["id"]

        assert client.post("/api/logs/weights", headers=ha, json={"weight_kg": 68.5}).status_code == 201

        # A sees its own records; B sees none and cannot delete A's meal
        a_summary = client.get("/api/summary/today", headers=ha).json()
        assert a_summary["kcal"] == 320 and a_summary["meals"] == 1 and a_summary["latest_weight_kg"] == 68.5
        b_summary = client.get("/api/summary/today", headers=hb).json()
        assert b_summary["kcal"] == 0 and b_summary["meals"] == 0 and b_summary["latest_weight_kg"] is None
        assert client.delete(f"/api/logs/meals/{meal_id}", headers=hb).status_code == 404
        assert client.delete(f"/api/logs/meals/{meal_id}", headers=ha).status_code == 200
        assert client.get("/api/summary/today", headers=ha).json()["meals"] == 0

def test_email_account_register_and_login():
    email = f"user_{uuid.uuid4().hex[:6]}@example.com"
    with _client() as client:
        reg = client.post("/api/auth/register", json={"username": email, "password": "mail-pass-1", "display_name": "邮箱用户"})
        assert reg.status_code == 201, reg.text
        assert reg.json()["username"] == email
        # stored lower-case, login works with upper-case input
        ok = client.post("/api/auth/login", json={"username": email.upper(), "password": "mail-pass-1"})
        assert ok.status_code == 200 and ok.json()["username"] == email
        # device flow also accepts the email + password
        dev = client.post("/api/auth/token", json={"username": email, "password": "mail-pass-1"})
        assert dev.status_code == 200
        # wrong password / malformed email
        assert client.post("/api/auth/login", json={"username": email, "password": "nope-nope"}).status_code == 401
        assert client.post("/api/auth/register", json={"username": "not-an-email@", "password": "mail-pass-1"}).status_code == 422
        assert client.post("/api/auth/register", json={"username": "plain@example.com", "password": "123"}).status_code == 422
