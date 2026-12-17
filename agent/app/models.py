"""SQLModel tables and Pydantic request/response schemas."""
from __future__ import annotations

from datetime import date, datetime, timezone

from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import Field as SQLField
from sqlmodel import SQLModel, UniqueConstraint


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
    # PBKDF2-SHA256 hash ("pbkdf2_sha256$iter$salt$digest"); empty for legacy/demo accounts.
    password_hash: str = SQLField(default="", max_length=255)
    created_at: datetime = SQLField(default_factory=now)


class UserProfile(SQLModel, table=True):
    __tablename__ = "user_profiles"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", unique=True, index=True)
    sex: str = SQLField(default="")  # male | female | ""
    age: int | None = SQLField(default=None)
    height_cm: float | None = SQLField(default=None)
    activity_level: str = SQLField(default="light")
    target_weight_kg: float | None = SQLField(default=None)
    goal_type: str = SQLField(default="")  # lose | gain | maintain | ""
    weekly_rate_kg: float | None = SQLField(default=None)
    timezone: str = SQLField(default="Asia/Shanghai")
    updated_at: datetime = SQLField(default_factory=now)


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
    eaten_at: datetime | None = SQLField(default=None)
    confirmed: bool = SQLField(default=False)
    created_at: datetime = SQLField(default_factory=now)


class WeightLog(SQLModel, table=True):
    __tablename__ = "weight_logs"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    weight_kg: float
    note: str = SQLField(default="")
    source: str = SQLField(default="chat")
    created_at: datetime = SQLField(default_factory=now)


class ExerciseLog(SQLModel, table=True):
    __tablename__ = "exercise_logs"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    activity: str
    duration_min: int
    intensity: str = SQLField(default="moderate")
    kcal_burned: float = SQLField(default=0)
    kcal_estimated: bool = SQLField(default=False)
    note: str = SQLField(default="")
    source: str = SQLField(default="agent")
    started_at: datetime | None = SQLField(default=None)
    created_at: datetime = SQLField(default_factory=now)


class StepLog(SQLModel, table=True):
    __tablename__ = "step_logs"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_step_logs_user_day"),)

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    day: str = SQLField(index=True)  # YYYY-MM-DD（用户本地日）
    steps: int = SQLField(default=0)
    source: str = SQLField(default="manual")
    updated_at: datetime = SQLField(default_factory=now)


class ChatLog(SQLModel, table=True):
    __tablename__ = "chat_logs"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    session_id: str = SQLField(default="default", index=True)
    role: str  # user | assistant
    content: str
    created_at: datetime = SQLField(default_factory=now)


class ChatSession(SQLModel, table=True):
    __tablename__ = "chat_sessions"
    __table_args__ = (UniqueConstraint("user_id", "session_id", name="uq_chat_session"),)

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    session_id: str = SQLField(index=True)
    summary: str = SQLField(default="")
    updated_at: datetime = SQLField(default_factory=now)


class UserMemory(SQLModel, table=True):
    __tablename__ = "user_memories"

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    kind: str = SQLField(default="preference")  # preference | goal | restriction | other
    content: str
    source: str = SQLField(default="user_confirmed")
    created_at: datetime = SQLField(default_factory=now)
    updated_at: datetime = SQLField(default_factory=now)


class DailySummary(SQLModel, table=True):
    __tablename__ = "daily_summaries"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_daily_summary_user_day"),)

    id: int | None = SQLField(default=None, primary_key=True)
    user_id: int = SQLField(foreign_key="users.id", index=True)
    day: str = SQLField(index=True)  # YYYY-MM-DD
    kcal: float = SQLField(default=0)
    protein_g: float = SQLField(default=0)
    meals: int = SQLField(default=0)
    text: str = SQLField(default="")
    payload_json: str = SQLField(default="{}")
    missing: str = SQLField(default="")
    created_at: datetime = SQLField(default_factory=now)


# ---------------------------------------------------------------------------
# API 请求 / 响应模型（Pydantic）
# ---------------------------------------------------------------------------


class TokenRequest(BaseModel):
    username: str = Field(min_length=2, max_length=32, pattern=r"^[A-Za-z0-9_.\-]+$", examples=["demo"])
    # 只有 demo 免密；其他用户名是否可用取决于 USER_PASSWORDS / ALLOW_FREE_SIGNUP（见 /api/auth/token）
    password: str | None = Field(default=None, max_length=128)


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=20, pattern=r"^[A-Za-z0-9_]+$")
    password: str = Field(min_length=6, max_length=128)
    display_name: str = Field(default="", max_length=40)


class LoginRequest(BaseModel):
    username: str = Field(min_length=2, max_length=32, pattern=r"^[A-Za-z0-9_.\-]+$")
    password: str = Field(min_length=1, max_length=128)


class TokenResponse(BaseModel):
    token: str
    token_type: str = "bearer"
    expires_in: int
    username: str = ""
    display_name: str = ""


class ChatMessage(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=20)
    session_id: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9_\-]+$")


class ConfirmRequest(BaseModel):
    token: str = Field(min_length=10, max_length=4096)
    approve: bool = True


class MemoryCreate(BaseModel):
    kind: str = Field(default="preference", pattern="^(preference|goal|restriction|other)$")
    content: str = Field(min_length=2, max_length=200)


class MemoryOut(BaseModel):
    id: int
    kind: str
    content: str
    source: str
    created_at: datetime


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
    pending: list[dict] = Field(default_factory=list)
    model: str


class MealCreate(BaseModel):
    food_name: str = Field(min_length=1, max_length=120)
    kcal: float = Field(ge=0, le=5000)
    protein_g: float = Field(default=0, ge=0, le=500)
    carbs_g: float = Field(default=0, ge=0, le=1000)
    fat_g: float = Field(default=0, ge=0, le=500)
    meal_type: str = Field(default="meal", max_length=20)
    eaten_at: datetime | None = None
    # 来源只允许 web / vision，由服务端写入 source 字段
    source: str = Field(default="web", pattern="^(web|vision)$")


class MealUpdate(BaseModel):
    food_name: str | None = Field(default=None, min_length=1, max_length=120)
    kcal: float | None = Field(default=None, ge=0, le=5000)
    protein_g: float | None = Field(default=None, ge=0, le=500)
    carbs_g: float | None = Field(default=None, ge=0, le=1000)
    fat_g: float | None = Field(default=None, ge=0, le=500)
    meal_type: str | None = Field(default=None, max_length=20)
    eaten_at: datetime | None = None


class MealOut(BaseModel):
    id: int
    food_name: str
    kcal: float
    protein_g: float
    carbs_g: float
    fat_g: float
    meal_type: str
    source: str
    eaten_at: datetime | None = None
    confirmed: bool = False
    created_at: datetime


class WeightCreate(BaseModel):
    weight_kg: float = Field(gt=20, lt=400)
    note: str = Field(default="", max_length=120)


class WeightUpdate(BaseModel):
    weight_kg: float | None = Field(default=None, gt=20, lt=400)
    note: str | None = Field(default=None, max_length=120)


class WeightOut(BaseModel):
    id: int
    weight_kg: float
    note: str = ""
    source: str = "web"
    created_at: datetime


class ExerciseCreate(BaseModel):
    activity: str = Field(min_length=1, max_length=40)
    duration_min: int = Field(ge=1, le=600)
    intensity: str = Field(default="moderate", pattern="^(low|moderate|high)$")
    kcal_burned: float | None = Field(default=None, ge=0, le=5000)
    note: str = Field(default="", max_length=200)
    started_at: datetime | None = None


class ExerciseOut(BaseModel):
    id: int
    activity: str
    duration_min: int
    intensity: str
    kcal_burned: float
    kcal_estimated: bool
    note: str = ""
    started_at: datetime | None = None
    source: str
    created_at: datetime


class StepsUpsert(BaseModel):
    day: date | None = None
    steps: int = Field(ge=0, le=200000)


class StepsOut(BaseModel):
    day: str
    steps: int | None = None
    source: str | None = None


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sex: str | None = Field(default=None, pattern="^(male|female)$")
    age: int | None = Field(default=None, ge=10, le=120)
    height_cm: float | None = Field(default=None, ge=100, le=250)
    activity_level: str | None = Field(
        default=None, pattern="^(sedentary|light|moderate|active|very_active)$"
    )
    target_weight_kg: float | None = Field(default=None, ge=20, le=400)
    goal_type: str | None = Field(default=None, pattern="^(lose|gain|maintain)$")
    weekly_rate_kg: float | None = Field(default=None, ge=0, le=1.5)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)


class ProfileOut(BaseModel):
    sex: str = ""
    age: int | None = None
    height_cm: float | None = None
    activity_level: str = "light"
    target_weight_kg: float | None = None
    goal_type: str = ""
    weekly_rate_kg: float | None = None
    timezone: str = "Asia/Shanghai"


class TodaySummary(BaseModel):
    day: str
    kcal: float
    protein_g: float
    meals: int
    latest_weight_kg: float | None = None


class ReportOut(BaseModel):
    day: str
    kcal: float
    protein_g: float
    meals: int
    text: str
    payload: dict = Field(default_factory=dict)
    missing: list[str] = Field(default_factory=list)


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
    activity: dict = Field(default_factory=dict)       # {is_exercise, name, confidence}
    issues: list[str] = Field(default_factory=list)    # 动作/场景里观察到的问题
    suggestions: list[str] = Field(default_factory=list)
    confidence: float = 0.0
    disclaimer: str = "以上为 AI 对关键帧的估算与观察，不是专业动作评估或医疗建议；无法从画面确认的信息已标注不确定。"
