"""Anonymous client diagnostics endpoint used by the app to report reminder state."""
from __future__ import annotations

from fastapi.testclient import TestClient
from sqlmodel import Session, select

import app.main as main_mod
from app.db import engine
from app.models import ClientDiag


def test_client_diag_is_stored_and_bounded():
    main_mod._diag_hits.clear()
    with TestClient(main_mod.app) as client:
        payload = {
            "kind": "reminder",
            "payload": {"appVersion": "1.5.5", "android": 15, "scheduled": [{"id": "nightly", "at": 1766400000000}]},
        }
        resp = client.post("/api/diag/client", json=payload)
        assert resp.status_code == 200 and resp.json() == {"ok": True}
        with Session(engine) as session:
            rows = list(session.exec(select(ClientDiag).order_by(ClientDiag.id.desc()).limit(1)).all())
            assert rows and rows[0].kind == "reminder"
            assert "1.5.5" in rows[0].payload_json

        # payload must be a JSON object and is size-capped
        assert client.post("/api/diag/client", json={"kind": "reminder", "payload": [1, 2]}).status_code == 422
        huge = {"kind": "reminder", "payload": {"blob": "x" * 9000}}
        assert client.post("/api/diag/client", json=huge).status_code == 413
    main_mod._diag_hits.clear()
