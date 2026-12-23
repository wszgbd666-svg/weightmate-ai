"""Per-user private health documents: extract text, chunk, search, list.

Stored in `user_documents`; never served as public static files. Every helper
takes user_id and filters by it so accounts are fully isolated.
"""
from __future__ import annotations

import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from typing import Any
from xml.etree import ElementTree as ET

from sqlmodel import Session, func, select

from .models import UserDocument, now

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_TEXT_CHARS = 120_000
MAX_CHUNKS_PER_DOC = 160
MAX_DOCS_PER_USER = 20
CHUNK_SIZE = 420
CHUNK_OVERLAP = 60

TEXT_EXTS = {"txt", "md", "markdown", "csv", "json"}
IMAGE_EXTS = {"jpg", "jpeg", "png", "webp"}
ALLOWED_EXTS = TEXT_EXTS | IMAGE_EXTS | {"pdf", "docx"}

KIND_LABELS = {
    "report": "体检 / 医疗报告",
    "rehab": "术后康复",
    "diet": "饮食方案",
    "plan": "训练计划",
    "other": "其他资料",
}
VALID_KINDS = set(KIND_LABELS)

MIME_BY_EXT = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain",
    "md": "text/markdown",
    "csv": "text/csv",
    "json": "application/json",
}


class PrivateDocError(Exception):
    """User-facing extraction/validation failure with an HTTP status hint."""

    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


@dataclass
class Extracted:
    text: str
    kind: str = "other"
    warnings: list[str] = field(default_factory=list)


def _clean_text(text: str) -> str:
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = text.strip()
    if len(text) > MAX_TEXT_CHARS:
        text = text[:MAX_TEXT_CHARS].rstrip() + "\n\n（资料较长，后续内容已截断）"
    return text


def _decode_text(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "gb18030"):
        try:
            return data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return data.decode("utf-8", "ignore")


def _extract_pdf(data: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError as exc:  # pragma: no cover - deployment guard
        raise PrivateDocError(
            "pdf_unavailable", "服务器缺少 PDF 解析组件，请上传 Word / 文本 / 图片版本", 503
        ) from exc
    try:
        reader = PdfReader(io.BytesIO(data))
        if getattr(reader, "is_encrypted", False):
            try:
                reader.decrypt("")
            except Exception as exc:  # noqa: BLE001
                raise PrivateDocError("unreadable", "该 PDF 已加密，请导出未加密版本后再上传", 422) from exc
        pages = []
        for page in list(reader.pages)[:80]:
            pages.append(page.extract_text() or "")
        return "\n".join(pages)
    except PrivateDocError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise PrivateDocError("unreadable", "PDF 解析失败，请确认文件未损坏或换用文字版", 422) from exc


def _extract_docx(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            xml = zf.read("word/document.xml")
    except Exception as exc:  # noqa: BLE001
        raise PrivateDocError("unreadable", "Word 文档解析失败，请确认是 .docx 格式", 422) from exc
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise PrivateDocError("unreadable", "Word 文档内容损坏，无法解析", 422) from exc
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    paragraphs: list[str] = []
    for para in root.iter(f"{ns}p"):
        line = "".join(t.text or "" for t in para.iter(f"{ns}t")).strip()
        if line:
            paragraphs.append(line)
    return "\n".join(paragraphs)


async def _ocr_image(data: bytes, ext: str) -> str:
    from .vision import VisionError, ocr_image

    mime = MIME_BY_EXT.get(ext, "image/jpeg")
    import base64

    try:
        return await ocr_image(base64.b64encode(data).decode("ascii"), mime)
    except VisionError as exc:
        msg = str(exc)
        if "未配置" in msg:
            raise PrivateDocError(
                "vision_unavailable", "服务器未配置视觉模型，暂时无法识别图片资料，请上传 PDF / Word / 文本", 503
            ) from exc
        raise PrivateDocError("ocr_failed", f"图片文字识别失败：{msg}", 502) from exc


def infer_kind(filename: str, title: str, text: str) -> str:
    """Best-effort category from the filename/title and leading text."""
    head = f"{filename} {title} {text[:600]}".lower()
    rules = [
        ("rehab", ("术后", "手术", "康复", "出院", "拆线", "关节镜", "恢复训练", "康复计划")),
        ("report", ("体检", "化验", "检验", "血常规", "生化", "指标", "检查报告", "影像", "彩超", "ct", "b超")),
        ("diet", ("饮食", "食谱", "营养", "餐单", "膳食")),
        ("plan", ("训练计划", "运动处方", "锻炼计划", "健身计划", "运动方案")),
    ]
    for kind, words in rules:
        if any(w in head for w in words):
            return kind
    return "other"


async def extract_text(filename: str, content_type: str | None, data: bytes) -> Extracted:
    """Extract plain text from txt/md/csv/json, pdf, docx or an image (OCR)."""
    if not data:
        raise PrivateDocError("empty", "文件为空", 400)
    if len(data) > MAX_FILE_BYTES:
        raise PrivateDocError("too_large", "文件超过 10MB 限制，请压缩或分拆后再上传", 413)
    name = (filename or "").strip()
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if not ext:
        mime = (content_type or "").split(";", 1)[0].strip().lower()
        ext = next((e for e, m in MIME_BY_EXT.items() if m == mime), "")
    if ext not in ALLOWED_EXTS:
        raise PrivateDocError(
            "unsupported",
            "暂不支持该文件类型；请上传 PDF、Word(.docx)、图片(jpg/png/webp)、txt、md、csv 或 json",
            415,
        )

    if ext in TEXT_EXTS:
        text = _decode_text(data)
    elif ext == "pdf":
        text = _extract_pdf(data)
    elif ext == "docx":
        text = _extract_docx(data)
    else:
        text = await _ocr_image(data, ext)

    text = _clean_text(text)
    if len(text) < 8:
        hint = "（PDF 可能是扫描件，可改为上传页面图片做文字识别）" if ext == "pdf" else ""
        raise PrivateDocError("unreadable", f"未能从文件中提取到有效文字{hint}", 422)
    return Extracted(text=text, kind=infer_kind(name, "", text))


def chunk_text(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """Splits text into overlapping chunks, preferring newline boundaries."""
    text = (text or "").strip()
    if not text:
        return []
    chunks: list[str] = []
    start, n = 0, len(text)
    while start < n and len(chunks) < MAX_CHUNKS_PER_DOC:
        end = min(n, start + size)
        if end < n:
            nl = text.rfind("\n", start + int(size * 0.55), min(n, end + 120))
            if nl > start:
                end = nl
        piece = text[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= n:
            break
        start = max(end - overlap, start + 1)
    return chunks


_ASCII_RE = re.compile(r"[a-z0-9_]{2,}")
_CJK_RE = re.compile(r"[\u4e00-\u9fff]+")


def query_terms(query: str) -> list[str]:
    q = (query or "").lower()
    terms: set[str] = set(_ASCII_RE.findall(q))
    for run in _CJK_RE.findall(q):
        if len(run) <= 2:
            terms.add(run)
        else:
            for i in range(len(run) - 1):
                terms.add(run[i : i + 2])
    return sorted(terms, key=len, reverse=True)


def search_chunks(chunks: list[str], query: str, k: int = 4) -> list[dict[str, Any]]:
    """Keyword + Chinese bigram scoring over chunks (no external dependency)."""
    terms = query_terms(query)
    if not terms:
        return []
    phrase = (query or "").strip().lower()
    scored: list[tuple[float, int]] = []
    for idx, chunk in enumerate(chunks):
        low = chunk.lower()
        score = 0.0
        for term in terms:
            cnt = low.count(term)
            if cnt:
                score += cnt * (2.4 if len(term) >= 2 else 1.0)
        if phrase and len(phrase) >= 2 and phrase in low:
            score += 4.0
        if score > 0:
            scored.append((score, idx))
    scored.sort(key=lambda item: (item[0], -item[1]), reverse=True)
    out: list[dict[str, Any]] = []
    for score, idx in scored[:k]:
        out.append({"chunk_index": idx, "score": round(min(score, 50.0), 2), "text": chunks[idx][:600]})
    return out


# ---------------------------------------------------------------------------
# DB helpers (always scoped by user_id)
# ---------------------------------------------------------------------------


def doc_meta(row: UserDocument) -> dict[str, Any]:
    return {
        "id": row.id,
        "title": row.title,
        "kind": row.kind,
        "kind_label": KIND_LABELS.get(row.kind, row.kind),
        "filename": row.filename,
        "mime": row.mime,
        "size_bytes": row.size_bytes,
        "text_chars": row.text_chars,
        "chunks_count": row.chunks_count,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def list_user_docs(session: Session, user_id: int, limit: int = 50) -> list[UserDocument]:
    return list(
        session.exec(
            select(UserDocument)
            .where(UserDocument.user_id == user_id)
            .order_by(UserDocument.id.desc())
            .limit(limit)
        ).all()
    )


def count_user_docs(session: Session, user_id: int) -> int:
    return int(
        session.exec(
            select(func.count()).select_from(UserDocument).where(UserDocument.user_id == user_id)
        ).one()
        or 0
    )


def get_user_doc(session: Session, user_id: int, doc_id: int) -> UserDocument | None:
    row = session.get(UserDocument, doc_id)
    if row is None or row.user_id != user_id:
        return None
    return row


def create_user_doc(
    session: Session,
    user_id: int,
    *,
    title: str,
    kind: str,
    filename: str,
    mime: str,
    size_bytes: int,
    text: str,
) -> UserDocument:
    chunks = chunk_text(text)
    row = UserDocument(
        user_id=user_id,
        title=title[:160],
        kind=kind if kind in VALID_KINDS else "other",
        filename=filename[:200],
        mime=mime[:100],
        size_bytes=size_bytes,
        text_chars=len(text),
        chunks_count=len(chunks),
        text=text,
        chunks_json=json.dumps(chunks, ensure_ascii=False),
        created_at=now(),
        updated_at=now(),
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def delete_user_doc(session: Session, user_id: int, doc_id: int) -> bool:
    row = get_user_doc(session, user_id, doc_id)
    if row is None:
        return False
    session.delete(row)
    session.commit()
    return True


def search_user_docs(session: Session, user_id: int, query: str, k: int = 4) -> dict[str, Any]:
    docs = list_user_docs(session, user_id, limit=MAX_DOCS_PER_USER)
    total = len(docs)
    if total == 0:
        return {
            "ok": True,
            "query": query,
            "hits": [],
            "total_docs": 0,
            "note": "用户还没有上传私有资料（体检报告 / 术后康复计划等）。可提示在网页「我的私有资料」上传。",
        }
    all_hits: list[dict[str, Any]] = []
    for doc in docs:
        try:
            chunks = json.loads(doc.chunks_json or "[]")
        except (ValueError, TypeError):
            chunks = []
        if not isinstance(chunks, list):
            chunks = []
        for hit in search_chunks([str(c) for c in chunks], query, k=max(k, 3)):
            all_hits.append(
                {
                    "doc_id": doc.id,
                    "title": doc.title,
                    "kind": doc.kind,
                    "kind_label": KIND_LABELS.get(doc.kind, doc.kind),
                    "filename": doc.filename,
                    "chunk_index": hit["chunk_index"],
                    "score": hit["score"],
                    "text": hit["text"],
                }
            )
    all_hits.sort(key=lambda h: h["score"], reverse=True)
    hits = all_hits[:k]
    result: dict[str, Any] = {"ok": True, "query": query, "hits": hits, "total_docs": total}
    if not hits:
        result["note"] = (
            "私有资料中没有检索到与问题相关的内容。不要编造资料内容；可告诉用户资料未提及，"
            "并询问是否需要仅按一般健康知识回答（不代替医嘱）。"
        )
    elif any(h["kind"] == "rehab" for h in hits):
        result["safety"] = (
            "命中资料含术后/康复内容：严格按资料原文给步骤与限制，不擅自加动作/药物；"
            "如有异常疼痛、肿胀、发热或伤口问题建议联系主诊医生或康复师。"
        )
    return result
