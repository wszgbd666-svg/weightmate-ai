"""Minimal HMAC-signed bearer tokens (no external JWT dependency)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time

from fastapi import Depends, Header, HTTPException
from sqlmodel import Session

from .config import settings
from .db import get_or_create_user, get_session
from .models import User


def _sign(data: str) -> str:
    return hmac.new(settings.app_secret.encode("utf-8"), data.encode("utf-8"), hashlib.sha256).hexdigest()[:32]


def issue_token(username: str) -> str:
    payload = {"u": username, "exp": int(time.time()) + settings.token_ttl_seconds}
    data = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii").rstrip("=")
    return f"{data}.{_sign(data)}"


def verify_token(token: str) -> str | None:
    if "." not in token:
        return None
    data, _, signature = token.rpartition(".")
    if not hmac.compare_digest(signature, _sign(data)):
        return None
    try:
        padded = data + "=" * (-len(data) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except (ValueError, json.JSONDecodeError):
        return None
    if int(payload.get("exp", 0)) < time.time():
        return None
    username = payload.get("u")
    return str(username) if username else None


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
