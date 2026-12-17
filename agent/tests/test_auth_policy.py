"""Token issuance policy: demo stays password-less, other users need credentials."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.main as main_mod
from app.security import parse_user_passwords


def test_parse_user_passwords_accepts_json_and_pairs():
    assert parse_user_passwords('{"Alice": "p1"}') == {"alice": "p1"}
    assert parse_user_passwords("bob=p2, carol = p3") == {"bob": "p2", "carol": "p3"}
    assert parse_user_passwords("") == {} and parse_user_passwords("nonsense") == {}


def test_demo_is_passwordless_but_other_usernames_are_refused(monkeypatch):
    monkeypatch.setattr(main_mod.settings, "allow_free_signup", False)
    monkeypatch.setattr(main_mod.settings, "user_passwords", "")
    with TestClient(main_mod.app) as client:
        demo = client.post("/api/auth/token", json={"username": "demo"})
        assert demo.status_code == 200 and demo.json()["token"]
        me = client.get("/api/me", headers={"Authorization": f"Bearer {demo.json()['token']}"})
        assert me.status_code == 200 and me.json()["username"] == "demo"
        stranger = client.post("/api/auth/token", json={"username": "someone_new"})
        assert stranger.status_code == 403
        assert "demo" in stranger.json()["detail"]
        # malformed usernames are rejected by validation
        assert client.post("/api/auth/token", json={"username": "bad name!"}).status_code == 422
        assert client.post("/api/auth/token", json={"username": "a"}).status_code == 422


def test_configured_users_need_the_right_password(monkeypatch):
    monkeypatch.setattr(main_mod.settings, "allow_free_signup", False)
    monkeypatch.setattr(main_mod.settings, "user_passwords", '{"alice": "s3cret-pw"}')
    with TestClient(main_mod.app) as client:
        assert client.post("/api/auth/token", json={"username": "alice"}).status_code == 401
        assert client.post("/api/auth/token", json={"username": "alice", "password": "wrong"}).status_code == 401
        ok = client.post("/api/auth/token", json={"username": "alice", "password": "s3cret-pw"})
        assert ok.status_code == 200
        # uppercase input is normalised and still matches the configured lowercase key
        ok_upper = client.post("/api/auth/token", json={"username": "Alice", "password": "s3cret-pw"})
        assert ok_upper.status_code == 200
        # demo remains password-less regardless of the password table
        assert client.post("/api/auth/token", json={"username": "demo"}).status_code == 200
        # an unconfigured username is still refused
        assert client.post("/api/auth/token", json={"username": "bob", "password": "whatever"}).status_code == 403


def test_free_signup_flag_restores_open_behaviour_for_tests(monkeypatch):
    monkeypatch.setattr(main_mod.settings, "allow_free_signup", True)
    monkeypatch.setattr(main_mod.settings, "user_passwords", "")
    with TestClient(main_mod.app) as client:
        assert client.post("/api/auth/token", json={"username": "open_tester"}).status_code == 200
