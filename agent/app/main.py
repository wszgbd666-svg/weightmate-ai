"""FastAPI entry point for the WeightMate AI agent backend.

Run locally:  uvicorn app.main:app --reload --port 8003
"""
from __future__ import annotations

import asyncio
import csv
import hmac
import io
import json
import logging
import os
import time as clock
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session, func, select

from .agent import run_agent, run_agent_events
from .analysis import build_daily_report, report_row_to_dict, save_daily_report
from .config import AGENT_DIR, settings
from .db import engine, get_or_create_user, get_session, init_db
from .llm import is_configured as llm_configured
from .memory import clear_session, delete_message, load_history, resolve_session_id
from .models import (
    AsrResult,
    ChatLog,
    ChatRequest,
    ClientDiag,
    ClientDiagCreate,
    ConfirmRequest,
    DailySummary,
    ExerciseCreate,
    ExerciseLog,
    ExerciseOut,
    MealCreate,
    MealLog,
    MealOut,
    MealUpdate,
    LoginRequest,
    MemoryCreate,
    MemoryOut,
    ProfileOut,
    ProfileUpdate,
    RegisterRequest,
    ReportOut,
    StepsOut,
    StepsUpsert,
    StepLog,
    SyncDoc,
    SyncRequest,
    TokenRequest,
    TokenResponse,
    User,
    UserMemory,
    UserProfile,
    VisionFoodResult,
    VisionVideoRequest,
    VisionVideoResult,
    WeightCreate,
    WeightLog,
    WeightOut,
    WeightUpdate,
    now,
)
from .rag import rag
from .scheduler import generate_daily_summaries, nightly_loop, run_missed_summary_if_needed
from .sync import sync_sink
from .security import (
    current_user,
    hash_password,
    issue_token,
    parse_user_passwords,
    verify_confirm_token,
    verify_password,
    verify_token,
)
from .tools import (
    MET_BY_INTENSITY,
    ProfileOutKeys,
    _latest_weight,
    _to_utc,
    confirmation_message,
    day_bounds,
    execute_tool,
    get_profile_row,
    local_tzinfo,
    today_local,
    today_summary,
    user_tz_name,
)
from .asr import ALLOWED_FORMATS, MAX_AUDIO_BYTES, AsrError, transcribe_audio
from .private_docs import (
    MAX_DOCS_PER_USER,
    MAX_FILE_BYTES,
    VALID_KINDS,
    PrivateDocError,
    count_user_docs,
    create_user_doc,
    delete_user_doc,
    doc_meta,
    extract_text,
    get_user_doc,
    infer_kind,
    list_user_docs,
)
from .vision import VisionError, analyze_food_image, analyze_video_frames, read_b64

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("weightmate.agent")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    rag.load()
    try:
        run_missed_summary_if_needed()
    except Exception:  # noqa: BLE001 - catch-up must never block startup
        logger.exception("startup summary catch-up failed")
    task = asyncio.create_task(nightly_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(
    title="WeightMate AI Agent",
    description="Python + FastAPI 的健康管理智能体后端：大模型流式对话、Function Calling（含用户确认）、RAG、语音前端、图像/视频识别。",
    version="1.2.0",
    lifespan=lifespan,
    root_path=settings.root_path,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if settings.cors_origins == "*" else [o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/static", StaticFiles(directory=AGENT_DIR / "static"), name="static")


@app.middleware("http")
async def no_store_html_and_errors(request: Request, call_next):
    """Never let browsers cache the HTML shell or 404s.

    Earlier the page was served while its CSS 404'd; browsers kept the stale
    HTML + cached 404 and stayed unstyled even after the server was fixed.
    Static assets are cache-busted with ?v= in the HTML instead.
    """
    response = await call_next(request)
    ctype = response.headers.get("content-type", "")
    if response.status_code == 404 or ctype.startswith("text/html"):
        response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(exc.errors()), "code": "validation_error", "message": "请求参数校验失败"},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "服务内部错误，请稍后重试", "code": "internal_error"})


async def _mirror_call(method, *args, **kwargs) -> None:
    """Best-effort mirror into the App's Supabase tables; never fails the caller."""
    try:
        await method(*args, **kwargs)
    except Exception:  # noqa: BLE001
        logger.exception("supabase mirror failed")


@app.get("/", include_in_schema=False)
async def index() -> FileResponse:
    return FileResponse(AGENT_DIR / "static" / "index.html")


# ---------------------------------------------------------------------------
# Health & auth
# ---------------------------------------------------------------------------


@app.get("/api/health")
async def health() -> dict:
    return {
        "status": "ok",
        "llm_configured": llm_configured(),
        "vision_configured": bool(settings.vision_api_key and settings.vision_model),
        "knowledge_chunks": len(rag.chunks),
        "model": settings.llm_model,
        "version": app.version,
    }


def _token_response(user: User) -> TokenResponse:
    return TokenResponse(
        token=issue_token(user.username),
        expires_in=settings.token_ttl_seconds,
        username=user.username,
        display_name=user.display_name or user.username,
    )


@app.post("/api/auth/register", response_model=TokenResponse, status_code=201)
async def auth_register(payload: RegisterRequest, session: Session = Depends(get_session)) -> TokenResponse:
    """Self-service account creation; the username is stored lower-case."""
    username = payload.username.strip().lower()
    existing = session.exec(select(User).where(User.username == username)).first()
    if existing is not None:
        raise HTTPException(status_code=409, detail="用户名已被注册，请换一个或直接登录")
    user = User(
        username=username,
        display_name=(payload.display_name or "").strip() or username,
        password_hash=hash_password(payload.password),
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return _token_response(user)


@app.post("/api/auth/login", response_model=TokenResponse)
async def auth_login(payload: LoginRequest, session: Session = Depends(get_session)) -> TokenResponse:
    username = payload.username.strip().lower()
    user = session.exec(select(User).where(User.username == username)).first()
    if user is None or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="用户名或密码不正确")
    return _token_response(user)


@app.post("/api/auth/token", response_model=TokenResponse)
async def auth_token(payload: TokenRequest, session: Session = Depends(get_session)) -> TokenResponse:
    """Issue a bearer token (legacy / device flow).

    - a registered account with a password must supply that password;
    - `demo` is the shared guest account and stays password-less;
    - USER_PASSWORDS allows extra static accounts without registration;
    - unknown usernames are refused with 403 unless ALLOW_FREE_SIGNUP=1
      (local development and the offline test-suite only).
    """
    username = payload.username.strip().lower()
    passwords = parse_user_passwords(settings.user_passwords)
    existing = session.exec(select(User).where(User.username == username)).first()
    if username != "demo":
        if existing is not None and existing.password_hash:
            if not payload.password or not verify_password(str(payload.password), existing.password_hash):
                raise HTTPException(status_code=401, detail="用户名或口令不正确")
        elif username in passwords:
            if not payload.password or not hmac.compare_digest(str(payload.password), passwords[username]):
                raise HTTPException(status_code=401, detail="用户名或口令不正确")
        elif not settings.allow_free_signup:
            raise HTTPException(
                status_code=403,
                detail="该用户名不可自助登录：请使用演示账号 demo，或先注册账号",
            )
    user = get_or_create_user(session, username, display_name="演示用户" if username == "demo" else username)
    return _token_response(user)


@app.get("/api/me")
async def me(user: User = Depends(current_user)) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name or user.username,
        "is_demo": user.username == "demo",
        "has_password": bool(user.password_hash),
    }


# ---------------------------------------------------------------------------
# Profile
# ---------------------------------------------------------------------------


def _profile_out(session: Session, user_id: int) -> ProfileOut:
    row = get_profile_row(session, user_id)
    if row is None:
        return ProfileOut()
    return ProfileOut(**{key: getattr(row, key) for key in ProfileOutKeys})


def _read_sync_doc(session: Session, user_id: int, key: str) -> dict:
    doc = session.exec(select(SyncDoc).where(SyncDoc.user_id == user_id, SyncDoc.key == key)).first()
    if doc is None:
        return {}
    try:
        data = json.loads(doc.payload_json)
        return data if isinstance(data, dict) else {}
    except (TypeError, ValueError):
        return {}


def _write_sync_doc(session: Session, user_id: int, key: str, doc: dict, stamp: datetime) -> None:
    payload_json = json.dumps(doc, ensure_ascii=False)
    existing = session.exec(select(SyncDoc).where(SyncDoc.user_id == user_id, SyncDoc.key == key)).first()
    if existing is None:
        session.add(SyncDoc(user_id=user_id, key=key, payload_json=payload_json, updated_at=stamp))
    else:
        existing.payload_json = payload_json
        existing.updated_at = stamp
        session.add(existing)


def _publish_profile_to_sync_docs(session: Session, user: User, row: UserProfile, stamp: datetime) -> None:
    """Web edits of profile/goal also become app sync docs so the phone pulls them."""
    iso_now = _iso(stamp) or stamp.isoformat()
    prof_doc = _read_sync_doc(session, user.id, "profile")
    if row.sex in ("male", "female"):
        prof_doc["sex"] = row.sex
    if row.height_cm:
        prof_doc["heightCm"] = float(row.height_cm)
    if row.activity_level:
        prof_doc["activityLevel"] = row.activity_level
    if row.timezone:
        prof_doc["timezone"] = row.timezone
    prof_doc["updatedAt"] = iso_now
    _write_sync_doc(session, user.id, "profile", prof_doc, stamp)

    goal_doc = _read_sync_doc(session, user.id, "goal")
    if row.goal_type in ("lose", "gain", "maintain"):
        goal_doc["type"] = row.goal_type
    if row.target_weight_kg:
        goal_doc["targetWeightKg"] = float(row.target_weight_kg)
    if row.weekly_rate_kg is not None:
        goal_doc["weeklyRateKg"] = float(row.weekly_rate_kg)
    goal_doc["updatedAt"] = iso_now
    _write_sync_doc(session, user.id, "goal", goal_doc, stamp)


@app.get("/api/profile", response_model=ProfileOut)
async def get_profile(user: User = Depends(current_user), session: Session = Depends(get_session)) -> ProfileOut:
    return _profile_out(session, user.id)


@app.put("/api/profile", response_model=ProfileOut)
async def put_profile(
    payload: ProfileUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> ProfileOut:
    changes = payload.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(status_code=422, detail="至少提供一个要修改的字段")
    row = get_profile_row(session, user.id)
    if row is None:
        row = UserProfile(user_id=user.id)
    for key, value in changes.items():
        setattr(row, key, value)
    stamp = now()
    row.updated_at = stamp
    session.add(row)
    _publish_profile_to_sync_docs(session, user, row, stamp)
    session.commit()
    session.refresh(row)
    profile = _profile_out(session, user.id).model_dump()
    await _mirror_call(sync_sink.push_profile, user.username, profile)
    await _mirror_call(sync_sink.push_goal, user.username, profile)
    return _profile_out(session, user.id)


# ---------------------------------------------------------------------------
# Chat: REST (non-stream / SSE) + WebSocket + confirmation
# ---------------------------------------------------------------------------


@app.post("/api/chat/stream")
async def chat_stream(
    payload: ChatRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    async def event_generator():
        try:
            async for event in run_agent_events(session, user, payload.message, payload.history, payload.session_id):
                yield f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"
        except Exception:  # noqa: BLE001 - headers are already sent; emit an SSE error instead of dying
            logger.exception("SSE stream failed for user %s", user.id)
            err = {"type": "error", "message": "对话中断，请稍后重试"}
            yield f"event: error\ndata: {json.dumps(err, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/chat")
async def chat(
    payload: ChatRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    result = await run_agent(session, user, payload.message, payload.history, payload.session_id)
    return {**result, "model": settings.llm_model}


@app.post("/api/chat/confirm")
async def chat_confirm(
    payload: ConfirmRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Execute (or cancel) a write tool the agent proposed. Only the token's owner may approve it."""
    data = verify_confirm_token(payload.token)
    if not data:
        raise HTTPException(status_code=400, detail="确认已过期或无效，请重新发送请求")
    if int(data.get("u", -1)) != user.id:
        raise HTTPException(status_code=403, detail="无权执行该操作")
    name = str(data.get("n") or "")
    raw_args = data.get("a")
    args = raw_args if isinstance(raw_args, dict) else {}
    if not payload.approve:
        return {"ok": True, "approved": False, "tool": name, "message": "已取消，未写入任何记录。"}
    result = await execute_tool(session, user.id, name, args)
    if result.get("ok") and not result.get("deduplicated"):
        await _mirror_call(sync_sink.push_tool_result, user.username, name, result)
    return {
        "ok": bool(result.get("ok")),
        "approved": True,
        "tool": name,
        "result": result,
        "message": confirmation_message(name, result),
    }


@app.get("/api/chat/history")
async def chat_history(
    session_id: str = Query(default="default", max_length=64),
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    sid = resolve_session_id(session_id)
    return {"session_id": sid, "messages": load_history(session, user.id, sid, limit=limit)}


@app.delete("/api/chat/history")
async def delete_chat_history(
    session_id: str = Query(default="default", max_length=64),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    sid = resolve_session_id(session_id)
    return {"ok": True, "session_id": sid, "deleted": clear_session(session, user.id, sid)}


@app.delete("/api/chat/message/{message_id}")
async def delete_chat_message(
    message_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Deletes one message (user or assistant) from the user's chat history."""
    if not delete_message(session, user.id, message_id):
        raise HTTPException(status_code=404, detail="消息不存在或已删除")
    return {"ok": True, "id": message_id}


@app.websocket("/ws/chat")
async def ws_chat(websocket: WebSocket, token: str = Query(default="")) -> None:
    username = verify_token(token)
    if not username:
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                body = json.loads(raw)
                message = str(body.get("message") or "").strip()[:2000]
                history = body.get("history") or []
                session_id = body.get("session_id")
            except (json.JSONDecodeError, AttributeError):
                await websocket.send_json({"type": "error", "message": "消息格式错误"})
                continue
            if not message:
                await websocket.send_json({"type": "error", "message": "message 不能为空"})
                continue

            with Session(engine) as session:
                try:
                    user = get_or_create_user(session, username)
                    async for event in run_agent_events(session, user, message, history, session_id):
                        await websocket.send_json(event)
                except Exception:  # noqa: BLE001 - keep the socket usable after a failed turn
                    logger.exception("WebSocket agent turn failed")
                    try:
                        await websocket.send_json({"type": "error", "message": "服务暂时不可用，请稍后重试"})
                    except Exception:  # noqa: BLE001
                        return
    except WebSocketDisconnect:
        return


# ---------------------------------------------------------------------------
# Anonymous client diagnostics (e.g. reminder scheduling state from the app)
# ---------------------------------------------------------------------------

_DIAG_WINDOW_SECONDS = 600.0
_DIAG_MAX_PER_WINDOW = 60
_diag_hits: dict[str, list[float]] = {}


def _diag_rate_ok(ip: str) -> bool:
    now = clock.monotonic()
    hits = [t for t in _diag_hits.get(ip, []) if now - t < _DIAG_WINDOW_SECONDS]
    if len(hits) >= _DIAG_MAX_PER_WINDOW:
        _diag_hits[ip] = hits
        return False
    hits.append(now)
    _diag_hits[ip] = hits
    if len(_diag_hits) > 2000:
        stale = [k for k, v in _diag_hits.items() if not v or now - v[-1] >= _DIAG_WINDOW_SECONDS]
        for k in stale[:1000]:
            _diag_hits.pop(k, None)
    return True


@app.post("/api/diag/client")
async def client_diag(request: Request, body: ClientDiagCreate) -> dict:
    """Stores a small JSON diagnostic snapshot sent by the app (no secrets expected)."""
    ip = (request.client.host if request.client else "unknown") or "unknown"
    if not _diag_rate_ok(ip):
        raise HTTPException(status_code=429, detail="请求过于频繁")
    raw = json.dumps(body.payload, ensure_ascii=False, separators=(",", ":"))
    if len(raw) > 8000:
        raise HTTPException(status_code=413, detail="诊断信息过大")
    with Session(engine) as diag_session:
        diag_session.add(ClientDiag(kind=body.kind.strip() or "client", payload_json=raw))
        diag_session.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Specification / design docs (SDD / TDD) served from the repo's docs folder
# ---------------------------------------------------------------------------

_DOCS_CATALOG: tuple[dict[str, str], ...] = (
    {
        "slug": "01-spec",
        "path": "sdd/01-spec.md",
        "title": "需求规格说明书（F-01 ~ F-50）",
        "group": "SDD",
        "summary": "用户故事、功能与非功能需求、Given-When-Then 验收标准",
    },
    {
        "slug": "02-design",
        "path": "sdd/02-design.md",
        "title": "技术设计文档（架构 / ER / 接口 / 一致性矩阵）",
        "group": "SDD",
        "summary": "总体架构、技术选型、模块划分、数据模型、接口清单与规格一致性矩阵",
    },
    {
        "slug": "03-tasks",
        "path": "sdd/03-tasks.md",
        "title": "任务拆解与实施跟踪（T-01 ~ T-13）",
        "group": "SDD",
        "summary": "任务编号、产出文件、GitHub 提交哈希与部署/验证记录",
    },
    {
        "slug": "04-product-analysis",
        "path": "sdd/04-product-analysis.md",
        "title": "选题与产品分析（竞品 / 画像 / 商业模式）",
        "group": "双创",
        "summary": "5 类竞品、3 类用户画像、4 种收入与成本结构",
    },
    {
        "slug": "05-accounts-sync-dashboard",
        "path": "sdd/05-accounts-sync-dashboard.md",
        "title": "账号、双向同步与看板设计",
        "group": "SDD",
        "summary": "邮箱账号、client_id 幂等 / 墓碑 / LWW 同步协议、看板公式、会话与导出",
    },
    {
        "slug": "06-tdd",
        "path": "sdd/06-tdd.md",
        "title": "TDD 测试驱动开发与测试报告",
        "group": "TDD",
        "summary": "测试分层、82 项后端 + 61 项 App 用例、8 组红→绿案例与未自动化清单",
    },
    {
        "slug": "07-rubric-selfcheck",
        "path": "sdd/07-rubric-selfcheck.md",
        "title": "评分细则自查与答辩清单",
        "group": "答辩",
        "summary": "逐项对照评分表、否决项核查、风险与答辩前清单",
    },
    {
        "slug": "08-voice-asr-reminders",
        "path": "sdd/08-voice-asr-reminders.md",
        "title": "增量设计：语音转写 / 原生提醒 / 删除 / 诊断",
        "group": "SDD",
        "summary": "v1.5.2–v1.5.5 的服务端语音转写 /api/asr、原生 AlarmManager 提醒、删消息与提醒诊断",
    },
    {
        "slug": "demo-2min-script",
        "path": "demo-2min-script.md",
        "title": "2 分钟演示脚本与录屏说明",
        "group": "演示",
        "summary": "现场演示步骤、备用录屏时间线与诚实说明",
    },
    {
        "slug": "ppt-outline",
        "path": "ppt/outline.md",
        "title": "5 分钟答辩讲稿提纲与问答",
        "group": "答辩",
        "summary": "逐页时间表、高频问答与答辩前检查清单",
    },
    {
        "slug": "09-docs-viewer",
        "path": "sdd/09-docs-viewer.md",
        "title": "规范文档在线浏览（SDD / TDD 文档中心）",
        "group": "工程",
        "summary": "/api/docs 接口、白名单与安全、前端弹窗渲染与部署验收记录",
    },
    {
        "slug": "10-private-files",
        "path": "sdd/10-private-files.md",
        "title": "私有健康资料上传与个性化建议（每位用户独立）",
        "group": "功能",
        "summary": "PDF/Word/图片 OCR/文本解析、user_documents 隔离、search_my_documents 工具与提示词、测试与线上验证",
    },
)
_DOC_BY_SLUG: dict[str, dict[str, str]] = {d["slug"]: d for d in _DOCS_CATALOG}


def _docs_dir() -> Path | None:
    """Resolve the docs directory: DOCS_DIR env, then repo docs/ or /opt deploy docs/."""
    here = Path(__file__).resolve()
    candidates: list[Path] = []
    env = os.getenv("DOCS_DIR", "").strip()
    if env:
        candidates.append(Path(env))
    candidates.append(here.parents[1] / "docs")  # agent/docs (deploy) or agent dir sibling
    candidates.append(here.parents[2] / "docs")  # repo/docs
    for cand in candidates:
        if cand.is_dir():
            return cand
    return None


def _doc_meta(d: dict[str, str], fp: Path) -> dict:
    st = fp.stat()
    return {
        "slug": d["slug"],
        "title": d["title"],
        "group": d["group"],
        "summary": d["summary"],
        "bytes": st.st_size,
        "updated_at": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(),
    }


@app.get("/api/docs")
async def list_docs() -> dict:
    """Lists the SDD / TDD / demo documents that are present in the docs folder."""
    root = _docs_dir()
    items = []
    if root is not None:
        for d in _DOCS_CATALOG:
            fp = root / d["path"]
            if fp.is_file():
                items.append(_doc_meta(d, fp))
    return {"docs": items}


@app.get("/api/docs/{slug}")
async def get_doc(slug: str) -> dict:
    """Returns one document's raw markdown (public docs, whitelisted slugs only)."""
    d = _DOC_BY_SLUG.get(slug)
    if d is None:
        raise HTTPException(status_code=404, detail="文档不存在")
    root = _docs_dir()
    if root is None:
        raise HTTPException(status_code=404, detail="文档目录未配置")
    fp = (root / d["path"]).resolve()
    try:
        fp.relative_to(root.resolve())
    except ValueError:
        raise HTTPException(status_code=404, detail="文档不存在") from None
    if not fp.is_file():
        raise HTTPException(status_code=404, detail="文档不存在")
    meta = _doc_meta(d, fp)
    meta["markdown"] = fp.read_text(encoding="utf-8")
    return meta


# ---------------------------------------------------------------------------
# Private files: per-user uploads (exam reports, rehab plans, diet/plan docs)
# ---------------------------------------------------------------------------


@app.get("/api/files")
async def list_files(
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    rows = list_user_docs(session, user.id)
    return {
        "files": [doc_meta(r) for r in rows],
        "max": MAX_DOCS_PER_USER,
        "max_bytes": MAX_FILE_BYTES,
    }


@app.post("/api/files", status_code=201)
async def upload_file(
    file: UploadFile = File(...),
    title: str = Form(default=""),
    kind: str = Form(default="auto"),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Uploads a private document for the signed-in user and extracts its text.

    Supported: PDF, Word (.docx), images (OCR), txt / md / csv / json; <= 10MB.
    Files are stored as extracted text + chunks owned by this user only.
    """
    if count_user_docs(session, user.id) >= MAX_DOCS_PER_USER:
        raise HTTPException(
            status_code=400,
            detail=f"最多保存 {MAX_DOCS_PER_USER} 份私有资料，请先删除不需要的资料",
        )
    kind = (kind or "auto").strip().lower()
    if kind != "auto" and kind not in VALID_KINDS:
        raise HTTPException(status_code=422, detail="资料类型不正确")
    filename = (file.filename or "upload").strip()
    content_type = (file.content_type or "").strip()
    raw = await file.read(MAX_FILE_BYTES + 1)
    try:
        extracted = await extract_text(filename, content_type, raw)
    except PrivateDocError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc

    title = (title or "").strip()[:80]
    if not title:
        stem = filename.rsplit(".", 1)[0] if "." in filename else filename
        title = (stem.strip()[:60] or "未命名资料")
    final_kind = infer_kind(filename, title, extracted.text) if kind == "auto" else kind
    row = create_user_doc(
        session,
        user.id,
        title=title,
        kind=final_kind,
        filename=filename,
        mime=content_type[:100],
        size_bytes=len(raw),
        text=extracted.text,
    )
    return {"ok": True, "file": doc_meta(row)}


@app.get("/api/files/{doc_id}")
async def get_file(
    doc_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    row = get_user_doc(session, user.id, doc_id)
    if row is None:
        raise HTTPException(status_code=404, detail="资料不存在或已删除")
    out = doc_meta(row)
    out["text"] = row.text
    return out


@app.delete("/api/files/{doc_id}")
async def delete_file(
    doc_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    if not delete_user_doc(session, user.id, doc_id):
        raise HTTPException(status_code=404, detail="资料不存在或已删除")
    return {"ok": True, "id": doc_id}


# ---------------------------------------------------------------------------
# Logs: meals / weights / exercises / steps (all scoped by current_user)
# ---------------------------------------------------------------------------


def _meal_when():
    return func.coalesce(MealLog.eaten_at, MealLog.created_at)


@app.get("/api/logs/meals", response_model=list[MealOut])
async def list_meals(
    day: date | None = Query(default=None),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[MealLog]:
    when = _meal_when()
    query = select(MealLog).where(MealLog.user_id == user.id)
    if day is not None:
        start, end = day_bounds(day, user_tz_name(session, user.id))
        query = query.where(when >= start, when < end)
    return list(session.exec(query.order_by(when.desc()).limit(100)).all())


@app.post("/api/logs/meals", response_model=MealOut, status_code=201)
async def create_meal(
    payload: MealCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> MealLog:
    meal = MealLog(
        user_id=user.id,
        food_name=payload.food_name,
        kcal=payload.kcal,
        protein_g=payload.protein_g,
        carbs_g=payload.carbs_g,
        fat_g=payload.fat_g,
        meal_type=payload.meal_type,
        eaten_at=_to_utc(payload.eaten_at) or now(),
        confirmed=True,
        source=payload.source,
        client_id=str(uuid.uuid4()),
        updated_at=now(),
    )
    session.add(meal)
    session.commit()
    session.refresh(meal)
    await _mirror_call(
        sync_sink.push_meal,
        user.username,
        {
            "food_name": meal.food_name,
            "kcal": meal.kcal,
            "protein_g": meal.protein_g,
            "carbs_g": meal.carbs_g,
            "fat_g": meal.fat_g,
            "meal_type": meal.meal_type,
            "eaten_at": meal.eaten_at,
            "source": meal.source,
        },
    )
    return meal


@app.patch("/api/logs/meals/{meal_id}", response_model=MealOut)
async def update_meal(
    meal_id: int,
    payload: MealUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> MealLog:
    meal = session.get(MealLog, meal_id)
    if meal is None or meal.user_id != user.id:
        raise HTTPException(status_code=404, detail="记录不存在")
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="至少提供一个要修改的字段")
    for key, value in changes.items():
        if key == "eaten_at" and value is not None:
            value = _to_utc(value)
        if value is None and key != "eaten_at":
            continue
        setattr(meal, key, value)
    session.add(meal)
    session.commit()
    session.refresh(meal)
    return meal


@app.delete("/api/logs/meals/{meal_id}")
async def delete_meal(
    meal_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    meal = session.get(MealLog, meal_id)
    if meal is None or meal.user_id != user.id:
        raise HTTPException(status_code=404, detail="记录不存在")
    session.delete(meal)
    session.commit()
    return {"ok": True}


@app.get("/api/logs/weights", response_model=list[WeightOut])
async def list_weights(
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[WeightLog]:
    return list(
        session.exec(
            select(WeightLog).where(WeightLog.user_id == user.id).order_by(WeightLog.created_at.desc()).limit(60)
        ).all()
    )


@app.post("/api/logs/weights", response_model=WeightOut, status_code=201)
async def create_weight(
    payload: WeightCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> WeightLog:
    row = WeightLog(
        user_id=user.id,
        weight_kg=payload.weight_kg,
        note=payload.note,
        source="web",
        client_id=str(uuid.uuid4()),
        updated_at=now(),
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    await _mirror_call(sync_sink.push_weight, user.username, row.weight_kg, row.created_at)
    return row


@app.patch("/api/logs/weights/{weight_id}", response_model=WeightOut)
async def update_weight(
    weight_id: int,
    payload: WeightUpdate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> WeightLog:
    row = session.get(WeightLog, weight_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="记录不存在")
    changes = payload.model_dump(exclude_unset=True)
    if not changes or all(value is None for value in changes.values()):
        raise HTTPException(status_code=422, detail="至少提供一个要修改的字段")
    for key, value in changes.items():
        if value is not None:
            setattr(row, key, value)
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


@app.delete("/api/logs/weights/{weight_id}")
async def delete_weight(
    weight_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    row = session.get(WeightLog, weight_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="记录不存在")
    session.delete(row)
    session.commit()
    return {"ok": True}


@app.get("/api/logs/exercises", response_model=list[ExerciseOut])
async def list_exercises(
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[ExerciseLog]:
    return list(
        session.exec(
            select(ExerciseLog)
            .where(ExerciseLog.user_id == user.id)
            .order_by(ExerciseLog.created_at.desc())
            .limit(100)
        ).all()
    )


@app.post("/api/logs/exercises", response_model=ExerciseOut, status_code=201)
async def create_exercise(
    payload: ExerciseCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> ExerciseLog:
    estimated = payload.kcal_burned is None
    if estimated:
        latest = _latest_weight(session, user.id)
        weight = float(latest.weight_kg) if latest else 60.0
        kcal = round(MET_BY_INTENSITY[payload.intensity] * weight * (payload.duration_min / 60), 1)
    else:
        kcal = float(payload.kcal_burned or 0)
    row = ExerciseLog(
        user_id=user.id,
        activity=payload.activity.strip(),
        duration_min=payload.duration_min,
        intensity=payload.intensity,
        kcal_burned=kcal,
        kcal_estimated=estimated,
        note=payload.note,
        source="web",
        started_at=_to_utc(payload.started_at) or now(),
        client_id=str(uuid.uuid4()),
        updated_at=now(),
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    await _mirror_call(
        sync_sink.push_exercise,
        user.username,
        {
            "activity": row.activity,
            "duration_min": row.duration_min,
            "intensity": row.intensity,
            "kcal_burned": row.kcal_burned,
            "kcal_estimated": row.kcal_estimated,
            "started_at": row.started_at,
        },
    )
    return row


@app.delete("/api/logs/exercises/{exercise_id}")
async def delete_exercise(
    exercise_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    row = session.get(ExerciseLog, exercise_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="记录不存在")
    session.delete(row)
    session.commit()
    return {"ok": True}


@app.get("/api/steps", response_model=StepsOut)
async def get_steps(
    day: date | None = Query(default=None),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> StepsOut:
    key = (day or today_local(user_tz_name(session, user.id))).isoformat()
    row = session.exec(select(StepLog).where(StepLog.user_id == user.id, StepLog.day == key)).first()
    return StepsOut(day=key, steps=int(row.steps) if row else None, source=row.source if row else None)


@app.put("/api/steps", response_model=StepsOut)
async def put_steps(
    payload: StepsUpsert,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> StepsOut:
    key = (payload.day or today_local(user_tz_name(session, user.id))).isoformat()
    row = session.exec(select(StepLog).where(StepLog.user_id == user.id, StepLog.day == key)).first()
    if row is None:
        row = StepLog(user_id=user.id, day=key, steps=payload.steps, source="api")
    else:
        row.steps = payload.steps
        row.source = "api"
    row.updated_at = now()
    session.add(row)
    session.commit()
    session.refresh(row)
    return StepsOut(day=row.day, steps=int(row.steps), source=row.source)


# ---------------------------------------------------------------------------
# Summary & daily reports
# ---------------------------------------------------------------------------


@app.get("/api/summary/today")
async def summary_today(user: User = Depends(current_user), session: Session = Depends(get_session)) -> dict:
    stats = today_summary(session, user.id)
    row = session.exec(
        select(DailySummary).where(DailySummary.user_id == user.id, DailySummary.day == stats["day"])
    ).first()
    return {**stats, "nightly_text": row.text if row else None}


@app.post("/api/summary/run")
async def summary_run(user: User = Depends(current_user), session: Session = Depends(get_session)) -> dict:
    """Generate today's report for the calling user only (no cross-user side effects)."""
    report = build_daily_report(session, user.id)
    row = save_daily_report(session, user.id, report)
    return {
        "generated": 1,
        "mine": {
            "day": row.day,
            "kcal": row.kcal,
            "protein_g": row.protein_g,
            "meals": row.meals,
            "text": row.text,
            "missing": report["missing"],
        },
    }


@app.get("/api/reports/daily", response_model=list[ReportOut])
async def list_daily_reports(
    days: int = Query(default=7, ge=1, le=90),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[dict]:
    tz_name = user_tz_name(session, user.id)
    end_day = today_local(tz_name)
    start_day = end_day - timedelta(days=days - 1)
    rows = session.exec(
        select(DailySummary)
        .where(
            DailySummary.user_id == user.id,
            DailySummary.day >= start_day.isoformat(),
            DailySummary.day <= end_day.isoformat(),
        )
        .order_by(DailySummary.day.desc())
    ).all()
    return [report_row_to_dict(row) for row in rows]


@app.get("/api/reports/daily/{day}", response_model=ReportOut)
async def get_daily_report(
    day: date,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    row = session.exec(
        select(DailySummary).where(DailySummary.user_id == user.id, DailySummary.day == day.isoformat())
    ).first()
    if row is not None:
        return report_row_to_dict(row)
    return build_daily_report(session, user.id, day)


@app.put("/api/reports/daily/{day}", response_model=ReportOut)
async def generate_daily_report(
    day: date,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    if day > today_local(user_tz_name(session, user.id)):
        raise HTTPException(status_code=422, detail="不能为未来日期生成报告")
    report = build_daily_report(session, user.id, day)
    save_daily_report(session, user.id, report)
    return report


# ---------------------------------------------------------------------------
# Memories
# ---------------------------------------------------------------------------


@app.get("/api/memories", response_model=list[MemoryOut])
async def list_memories_endpoint(
    user: User = Depends(current_user), session: Session = Depends(get_session)
) -> list[UserMemory]:
    return list(
        session.exec(
            select(UserMemory).where(UserMemory.user_id == user.id).order_by(UserMemory.id.desc()).limit(50)
        ).all()
    )


@app.post("/api/memories", response_model=MemoryOut, status_code=201)
async def create_memory(
    payload: MemoryCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> UserMemory:
    existing = session.exec(
        select(UserMemory).where(UserMemory.user_id == user.id, UserMemory.content == payload.content.strip())
    ).first()
    if existing:
        return existing
    row = UserMemory(user_id=user.id, kind=payload.kind, content=payload.content.strip(), source="user_explicit")
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


@app.delete("/api/memories/{memory_id}")
async def delete_memory(
    memory_id: int,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    row = session.get(UserMemory, memory_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="记忆不存在")
    session.delete(row)
    session.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Knowledge (RAG)
# ---------------------------------------------------------------------------


@app.get("/api/knowledge/search")
async def knowledge_search(
    q: str = Query(min_length=1, max_length=200),
    k: int = Query(default=3, ge=1, le=5),
    user: User = Depends(current_user),
) -> dict:
    meta = rag.search_with_meta(q, k=k)
    return {"query": q, "hits": meta["hits"], "low_confidence": meta["low_confidence"]}


# ---------------------------------------------------------------------------
# Vision: food photo + video key frames
# ---------------------------------------------------------------------------


async def _ensure_vision() -> None:
    if not settings.vision_api_key or not settings.vision_model:
        raise HTTPException(status_code=503, detail="视觉模型未配置（VISION_API_KEY / VISION_MODEL）")


@app.post("/api/vision/food", response_model=VisionFoodResult)
async def vision_food(
    file: UploadFile = File(...),
    save: bool = Query(default=False),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    await _ensure_vision()
    mime = file.content_type or "image/jpeg"
    if not mime.startswith("image/"):
        raise HTTPException(status_code=400, detail="请上传图片文件（image/*）")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"图片超过 {settings.max_upload_mb}MB 限制")
    try:
        result = await analyze_food_image(read_b64(data), mime)
    except VisionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    if save and result.get("kcal", 0) > 0:
        meal = MealLog(
            user_id=user.id,
            food_name=result["dish"][:120],
            kcal=float(result["kcal"]),
            protein_g=float(result.get("protein_g", 0)),
            carbs_g=float(result.get("carbs_g", 0)),
            fat_g=float(result.get("fat_g", 0)),
            meal_type="meal",
            eaten_at=now(),
            confirmed=True,
            source="vision",
            client_id=str(uuid.uuid4()),
            updated_at=now(),
        )
        session.add(meal)
        session.commit()
    return result


@app.post("/api/vision/video", response_model=VisionVideoResult)
async def vision_video(payload: VisionVideoRequest, user: User = Depends(current_user)) -> dict:
    await _ensure_vision()
    frames = [{"mime": f.mime, "data": f.data} for f in payload.frames]
    for frame in frames:
        if len(frame["data"]) > settings.max_upload_mb * 1024 * 1024:
            raise HTTPException(status_code=413, detail="帧数据过大")
    try:
        return await analyze_video_frames(frames, payload.question)
    except VisionError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc




# ---------------------------------------------------------------------------
# Speech-to-text: voice input from the phone (and any client)
# ---------------------------------------------------------------------------

_ASR_AUDIO_MIME = {
    "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
    "audio/mpeg": "mp3", "audio/mp3": "mp3",
    "audio/mp4": "m4a", "audio/m4a": "m4a", "audio/x-m4a": "m4a",
    "audio/ogg": "ogg", "application/ogg": "ogg",
    "audio/webm": "webm", "audio/aac": "aac", "audio/flac": "flac",
    "audio/pcm": "pcm",
}
_ASR_WINDOW_SECONDS = 600.0
_ASR_MAX_PER_WINDOW = 30
_asr_hits: dict[str, list[float]] = {}


def _asr_rate_ok(ip: str) -> bool:
    now = clock.monotonic()
    hits = [t for t in _asr_hits.get(ip, []) if now - t < _ASR_WINDOW_SECONDS]
    if len(hits) >= _ASR_MAX_PER_WINDOW:
        _asr_hits[ip] = hits
        return False
    hits.append(now)
    _asr_hits[ip] = hits
    if len(_asr_hits) > 2000:
        stale = [k for k, v in _asr_hits.items() if not v or now - v[-1] >= _ASR_WINDOW_SECONDS]
        for k in stale[:1000]:
            _asr_hits.pop(k, None)
    return True


def _asr_format(filename: str | None, content_type: str | None) -> str:
    name = (filename or "").lower()
    if "." in name:
        ext = name.rsplit(".", 1)[-1]
        if ext:
            return ext
    mime = (content_type or "").split(";", 1)[0].strip().lower()
    return _ASR_AUDIO_MIME.get(mime, "")


@app.post("/api/asr", response_model=AsrResult)
async def asr(request: Request, file: UploadFile = File(...), lang: str = Query(default="")) -> dict:
    """Transcribe a short voice clip. Open to the app without login; rate limited per IP."""
    await _ensure_vision()
    ip = (request.client.host if request.client else "unknown") or "unknown"
    if not _asr_rate_ok(ip):
        raise HTTPException(status_code=429, detail="语音识别请求过于频繁，请稍后再试")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="音频为空")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="语音过长，请控制在 20 秒以内")
    fmt = _asr_format(file.filename, file.content_type)
    if fmt not in ALLOWED_FORMATS:
        raise HTTPException(status_code=400, detail="请上传 wav/mp3/m4a 等音频文件")
    hint = lang if lang in ("zh", "en") else ""
    try:
        text = await transcribe_audio(read_b64(data), fmt, hint)
    except AsrError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"text": text, "chars": len(text)}



# ---------------------------------------------------------------------------
# Web workspace extras: dashboard, chat sessions, CSV export
# ---------------------------------------------------------------------------


@app.get("/api/dashboard")
async def dashboard(user: User = Depends(current_user), session: Session = Depends(get_session)) -> dict:
    """Targets, goal progress and chart series computed from real records."""
    tz_name = user_tz_name(session, user.id)
    tz = local_tzinfo(tz_name)
    today = today_local(tz_name)
    stats = today_summary(session, user.id, tz_name=tz_name)
    prof = get_profile_row(session, user.id)
    latest_w = stats.get("latest_weight_kg")

    step_row = session.exec(select(StepLog).where(StepLog.user_id == user.id, StepLog.day == stats["day"])).first()
    steps_today = int(step_row.steps) if step_row else 0

    profile_complete = bool(prof and prof.sex in ("male", "female") and prof.age and prof.height_cm)
    targets: dict | None = None
    if profile_complete and prof is not None:
        ref_w = float(latest_w or prof.target_weight_kg or 60.0)
        factor = {
            "sedentary": 1.2,
            "light": 1.375,
            "moderate": 1.55,
            "active": 1.725,
            "very_active": 1.9,
        }.get(prof.activity_level or "light", 1.375)
        bmr = 10 * ref_w + 6.25 * float(prof.height_cm) - 5 * float(prof.age) + (5 if prof.sex == "male" else -161)
        tdee = bmr * factor
        floor = 1500 if prof.sex == "male" else 1200
        goal = prof.goal_type or "maintain"
        intake = tdee - 400 if goal == "lose" else tdee + 300 if goal == "gain" else tdee
        targets = {
            "bmr_kcal": int(round(bmr)),
            "tdee_kcal": int(round(tdee)),
            "intake_kcal": max(int(round(intake)), floor),
            "protein_g": int(round(1.6 * ref_w)),
            "floor_kcal": floor,
            "goal_type": goal,
        }

    goal_doc = _read_sync_doc(session, user.id, "goal")
    weight_goal: dict | None = None
    if prof is not None and prof.target_weight_kg:
        start_w = goal_doc.get("startWeightKg")
        target = float(prof.target_weight_kg)
        pct: int | None = None
        if latest_w and isinstance(start_w, (int, float)) and float(start_w) != target:
            if prof.goal_type == "gain":
                denom, num = target - float(start_w), float(latest_w) - float(start_w)
            else:
                denom, num = float(start_w) - target, float(start_w) - float(latest_w)
            if denom:
                pct = max(0, min(100, int(round(num / denom * 100))))
        weight_goal = {
            "goal_type": prof.goal_type or "",
            "target_weight_kg": target,
            "start_weight_kg": float(start_w) if isinstance(start_w, (int, float)) else None,
            "latest_weight_kg": latest_w,
            "weekly_rate_kg": prof.weekly_rate_kg,
            "progress_pct": pct,
        }

    # last 7 local days: kcal, protein, meals, steps
    start_day = today - timedelta(days=6)
    b_start, _ = day_bounds(start_day, tz_name)
    _, b_end = day_bounds(today, tz_name)
    buckets: dict[str, dict] = {
        (start_day + timedelta(days=i)).isoformat(): {"kcal": 0.0, "protein_g": 0.0, "meals": 0}
        for i in range(7)
    }
    for m in session.exec(
        select(MealLog).where(MealLog.user_id == user.id, MealLog.eaten_at >= b_start, MealLog.eaten_at < b_end)
    ).all():
        eaten = _to_utc(m.eaten_at) or _to_utc(m.created_at)
        if eaten is None:
            continue
        key = eaten.astimezone(tz).date().isoformat()
        if key in buckets:
            buckets[key]["kcal"] += float(m.kcal or 0)
            buckets[key]["protein_g"] += float(m.protein_g or 0)
            buckets[key]["meals"] += 1
    steps_rows = session.exec(
        select(StepLog).where(
            StepLog.user_id == user.id,
            StepLog.day >= start_day.isoformat(),
            StepLog.day <= today.isoformat(),
        )
    ).all()
    steps_map = {s.day: int(s.steps) for s in steps_rows}
    day_series = [
        {
            "day": d,
            "label": d[5:],
            "kcal": round(v["kcal"], 1),
            "protein_g": round(v["protein_g"], 1),
            "meals": v["meals"],
            "steps": steps_map.get(d),
        }
        for d, v in sorted(buckets.items())
    ]

    # weight trend (last 30 days, chronological)
    w_start = today - timedelta(days=29)
    wb, _ = day_bounds(w_start, tz_name)
    weight_rows = session.exec(
        select(WeightLog)
        .where(WeightLog.user_id == user.id, WeightLog.created_at >= wb, WeightLog.created_at < b_end)
        .order_by(WeightLog.created_at.asc())
    ).all()
    weight_series = []
    for w in weight_rows:
        ts = _to_utc(w.created_at)
        if ts is None:
            continue
        weight_series.append({"day": ts.astimezone(tz).date().isoformat(), "kg": round(float(w.weight_kg), 1)})

    return {
        "day": stats["day"],
        "today": {**stats, "steps": steps_today},
        "steps_today": steps_today,
        "profile_complete": profile_complete,
        "targets": targets,
        "weight_goal": weight_goal,
        "series": {"days": day_series, "weight": weight_series},
    }


@app.get("/api/chat/sessions")
async def chat_sessions(user: User = Depends(current_user), session: Session = Depends(get_session)) -> dict:
    grouped = session.exec(
        select(ChatLog.session_id, func.max(ChatLog.created_at), func.count(ChatLog.id))
        .where(ChatLog.user_id == user.id)
        .group_by(ChatLog.session_id)
    ).all()
    out = []
    for sid, last_at, cnt in grouped:
        last = session.exec(
            select(ChatLog)
            .where(ChatLog.user_id == user.id, ChatLog.session_id == sid)
            .order_by(ChatLog.created_at.desc(), ChatLog.id.desc())
            .limit(1)
        ).first()
        preview = (last.content or "").replace("\n", " ").strip()[:56] if last else ""
        out.append(
            {
                "session_id": sid,
                "count": int(cnt),
                "preview": preview,
                "role": last.role if last else "",
                "updated_at": _iso(last_at),
            }
        )
    out.sort(key=lambda x: x["updated_at"] or "", reverse=True)
    return {"sessions": out[:20]}


@app.get("/api/export.csv")
async def export_csv(user: User = Depends(current_user), session: Session = Depends(get_session)) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["WeightMate AI 数据导出", f"账号: {user.username}", f"导出时间: {_iso(now())}"])
    writer.writerow([])
    writer.writerow(["饮食记录"])
    writer.writerow(["时间(UTC)", "食物", "热量kcal", "蛋白g", "碳水g", "脂肪g", "餐次", "来源"])
    for m in session.exec(select(MealLog).where(MealLog.user_id == user.id).order_by(MealLog.created_at.desc())).all():
        writer.writerow([_iso(m.eaten_at or m.created_at), m.food_name, m.kcal, m.protein_g, m.carbs_g, m.fat_g, m.meal_type, m.source])
    writer.writerow([])
    writer.writerow(["体重记录"])
    writer.writerow(["时间(UTC)", "体重kg", "备注", "来源"])
    for w in session.exec(select(WeightLog).where(WeightLog.user_id == user.id).order_by(WeightLog.created_at.desc())).all():
        writer.writerow([_iso(w.created_at), w.weight_kg, w.note, w.source])
    writer.writerow([])
    writer.writerow(["运动记录"])
    writer.writerow(["开始时间(UTC)", "运动", "时长min", "强度", "消耗kcal", "备注", "来源"])
    for e in session.exec(select(ExerciseLog).where(ExerciseLog.user_id == user.id).order_by(ExerciseLog.created_at.desc())).all():
        writer.writerow([_iso(e.started_at or e.created_at), e.activity, e.duration_min, e.intensity, e.kcal_burned, e.note, e.source])
    writer.writerow([])
    writer.writerow(["每日步数"])
    writer.writerow(["日期", "步数", "来源"])
    for s in session.exec(select(StepLog).where(StepLog.user_id == user.id).order_by(StepLog.day.desc())).all():
        writer.writerow([s.day, s.steps, s.source])
    data = "\ufeff" + buf.getvalue()
    filename = f"weightmate-{today_local(user_tz_name(session, user.id)).isoformat()}.csv"
    return StreamingResponse(
        iter([data.encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

# ---------------------------------------------------------------------------
# 手机 ↔ 电脑双向同步（POST /api/sync）
# ---------------------------------------------------------------------------


def _iso(dt: datetime | None) -> str | None:
    """UTC-aware ISO-8601 string so JS `new Date(...)` parses it correctly."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def _doc_ts(value: object) -> datetime:
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return _to_utc(parsed) or now()
        except ValueError:
            pass
    return now()


def _mirror_profile_doc(session: Session, user: User, doc: dict) -> None:
    """Best-effort copy of the app profile doc into user_profiles (for AI tools)."""
    try:
        row = session.exec(select(UserProfile).where(UserProfile.user_id == user.id)).first()
        if row is None:
            row = UserProfile(user_id=user.id)
            session.add(row)
        sex = doc.get("sex")
        if sex in ("male", "female"):
            row.sex = sex
        height = doc.get("heightCm")
        if isinstance(height, (int, float)) and 100 <= float(height) <= 250:
            row.height_cm = float(height)
        act = doc.get("activityLevel")
        if act in ("sedentary", "light", "moderate", "active", "very_active"):
            row.activity_level = act
        tz = doc.get("timezone")
        if isinstance(tz, str) and tz.strip():
            row.timezone = tz.strip()[:40]
        birth = doc.get("birthDate")
        if isinstance(birth, str) and len(birth) >= 4:
            try:
                age = date.today().year - int(birth[:4])
                if 10 <= age <= 120:
                    row.age = age
            except ValueError:
                pass
        name = doc.get("displayName")
        if isinstance(name, str) and name.strip():
            row.display_name = name.strip()[:40]
            display = name.strip()[:40]
            if user.display_name != display and display.lower() != user.username:
                user.display_name = display
                session.add(user)
        row.updated_at = now()
        session.add(row)
    except Exception:  # noqa: BLE001 - mirroring must never fail a sync
        logger.exception("sync: profile mirror failed")


def _mirror_goal_doc(session: Session, user: User, doc: dict) -> None:
    try:
        row = session.exec(select(UserProfile).where(UserProfile.user_id == user.id)).first()
        if row is None:
            row = UserProfile(user_id=user.id)
            session.add(row)
        goal_type = doc.get("type")
        if goal_type in ("lose", "gain", "maintain"):
            row.goal_type = goal_type
        target = doc.get("targetWeightKg")
        if isinstance(target, (int, float)) and 20 <= float(target) <= 400:
            row.target_weight_kg = float(target)
        rate = doc.get("weeklyRateKg")
        if isinstance(rate, (int, float)) and 0 <= float(rate) <= 2:
            row.weekly_rate_kg = float(rate)
        row.updated_at = now()
        session.add(row)
    except Exception:  # noqa: BLE001
        logger.exception("sync: goal mirror failed")


@app.post("/api/sync")
async def sync_all(
    payload: SyncRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Bidirectional merge for the phone app.

    Records are keyed by (user_id, client_id) where client_id is the UUID that
    already exists in the app; the last push wins for a given client_id.
    Deletes arrive as tombstones (client_id per kind). The response always
    returns the full merged lists so the client can reconcile inserts, updates
    and deletes in one pass.
    """
    stamp = now()

    # 1) tombstones
    by_kind: dict[str, list[str]] = {"meal": [], "weight": [], "exercise": []}
    for item in payload.deleted:
        by_kind[item.kind].append(item.client_id)
    for kind, table in (("meal", MealLog), ("weight", WeightLog), ("exercise", ExerciseLog)):
        ids = by_kind[kind]
        if not ids:
            continue
        for row in session.exec(select(table).where(table.user_id == user.id, table.client_id.in_(ids))).all():
            session.delete(row)
    deleted_meal_ids = set(by_kind["meal"])
    deleted_weight_ids = set(by_kind["weight"])
    deleted_exercise_ids = set(by_kind["exercise"])

    # 2) upserts — meals
    meals_by_client = {
        r.client_id: r
        for r in session.exec(select(MealLog).where(MealLog.user_id == user.id, MealLog.client_id != "")).all()
    }
    for item in payload.meals:
        if item.client_id in deleted_meal_ids:
            continue  # a tombstone in the same request always wins
        row = meals_by_client.get(item.client_id)
        when = _to_utc(item.eaten_at) or stamp
        if row is None:
            row = MealLog(
                user_id=user.id,
                client_id=item.client_id,
                food_name=item.food_name,
                kcal=item.kcal,
                protein_g=item.protein_g,
                carbs_g=item.carbs_g,
                fat_g=item.fat_g,
                meal_type=item.meal_type or "meal",
                eaten_at=when,
                confirmed=True,
                source=item.source or "app",
                updated_at=stamp,
                created_at=stamp,
            )
            session.add(row)
            meals_by_client[item.client_id] = row
        else:
            row.food_name = item.food_name
            row.kcal = item.kcal
            row.protein_g = item.protein_g
            row.carbs_g = item.carbs_g
            row.fat_g = item.fat_g
            row.meal_type = item.meal_type or "meal"
            row.eaten_at = when
            row.confirmed = True
            row.source = item.source or "app"
            row.updated_at = stamp
            session.add(row)

    # weights
    weights_by_client = {
        r.client_id: r
        for r in session.exec(select(WeightLog).where(WeightLog.user_id == user.id, WeightLog.client_id != "")).all()
    }
    for item in payload.weights:
        if item.client_id in deleted_weight_ids:
            continue
        row = weights_by_client.get(item.client_id)
        measured = _to_utc(item.measured_at) or stamp
        if row is None:
            row = WeightLog(
                user_id=user.id,
                client_id=item.client_id,
                weight_kg=item.weight_kg,
                note=item.note,
                source=item.source or "app",
                created_at=measured,
                updated_at=stamp,
            )
            session.add(row)
            weights_by_client[item.client_id] = row
        else:
            row.weight_kg = item.weight_kg
            row.note = item.note
            row.created_at = measured
            row.updated_at = stamp
            session.add(row)

    # exercises
    exercises_by_client = {
        r.client_id: r
        for r in session.exec(select(ExerciseLog).where(ExerciseLog.user_id == user.id, ExerciseLog.client_id != "")).all()
    }
    for item in payload.exercises:
        if item.client_id in deleted_exercise_ids:
            continue
        row = exercises_by_client.get(item.client_id)
        started = _to_utc(item.started_at) or stamp
        if row is None:
            row = ExerciseLog(
                user_id=user.id,
                client_id=item.client_id,
                activity=item.activity,
                duration_min=item.duration_min,
                intensity=item.intensity,
                kcal_burned=item.kcal_burned,
                kcal_estimated=False,
                note=item.note,
                source="app",
                started_at=started,
                updated_at=stamp,
            )
            session.add(row)
            exercises_by_client[item.client_id] = row
        else:
            row.activity = item.activity
            row.duration_min = item.duration_min
            row.intensity = item.intensity
            row.kcal_burned = item.kcal_burned
            row.kcal_estimated = False
            row.note = item.note
            row.started_at = started
            row.updated_at = stamp
            session.add(row)

    # 3) profile / goal docs (last-write-wins by updatedAt inside the JSON)
    for key, incoming in (("profile", payload.profile), ("goal", payload.goal)):
        if not isinstance(incoming, dict):
            continue
        doc = session.exec(select(SyncDoc).where(SyncDoc.user_id == user.id, SyncDoc.key == key)).first()
        incoming_ts = _doc_ts(incoming.get("updatedAt"))
        current_ts = _to_utc(doc.updated_at) if doc and doc.updated_at else None
        if doc is None or current_ts is None or incoming_ts >= current_ts:
            payload_json = json.dumps(incoming, ensure_ascii=False)
            if doc is None:
                session.add(SyncDoc(user_id=user.id, key=key, payload_json=payload_json, updated_at=stamp))
            else:
                doc.payload_json = payload_json
                doc.updated_at = stamp
                session.add(doc)
            if key == "profile":
                _mirror_profile_doc(session, user, incoming)
            else:
                _mirror_goal_doc(session, user, incoming)

    session.commit()

    # 4) backfill client_id on legacy rows (records created before sync existed)
    changed = False
    for model in (MealLog, WeightLog, ExerciseLog):
        legacy = session.exec(select(model).where(model.user_id == user.id, model.client_id == "")).all()
        for row in legacy:
            row.client_id = str(uuid.uuid4())
            if row.updated_at is None:
                row.updated_at = row.created_at
            session.add(row)
            changed = True
    if changed:
        session.commit()

    # 5) return the merged truth
    meals = session.exec(
        select(MealLog).where(MealLog.user_id == user.id).order_by(MealLog.eaten_at.desc(), MealLog.created_at.desc())
    ).all()
    weights = session.exec(select(WeightLog).where(WeightLog.user_id == user.id).order_by(WeightLog.created_at.desc())).all()
    exercises = session.exec(
        select(ExerciseLog).where(ExerciseLog.user_id == user.id).order_by(ExerciseLog.created_at.desc())
    ).all()
    docs = {
        d.key: json.loads(d.payload_json)
        for d in session.exec(select(SyncDoc).where(SyncDoc.user_id == user.id)).all()
    }
    return {
        "server_time": stamp.isoformat(),
        "meals": [
            {
                "id": m.id,
                "client_id": m.client_id,
                "food_name": m.food_name,
                "kcal": m.kcal,
                "protein_g": m.protein_g,
                "carbs_g": m.carbs_g,
                "fat_g": m.fat_g,
                "meal_type": m.meal_type,
                "source": m.source,
                "eaten_at": _iso(m.eaten_at or m.created_at),
                "created_at": _iso(m.created_at),
            }
            for m in meals
        ],
        "weights": [
            {
                "id": w.id,
                "client_id": w.client_id,
                "weight_kg": w.weight_kg,
                "note": w.note,
                "source": w.source,
                "measured_at": _iso(w.created_at),
                "created_at": _iso(w.created_at),
            }
            for w in weights
        ],
        "exercises": [
            {
                "id": e.id,
                "client_id": e.client_id,
                "activity": e.activity,
                "duration_min": e.duration_min,
                "intensity": e.intensity,
                "kcal_burned": e.kcal_burned,
                "kcal_estimated": e.kcal_estimated,
                "note": e.note,
                "started_at": _iso(e.started_at or e.created_at),
                "created_at": _iso(e.created_at),
            }
            for e in exercises
        ],
        "profile": docs.get("profile"),
        "goal": docs.get("goal"),
    }
