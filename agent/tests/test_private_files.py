"""Per-user private documents: upload, isolation, parsing, search tool, prompt context."""
from __future__ import annotations

import asyncio
import io
import sys
import types
import uuid
import zipfile

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

import app.agent as agent_mod
import app.main as main_mod
from app.db import engine
from app.memory import context_block
from app.models import User
from app.private_docs import (
    MAX_FILE_BYTES,
    PrivateDocError,
    chunk_text,
    extract_text,
    query_terms,
    search_chunks,
)
from app.tools import TOOL_SCHEMAS
from helpers import auth_headers, new_user, run_tool


REHAB_TEXT = """术后康复计划（膝关节镜）
第 1-2 周：冷敷每次 15 分钟，踝泵练习每天 3 组，每组 20 次；避免深蹲和上下楼。
第 3-4 周：在无痛范围内练习直腿抬高，每天 2 组；步行 10 分钟，每日两次。
注意事项：如出现明显肿胀、发热或伤口渗液，暂停训练并联系主诊医生。
"""


def _client() -> TestClient:
    return TestClient(main_mod.app)


def _upload(client: TestClient, headers: dict, filename: str, data: bytes, mime: str, **form):
    payload = {"title": "", "kind": "auto"}
    payload.update(form)
    return client.post("/api/files", headers=headers, data=payload, files={"file": (filename, data, mime)})


def _minimal_docx(text: str) -> bytes:
    buf = io.BytesIO()
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"
        "</w:body></w:document>"
    )
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/document.xml", xml)
    return buf.getvalue()


def test_files_require_login():
    with _client() as client:
        assert client.get("/api/files").status_code == 401
        assert _upload(client, {}, "a.txt", b"hello world", "text/plain").status_code == 401
        assert client.get("/api/files/1").status_code == 401
        assert client.delete("/api/files/1").status_code == 401


def test_upload_parse_preview_delete_and_isolation():
    with _client() as client:
        h_a = auth_headers(client)
        h_b = auth_headers(client)

        # upload a text rehab plan, auto-infer kind + title
        r = _upload(client, h_a, "膝关节镜术后康复计划.md", REHAB_TEXT.encode("utf-8"), "text/markdown")
        assert r.status_code == 201, r.text
        f = r.json()["file"]
        assert f["kind"] == "rehab" and "术后康复" in f["kind_label"]
        assert "膝关节镜术后康复计划" in f["title"]
        assert f["text_chars"] > 50 and f["chunks_count"] >= 1 and f["size_bytes"] > 0
        doc_id = f["id"]

        # owner sees it; other user sees nothing
        mine = client.get("/api/files", headers=h_a).json()
        assert [x["id"] for x in mine["files"]] == [doc_id] and mine["max"] >= 10
        assert client.get("/api/files", headers=h_b).json()["files"] == []

        # owner can preview full text; other user gets 404 (no existence leak)
        detail = client.get(f"/api/files/{doc_id}", headers=h_a)
        assert detail.status_code == 200 and "踝泵练习" in detail.json()["text"]
        assert client.get(f"/api/files/{doc_id}", headers=h_b).status_code == 404
        assert client.delete(f"/api/files/{doc_id}", headers=h_b).status_code == 404

        # a second upload for B does not affect A
        rb = _upload(
            client, h_b, "report.txt", "2026 体检报告\n空腹血糖 6.8 mmol/L，甘油三酯 2.1 mmol/L".encode("utf-8"), "text/plain",
            title="年度体检报告", kind="auto",
        )
        assert rb.status_code == 201 and rb.json()["file"]["kind"] == "report"
        assert len(client.get("/api/files", headers=h_a).json()["files"]) == 1
        assert len(client.get("/api/files", headers=h_b).json()["files"]) == 1

        # delete only works for the owner
        assert client.delete(f"/api/files/{doc_id}", headers=h_a).status_code == 200
        assert client.get(f"/api/files/{doc_id}", headers=h_a).status_code == 404
        assert client.delete(f"/api/files/{doc_id}", headers=h_a).status_code == 404


def test_upload_validation_errors():
    with _client() as client:
        h = auth_headers(client)
        # unsupported type
        bad = _upload(client, h, "run.exe", b"MZ....", "application/octet-stream")
        assert bad.status_code == 415
        # empty
        empty = _upload(client, h, "empty.txt", b"", "text/plain")
        assert empty.status_code == 400
        # too little text
        short = _upload(client, h, "short.txt", b"hi", "text/plain")
        assert short.status_code == 422
        # invalid explicit kind
        assert _upload(client, h, "a.txt", REHAB_TEXT.encode("utf-8"), "text/plain", kind="weird").status_code == 422
        # explicit kind + title override auto detection
        ok = _upload(client, h, "misc.md", REHAB_TEXT.encode("utf-8"), "text/markdown", kind="plan", title="我的训练安排")
        assert ok.status_code == 201
        assert ok.json()["file"]["kind"] == "plan" and ok.json()["file"]["title"] == "我的训练安排"


def test_docx_and_image_upload(monkeypatch):
    async def fake_ocr(data: bytes, ext: str) -> str:
        assert ext == "png" and data.startswith(bytes([0x89]) + b"PNG")
        return "体检报告\n血红蛋白 132 g/L\n总胆固醇 5.4 mmol/L"

    monkeypatch.setattr("app.private_docs._ocr_image", fake_ocr)
    with _client() as client:
        h = auth_headers(client)
        docx = _upload(
            client, h, "康复指导.docx", _minimal_docx("术后第 1 周：休息与踝泵；第 2 周：逐步负重。"), "application/octet-stream"
        )
        assert docx.status_code == 201, docx.text
        body = docx.json()["file"]
        assert body["kind"] == "rehab"
        text = client.get(f"/api/files/{body['id']}", headers=h).json()["text"]
        assert "踝泵" in text and "逐步负重" in text

        png = _upload(client, h, "体检单.png", b"\x89PNG\r\n\x1a\nfake", "image/png")
        assert png.status_code == 201
        img = png.json()["file"]
        assert img["kind"] == "report"
        preview = client.get(f"/api/files/{img['id']}", headers=h).json()["text"]
        assert "mmol/L" in preview


def test_pdf_extraction_wiring(monkeypatch):
    class FakePage:
        def __init__(self, text):
            self._text = text

        def extract_text(self):
            return self._text

    class FakeReader:
        is_encrypted = False

        def __init__(self, stream):
            self.pages = [FakePage("体检报告：谷丙转氨酶 58 U/L"), FakePage("建议复查肝功能")]

    fake = types.ModuleType("pypdf")
    fake.PdfReader = FakeReader
    monkeypatch.setitem(sys.modules, "pypdf", fake)
    result = asyncio.run(extract_text("report.pdf", "application/pdf", b"%PDF-1.4 fake"))
    assert result.text == "体检报告：谷丙转氨酶 58 U/L\n建议复查肝功能"
    assert result.kind == "report"


def test_extract_limits_and_truncation():
    with pytest.raises(PrivateDocError) as exc:
        asyncio.run(extract_text("big.txt", "text/plain", b"a" * (MAX_FILE_BYTES + 1)))
    assert exc.value.code == "too_large" and exc.value.status == 413

    assert len(chunk_text("膝关节康复" * 200)) >= 2
    terms = query_terms("术后康复 next step")
    assert "康复" in terms and "next" in terms
    hits = search_chunks(["术后第 1 周休息", "饮食建议多吃蔬菜"], "术后康复第几周", k=2)
    assert hits and "术后" in hits[0]["text"]


def test_search_tool_is_scoped_and_injected_into_context():
    with _client() as client:
        h_a = auth_headers(client)
        h_b = auth_headers(client)
        up = _upload(
            client, h_a, "rehab.md", REHAB_TEXT.encode("utf-8"), "text/markdown", title="膝关节镜术后康复计划"
        )
        assert up.status_code == 201
        doc_id = up.json()["file"]["id"]
        # resolve user ids from token /api/me
        me_a = client.get("/api/me", headers=h_a).json()["id"]
        me_b = client.get("/api/me", headers=h_b).json()["id"]

    with Session(engine) as session:
        user_a = session.get(User, me_a)
        user_b = session.get(User, me_b)
        assert user_a and user_b

        block = context_block(session, user_a)
        assert "膝关节镜术后康复计划" in block and "search_my_documents" in block
        assert "膝关节镜术后康复计划" not in context_block(session, user_b)

        res_a = run_tool(session, me_a, "search_my_documents", {"query": "手术后康复接下来几步怎么做"})
        assert res_a["ok"] is True and res_a["total_docs"] == 1
        assert res_a["hits"] and res_a["hits"][0]["title"] == "膝关节镜术后康复计划"
        assert "踝泵" in res_a["hits"][0]["text"] or "直腿抬高" in res_a["hits"][0]["text"]
        assert res_a.get("safety")

        res_b = run_tool(session, me_b, "search_my_documents", {"query": "手术后康复接下来几步"})
        assert res_b["ok"] is True and res_b["hits"] == [] and res_b["total_docs"] == 0
        assert "上传" in res_b.get("note", "")

    names = {s["function"]["name"] for s in TOOL_SCHEMAS}
    assert "search_my_documents" in names
    assert "search_my_documents" in agent_mod.SYSTEM_PROMPT
