"""Specification / TDD documents exposed for the web viewer."""
from __future__ import annotations

from fastapi.testclient import TestClient

import app.main as main_mod


EXPECTED_SLUGS = {
    "01-spec",
    "02-design",
    "03-tasks",
    "04-product-analysis",
    "05-accounts-sync-dashboard",
    "06-tdd",
    "07-rubric-selfcheck",
    "08-voice-asr-reminders",
    "demo-2min-script",
    "ppt-outline",
    "09-docs-viewer",
    "10-private-files",
}


def test_docs_list_is_public_and_complete():
    with TestClient(main_mod.app) as client:
        resp = client.get("/api/docs")
        assert resp.status_code == 200
        docs = resp.json()["docs"]
        slugs = {d["slug"] for d in docs}
        assert EXPECTED_SLUGS <= slugs
        by_slug = {d["slug"]: d for d in docs}
        for d in docs:
            assert d["title"] and d["group"] and d["bytes"] > 100
            assert d["updated_at"]
        assert by_slug["06-tdd"]["group"] == "TDD"
        assert "TDD" in by_slug["06-tdd"]["title"]
        assert by_slug["01-spec"]["group"] == "SDD"


def test_every_catalog_doc_can_be_fetched_with_markdown():
    with TestClient(main_mod.app) as client:
        docs = client.get("/api/docs").json()["docs"]
        assert docs
        for meta in docs:
            resp = client.get(f"/api/docs/{meta['slug']}")
            assert resp.status_code == 200, meta["slug"]
            body = resp.json()
            assert body["slug"] == meta["slug"]
            assert body["title"] == meta["title"]
            assert isinstance(body["markdown"], str) and len(body["markdown"]) > 100
            assert body["markdown"].lstrip().startswith("#")


def test_tdd_doc_content_and_unknown_slug():
    with TestClient(main_mod.app) as client:
        r = client.get("/api/docs/06-tdd")
        assert r.status_code == 200
        md = r.json()["markdown"]
        assert "TDD" in md and "红 → 绿" in md
        assert "06-tdd.md" in md or "测试分层" in md

        assert client.get("/api/docs/does-not-exist").status_code == 404
        # path-traversal style input never resolves to a file
        for bad in ("..%2F..%2Fapp%2Fmain.py", "..%2F..%2F.env", "01-spec%2F..%2F..%2Fetc%2Fpasswd"):
            assert client.get(f"/api/docs/{bad}").status_code in (404, 422)


def test_docs_dir_missing_returns_empty_list_and_404(monkeypatch):
    monkeypatch.setattr(main_mod, "_docs_dir", lambda: None)
    with TestClient(main_mod.app) as client:
        assert client.get("/api/docs").json() == {"docs": []}
        assert client.get("/api/docs/06-tdd").status_code == 404
