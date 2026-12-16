"""FastAPI entry point for the WeightMate AI agent backend.

Run locally:  uvicorn app.main:app --reload --port 8003
"""
from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from datetime import date, datetime, time, timedelta

from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session, select

from .agent import run_agent, run_agent_events
from .config import AGENT_DIR, settings
from .db import engine, get_or_create_user, get_session, init_db
from .llm import is_configured as llm_configured
from .models import (
    ChatRequest,
    DailySummary,
    MealCreate,
    MealLog,
    MealOut,
    TodaySummary,
    TokenRequest,
    TokenResponse,
    User,
    VisionFoodResult,
    VisionVideoRequest,
    VisionVideoResult,
    WeightCreate,
    WeightLog,
    WeightOut,
)
from .rag import rag
from .scheduler import generate_daily_summaries, nightly_loop
from .security import current_user, issue_token, verify_token
from .tools import day_bounds, today_summary
from .vision import VisionError, analyze_food_image, analyze_video_frames, read_b64

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("weightmate.agent")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    rag.load()
    task = asyncio.create_task(nightly_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(
    title="WeightMate AI Agent",
    description="Python + FastAPI 的健康管理智能体后端：大模型流式对话、Function Calling、RAG、语音前端、图像/视频识别。",
    version="1.0.0",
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
    }


@app.post("/api/auth/token", response_model=TokenResponse)
async def auth_token(payload: TokenRequest, session: Session = Depends(get_session)) -> TokenResponse:
    username = payload.username.strip().lower()
    get_or_create_user(session, username)
    return TokenResponse(token=issue_token(username), expires_in=settings.token_ttl_seconds)


@app.get("/api/me")
async def me(user: User = Depends(current_user)) -> dict:
    return {"id": user.id, "username": user.username, "display_name": user.display_name}


# ---------------------------------------------------------------------------
# Chat: REST (non-stream / SSE) + WebSocket
# ---------------------------------------------------------------------------


@app.post("/api/chat/stream")
async def chat_stream(
    payload: ChatRequest,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    async def event_generator():
        async for event in run_agent_events(session, user, payload.message, payload.history):
            yield f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"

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
    result = await run_agent(session, user, payload.message, payload.history)
    return {**result, "model": settings.llm_model}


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
            except (json.JSONDecodeError, AttributeError):
                await websocket.send_json({"type": "error", "message": "消息格式错误"})
                continue
            if not message:
                await websocket.send_json({"type": "error", "message": "message 不能为空"})
                continue

            with Session(engine) as session:
                user = get_or_create_user(session, username)
                async for event in run_agent_events(session, user, message, history):
                    await websocket.send_json(event)
    except WebSocketDisconnect:
        return


# ---------------------------------------------------------------------------
# Logs (SQLModel CRUD)
# ---------------------------------------------------------------------------


@app.get("/api/logs/meals", response_model=list[MealOut])
async def list_meals(
    day: date | None = Query(default=None),
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> list[MealLog]:
    query = select(MealLog).where(MealLog.user_id == user.id)
    if day is not None:
        start, end = day_bounds(day)
        query = query.where(MealLog.created_at >= start, MealLog.created_at < end)
    return list(session.exec(query.order_by(MealLog.created_at.desc()).limit(100)).all())


@app.post("/api/logs/meals", response_model=MealOut, status_code=201)
async def create_meal(
    payload: MealCreate,
    user: User = Depends(current_user),
    session: Session = Depends(get_session),
) -> MealLog:
    meal = MealLog(user_id=user.id, source="web", **payload.model_dump())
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
    row = WeightLog(user_id=user.id, weight_kg=payload.weight_kg, source="web")
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


# ---------------------------------------------------------------------------
# Summary (nightly job output + live view)
# ---------------------------------------------------------------------------


@app.get("/api/summary/today")
async def summary_today(user: User = Depends(current_user), session: Session = Depends(get_session)) -> dict:
    stats = today_summary(session, user.id)
    row = session.exec(
        select(DailySummary).where(DailySummary.user_id == user.id, DailySummary.day == stats["day"])
    ).first()
    return {**stats, "nightly_text": row.text if row else None}


@app.post("/api/summary/run")
async def summary_run(user: User = Depends(current_user)) -> dict:
    rows = generate_daily_summaries()
    mine = next((r for r in rows if r["username"] == user.username), None)
    return {"generated": len(rows), "mine": mine}


# ---------------------------------------------------------------------------
# Knowledge (RAG)
# ---------------------------------------------------------------------------


@app.get("/api/knowledge/search")
async def knowledge_search(q: str = Query(min_length=1, max_length=200), k: int = Query(default=3, ge=1, le=5)) -> dict:
    return {"query": q, "hits": rag.search(q, k=k)}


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
            source="vision",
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
