"""Test bootstrap: point the app at a throwaway DB with no model keys before any import."""
from __future__ import annotations

import os
import pathlib
import sys

import pytest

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
os.environ["SEARXNG_URL"] = ""

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))


@pytest.fixture(scope="session", autouse=True)
def _init_db_once():
    from app.db import init_db

    init_db()
    yield
