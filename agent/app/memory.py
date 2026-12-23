"""Server-side conversation memory, user profile context and long-term memories.

Short-term: `chat_logs` rows grouped by (user_id, session_id), loaded from the
database so a page refresh or a transport switch keeps the conversation.
Long-term: `user_profiles` (structured facts) and `user_memories` (preferences
the user explicitly confirmed). Model guesses are never written here.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlmodel import Session, select

from .models import ChatLog, ChatSession, User, UserMemory, WeightLog, now
from .private_docs import KIND_LABELS, list_user_docs
from .tools import get_profile_row, local_tzinfo, today_local, user_tz_name

HISTORY_LIMIT = 8
MAX_CONTENT_CHARS = 2000
MEMORY_LIMIT = 12

SEX_LABELS = {"male": "男", "female": "女"}
GOAL_LABELS = {"lose": "减脂", "gain": "增重", "maintain": "维持"}


def resolve_session_id(session_id: str | None) -> str:
    value = (session_id or "").strip()
    return value or "default"


def load_history(session: Session, user_id: int, session_id: str, limit: int = HISTORY_LIMIT) -> list[dict[str, Any]]:
    rows = list(
        session.exec(
            select(ChatLog)
            .where(ChatLog.user_id == user_id, ChatLog.session_id == session_id)
            .order_by(ChatLog.id.desc())
            .limit(limit)
        ).all()
    )
    rows.reverse()
    return [
        {"id": row.id, "role": row.role, "content": str(row.content)[:MAX_CONTENT_CHARS]}
        for row in rows
        if row.role in ("user", "assistant") and row.content
    ]


def _normalize_client_history(history: list[Any] | None, limit: int = HISTORY_LIMIT) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for item in history or []:
        if isinstance(item, dict):
            role, content = item.get("role"), item.get("content")
        else:
            role, content = getattr(item, "role", None), getattr(item, "content", None)
        if role in ("user", "assistant") and content:
            out.append({"role": role, "content": str(content)[:MAX_CONTENT_CHARS]})
    return out[-limit:]


def list_memories(session: Session, user_id: int, limit: int = MEMORY_LIMIT) -> list[UserMemory]:
    return list(
        session.exec(
            select(UserMemory)
            .where(UserMemory.user_id == user_id)
            .order_by(UserMemory.id.desc())
            .limit(limit)
        ).all()
    )


def context_block(session: Session, user: User) -> str:
    """Facts from the database that the model should treat as ground truth."""
    tz_name = user_tz_name(session, user.id)
    now_local = datetime.now(local_tzinfo(tz_name))
    weekday = "一二三四五六日"[now_local.weekday()]
    lines = [
        "## 当前上下文（来自数据库）",
        f"- 当前时间：{now_local.strftime('%Y-%m-%d %H:%M')} 星期{weekday}（时区 {tz_name}）",
        f"- 用户：{user.username}",
    ]
    profile = get_profile_row(session, user.id)
    if profile:
        bits: list[str] = []
        if profile.sex:
            bits.append(f"性别 {SEX_LABELS.get(profile.sex, profile.sex)}")
        if profile.age:
            bits.append(f"年龄 {profile.age}")
        if profile.height_cm:
            bits.append(f"身高 {profile.height_cm:g} cm")
        bits.append(f"活动量 {profile.activity_level}")
        if profile.target_weight_kg:
            bits.append(f"目标体重 {profile.target_weight_kg:g} kg")
        if profile.goal_type:
            bits.append(f"目标 {GOAL_LABELS.get(profile.goal_type, profile.goal_type)}")
        if profile.weekly_rate_kg:
            bits.append(f"每周 {profile.weekly_rate_kg:g} kg")
        if bits:
            lines.append("- 用户资料：" + "，".join(bits))
    latest = session.exec(
        select(WeightLog).where(WeightLog.user_id == user.id).order_by(WeightLog.created_at.desc()).limit(1)
    ).first()
    if latest:
        lines.append(f"- 最新体重记录：{latest.weight_kg:g} kg（{latest.created_at.astimezone(local_tzinfo(tz_name)).date().isoformat()}）")
    memories = list_memories(session, user.id)
    if memories:
        lines.append("- 用户确认过的长期偏好/目标：")
        for item in reversed(memories):
            lines.append(f"  - [{item.kind}] {item.content}")
    lines.append(f"- 今天（用户本地日）：{today_local(tz_name).isoformat()}")
    docs = list_user_docs(session, user.id, limit=10)
    if docs:
        lines.append("- 用户私有资料（仅本人可见，已解析原文；需要细节时调用 search_my_documents 检索）：")
        for d in docs:
            meta = f"  - 《{d.title}》[{KIND_LABELS.get(d.kind, d.kind)}] {d.text_chars} 字 / {d.chunks_count} 段"
            if d.filename:
                meta += f"（{d.filename}）"
            lines.append(meta)
        lines.append(
            "  - 涉及体检指标、术后康复步骤、医生/康复师计划时，先调用 search_my_documents 查原文并注明《文件名》；"
            "严格按资料原文给步骤与限制，不编造数值或诊断，不替代主诊医生意见；异常症状建议就医。"
        )
    lines.append("- 以上是真实数据；资料缺失时不要假设，需要时先询问用户。")
    return "\n".join(lines)


def build_messages(
    session: Session,
    user: User,
    message: str,
    history: list[Any] | None,
    session_id: str,
    system_prompt: str,
    limit: int = HISTORY_LIMIT,
) -> list[dict[str, Any]]:
    """System prompt + DB context + server history (fallback: client history) + user turn."""
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system_prompt + "\n\n" + context_block(session, user)}
    ]
    prior = load_history(session, user.id, session_id, limit=limit)
    if not prior:
        prior = _normalize_client_history(history, limit=limit)
    for item in prior[-limit:]:
        messages.append({"role": item["role"], "content": item["content"]})
    messages.append({"role": "user", "content": message})
    return messages


def save_turn(
    session: Session,
    user_id: int,
    session_id: str,
    user_message: str,
    assistant_message: str,
) -> tuple[int | None, int | None]:
    """Persists the turn and returns (user_log_id, assistant_log_id)."""
    user_log = ChatLog(
        user_id=user_id, session_id=session_id, role="user", content=user_message[:MAX_CONTENT_CHARS]
    )
    assistant_log = ChatLog(
        user_id=user_id, session_id=session_id, role="assistant", content=assistant_message[:8000]
    )
    session.add(user_log)
    session.add(assistant_log)
    row = session.exec(
        select(ChatSession).where(ChatSession.user_id == user_id, ChatSession.session_id == session_id)
    ).first()
    if row is None:
        row = ChatSession(user_id=user_id, session_id=session_id)
    row.summary = assistant_message.strip().replace("\n", " ")[:160]
    row.updated_at = now()
    session.add(row)
    session.commit()
    return user_log.id, assistant_log.id


def delete_message(session: Session, user_id: int, message_id: int) -> bool:
    """Deletes one chat message owned by the user. Returns False when it does not exist."""
    row = session.get(ChatLog, message_id)
    if row is None or row.user_id != user_id:
        return False
    session_id = row.session_id
    session.delete(row)
    session.commit()
    remaining = session.exec(
        select(ChatLog.id).where(ChatLog.user_id == user_id, ChatLog.session_id == session_id).limit(1)
    ).first()
    chat_session = session.exec(
        select(ChatSession).where(ChatSession.user_id == user_id, ChatSession.session_id == session_id)
    ).first()
    if remaining is None:
        if chat_session is not None:
            session.delete(chat_session)
            session.commit()
    elif chat_session is not None:
        chat_session.updated_at = now()
        session.add(chat_session)
        session.commit()
    return True


def clear_session(session: Session, user_id: int, session_id: str) -> int:
    rows = list(
        session.exec(
            select(ChatLog).where(ChatLog.user_id == user_id, ChatLog.session_id == session_id)
        ).all()
    )
    for row in rows:
        session.delete(row)
    win = session.exec(
        select(ChatSession).where(ChatSession.user_id == user_id, ChatSession.session_id == session_id)
    ).first()
    if win is not None:
        session.delete(win)
    session.commit()
    return len(rows)
