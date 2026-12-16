"""SQLModel tables and Pydantic request/response schemas."""
from __future__ import annotations

from datetime import datetime, timezone

from pydantic import BaseModel, Field
from sqlmodel import Field as SQLField
from sqlmodel import SQLModel


def now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# 数据库表（SQLModel）
# ---------------------------------------------------------------------------


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: int | None = SQLField(default=None, primary_key=True)
    username: str = SQLField(index=True, unique=True)
    display_name: str = SQLField(default="")
    created_at: datetime = SQLField(default_factory=now)


class MealLog(SQLModel, table=True):
    __tablename__ = "meal_logs"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    food_name: str
    kcal: float
    protein_g: float = SQLField(default=0)
    carbs_g: float = SQLField(default=0)
    fat_g: float = SQLField(default=0)
    meal_type: str = SQLField(default="meal")
    source: str = SQLField(default="chat")
    created_at: datetime = SQLField(default_factory=now)


class WeightLog(SQLModel, table=True):
    __tablename__ = "weight_logs"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    weight_kg: float
    source: str = SQLField(default="chat")
    created_at: datetime = SQLField(default_factory=now)


class ChatLog(SQLModel, table=True):
    __tablename__ = "chat_logs"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    role: str  # user | assistant
    content: str
    created_at: datetime = SQLField(default_factory=now)


class DailySummary(SQLModel, table=True):
    __tablename__ = "daily_summaries"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    day: str = SQLField(index=True)  # YYYY-MM-DD
    kcal: float = SQLField(default=0)
    protein_g: float = SQLField(default=0)
    meals: int = SQLField(default=0)
    text: str = SQLField(default="")
    created_at: datetime = SQLField(default_factory=now)


# ---------------------------------------------------------------------------
# API 请求 / 响应模型（Pydantic）
# ---------------------------------------------------------------------------


class TokenRequest(BaseModel):
    username: str = Field(min_length=2, max_length=32, examples=["demo"])


class TokenResponse(BaseModel):
    token: str
    token_type: str = "bearer"
    expires_in: int


class ChatMessage(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=20)


class ToolCallInfo(BaseModel):
    name: str
    arguments: dict
    result: dict | str | list | None = None


class Citation(BaseModel):
    source: str
    snippet: str
    score: float


class ChatResponse(BaseModel):
    reply: str
    tool_calls: list[ToolCallInfo] = Field(default_factory=list)
    citations: list[Citation] = Field(default_factory=list)
    model: str


class MealCreate(BaseModel):
    food_name: str = Field(min_length=1, max_length=120)
    kcal: float = Field(ge=0, le=5000)
    protein_g: float = Field(default=0, ge=0, le=500)
    carbs_g: float = Field(default=0, ge=0, le=1000)
    fat_g: float = Field(default=0, ge=0, le=500)
    meal_type: str = Field(default="meal", max_length=20)


class MealOut(BaseModel):
    id: int
    food_name: str
    kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    meal_type: str
    source: str
    created_at: datetime


class WeightCreate(BaseModel):
    weight_kg: float = Field(gt=20, lt=400)


class WeightOut(BaseModel):
    id: int
    weight_kg: float
    created_at: datetime


class TodaySummary(BaseModel):
    day: str
    kcal: float
    protein_g: float
    meals: int
    latest_weight_kg: float | None = None


class VisionFoodResult(BaseModel):
    dish: str
    kcal: float
    protein_g: float = 0
    carbs_g: float = 0
    fat_g: float = 0
    confidence: float = 0.5
    advice: str = ""
    raw: str = ""


class VisionFrameInput(BaseModel):
    mime: str = Field(default="image/jpeg", max_length=32)
    data: str = Field(min_length=32)  # base64，不带 data: 前缀


class VisionVideoRequest(BaseModel):
    frames: list[VisionFrameInput] = Field(min_length=1, max_length=6)
    question: str = Field(default="", max_length=300)


class VisionVideoResult(BaseModel):
    frames: list[dict]
    summary: str
