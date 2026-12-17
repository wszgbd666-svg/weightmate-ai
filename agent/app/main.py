"""FastAPI entry point for the WeightMate AI agent backend.

Run locally:  uvicorn app.main:app --reload --port 8003
"""
from __future__ import annotations

import asyncio
import hmac
import json
import logging
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, time, timedelta, timezone

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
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
from .memory import clear_session, load_history, resolve_session_id
from .models import (
    ChatRequest,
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
    row.updated_at = now()
    session.add(row)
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
