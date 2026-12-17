"""HMAC-signed bearer tokens and confirmation tokens (no external JWT dependency)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Any

from fastapi import Depends, Header, HTTPException
from sqlmodel import Session

from .config import settings
from .db import get_or_create_user, get_session
from .models import User


def _b64encode(data: dict[str, Any]) -> str:
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64decode(data: str) -> dict[str, Any] | None:
    try:
        padded = data + "=" * (-len(data) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except (ValueError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _mac(data: str, domain: str = "") -> str:
    return hmac.new(
        settings.app_secret.encode("utf-8"),
        f"{domain}{data}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]


def issue_token(username: str) -> str:
    payload = {"u": username, "exp": int(time.time()) + settings.token_ttl_seconds}
    data = _b64encode(payload)
    return f"{data}.{_mac(data)}"


def verify_token(token: str) -> str | None:
    if "." not in token:
        return None
    data, _, signature = token.rpartition(".")
    if not hmac.compare_digest(signature, _mac(data)):
        return None
    payload = _b64decode(data)
    if not payload:
        return None
    if int(payload.get("exp", 0)) < time.time():
        return None
    username = payload.get("u")
    return str(username) if username else None


def issue_confirm_token(payload: dict[str, Any], ttl_seconds: int = 300) -> str:
    """Sign a pending write action so it can run only after the user approves."""
    body = dict(payload)
    body["exp"] = int(time.time()) + ttl_seconds
    body["typ"] = "confirm"
    data = _b64encode(body)
    return f"c.{data}.{_mac(data, 'confirm:')}"


def verify_confirm_token(token: str) -> dict[str, Any] | None:
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != "c":
        return None
    _, data, signature = parts
    if not hmac.compare_digest(signature, _mac(data, "confirm:")):
        return None
    payload = _b64decode(data)
    if not payload or payload.get("typ") != "confirm":
        return None
    if int(payload.get("exp", 0)) < time.time():
        return None
    return payload


def parse_user_passwords(raw: str) -> dict[str, str]:
    """Accepts JSON `{"alice": "pwd"}` or `alice=pwd,bob=pwd2`; malformed entries are ignored."""
    raw = (raw or "").strip()
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        if isinstance(data, dict):
            return {
                str(key).strip().lower(): str(value).strip()
                for key, value in data.items()
                if str(key).strip() and str(value).strip()
            }
    except (ValueError, TypeError):
        pass
    out: dict[str, str] = {}
    for pair in raw.split(","):
        if "=" in pair:
            key, _, value = pair.partition("=")
            if key.strip() and value.strip():
                out[key.strip().lower()] = value.strip()
    return out


def current_user(
    authorization: str | None = Header(default=None, description="Bearer <token>"),
    session: Session = Depends(get_session),
) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="缺少 Bearer token")
    username = verify_token(authorization.split(" ", 1)[1].strip())
    if not username:
        raise HTTPException(status_code=401, detail="token 无效或已过期")
    return get_or_create_user(session, username)

# ---------------------------------------------------------------------------
# 账号密码（注册 / 登录）
# ---------------------------------------------------------------------------

_PBKDF2_ITERATIONS = 120_000
_PBKDF2_SCHEME = "pbkdf2_sha256"


def hash_password(password: str, *, iterations: int = _PBKDF2_ITERATIONS) -> str:
    """Salted PBKDF2-SHA256; stdlib only, safe to keep in SQLite."""
    salt = os.urandom(16).hex()
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), iterations).hex()
    return f"{_PBKDF2_SCHEME}${iterations}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    if not stored or not stored.startswith(f"{_PBKDF2_SCHEME}$"):
        return False
    try:
        _, iters_raw, salt, expected = stored.split("$", 3)
        iterations = int(iters_raw)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), iterations).hex()
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest, expected)
