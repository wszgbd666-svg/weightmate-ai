"""Agent loop: streamed tool planning (with user confirmation for writes), then a streamed answer.

Events emitted by `run_agent_events` (same shape over SSE and WebSocket):
  {"type": "tool", ...}       a read tool finished (has ok / result)
  {"type": "confirm", ...}    a write tool is pending; the user must approve it
  {"type": "citation", ...}   one knowledge-base hit used as a source
  {"type": "delta", "text"}   streamed answer tokens
  {"type": "done", ...}       final reply + traces
"""
from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from typing import Any

from sqlmodel import Session

from .llm import LLMError, chat_once, chat_stream
from .memory import build_messages, resolve_session_id, save_turn
from .models import User
from .security import issue_confirm_token
from .tools import (
    CONFIRM_TTL_SECONDS,
    TOOL_SCHEMAS,
    WRITE_TOOLS,
    ToolError,
    build_preview,
    execute_tool,
    parse_tool_arguments,
    validate_tool_args,
)

logger = logging.getLogger("weightmate.agent")

SYSTEM_PROMPT = """你是 WeightMate AI，一位可靠、温和的健康管理智能体。你可以通过工具读写用户的真实健康数据，不要只凭记忆回答。

## 工具使用规则
- 记录类工具（log_meal / log_weight / add_exercise_record / update_user_profile / remember_preference）：调用后系统会向用户展示确认卡片，只有用户点击「确认」才会真正写入。工具返回 status="pending_user_confirmation" 时，只告诉用户「请在下方卡片确认」，绝对不要说「已记录」「已保存」「已完成」。
- 查询类：今天吃了什么用 today_summary 或 get_meal_history；「最近体重下降了吗 / 趋势」必须用 get_weight_history；每日热量与营养结构用 analyze_daily_calories；步数用 get_step_count；用户资料用 get_user_profile；生成每日总结用 generate_daily_summary。
- 需要多个数据时可在同一轮连续调用多个工具，拿到真实结果后再回答。
- 工具返回 ok=false 时，如实告诉用户失败原因，不得编造成功或数据；缺参时根据提示修正后再试一次。
- 份量或热量不确定时，先问用户（如「一碗米饭大约多少克」）或给出明确标注的估算区间；AI 估算不是实测数据。

## 用户私有资料（体检报告 / 术后康复计划等）
- 用户可能在网页「我的私有资料」上传自己的体检报告、化验单、术后康复计划、饮食/训练方案（仅本人可见，已解析成原文）。
- 当问题涉及「我的报告 / 体检指标 / 手术后康复 / 医生或康复师给的计划 / 根据我上传的资料 / 下一步怎么做」时，必须先用 search_my_documents 检索当前用户的资料原文，再回答。
- 回答要注明依据《文件名》与资料中的原话/数值；资料没有写的不要编造，不得把一般建议说成医生医嘱；资料之间的冲突以更近期的报告/主诊医生意见为准并提醒用户核对。
- 命中术后/康复资料时按资料的分阶段与限制给步骤；有异常疼痛、肿胀、发热、伤口渗液等情况建议暂停并联系主诊医生或康复师。
- 若 hits 为空或用户尚未上传资料：如实说明，提示可在「我的私有资料」上传，不要假装读过文件。

## 知识检索
- 回答营养、运动、中医体质、养生功法、日常管理问题前，先调用 search_knowledge。
- 若返回 low_confidence=true 或 hits 为空：直说「知识库没有覆盖这方面内容，我不确定」，不得编造来源。
- 只能引用工具返回的 source，写成「参考：<source>」；不要引用不存在的资料。
- 区分传统中医养生理论与现代医学证据：中医体质/功法内容要说明属于传统养生参考。

## 安全边界
- 不诊断疾病、不推荐药物或剂量、不建议自行停药；涉及疾病、用药、异常指标或红旗症状（胸痛胸闷、晕厥、黑便、不明原因快速消瘦等）时，建议尽快就医。
- 不建议低于 1200 kcal（女）/1500 kcal（男）的极低热量饮食；不鼓励催吐、导泻、断食超过 16 小时或补偿性节食。
- 不对体重或身材做羞辱性评价；单日体重波动属于噪声，看 7 日均值趋势。
- 用户表现出进食障碍倾向时，停止给热量目标并建议寻求专业帮助。

## 风格
- 使用用户的语言（中文或英文），简洁、具体、可执行；一般不超过 200 字。
- 给出数字时引用工具返回的真实数据；不确定就直说不知道。
- 用户没有明确说的话，不要当成事实记下来。"""

MAX_TOOL_ROUNDS = 4


def _normalize_tool_call(tc: dict[str, Any]) -> tuple[str, str, dict[str, Any], str]:
    """Supports both a full tool_call dict and a simplified one from tests."""
    call_id = tc.get("id") or f"call_{tc.get('function', {}).get('name', 'tool')}"
    fn = tc.get("function") or {}
    name = str(fn.get("name") or tc.get("name") or "")
    raw_args = fn.get("arguments", tc.get("arguments", "{}"))
    if isinstance(raw_args, str):
        args = parse_tool_arguments(raw_args)
    elif isinstance(raw_args, dict):
        args = raw_args
    else:
        args = {}
    return call_id, name, args, json.dumps(args, ensure_ascii=False)


def _new_state() -> dict[str, list[dict[str, Any]]]:
    return {"trace": [], "citations": [], "pending": []}


async def _plan_tools(
    session: Session,
    user_id: int,
    messages: list[dict[str, Any]],
    state: dict[str, list[dict[str, Any]]],
) -> AsyncIterator[dict[str, Any]]:
    """Run tool-calling rounds, yielding events as each tool finishes.

    Read tools execute immediately. Write tools are validated, signed into a
    confirmation token and yielded as a `confirm` event; they are NOT executed
    here, so the model can never write on its own.
    """
    for _round in range(MAX_TOOL_ROUNDS):
        msg = await chat_once(messages, tools=TOOL_SCHEMAS)
        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            break

        messages.append(
            {
                "role": "assistant",
                "content": msg.get("content") or "",
                "tool_calls": [
                    {"id": tc.get("id"), "type": "function", "function": tc.get("function", {})}
                    for tc in tool_calls
                ],
            }
        )
        for tc in tool_calls:
            call_id, name, args, _ = _normalize_tool_call(tc)
            if name in WRITE_TOOLS:
                try:
                    model = validate_tool_args(name, args)
                except ToolError as exc:
                    result: dict[str, Any] = {
                        "ok": False,
                        "error_code": exc.code,
                        "error": exc.message,
                        **({"hint": exc.hint} if exc.hint else {}),
                    }
                    state["trace"].append({"name": name, "arguments": args, "ok": False, "result": result})
                    yield {"type": "tool", "name": name, "arguments": args, "ok": False, "result": result}
                else:
                    token = issue_confirm_token({"u": user_id, "n": name, "a": args}, CONFIRM_TTL_SECONDS)
                    preview = build_preview(name, model)
                    event = {
                        "type": "confirm",
                        "token": token,
                        "tool": name,
                        "arguments": args,
                        "preview": preview,
                    }
                    state["pending"].append(event)
                    result = {
                        "ok": False,
                        "status": "pending_user_confirmation",
                        "message": "已向用户展示确认卡片，等待用户点击「确认」。现在不要声称已记录或已完成。",
                        "preview": preview,
                    }
                    state["trace"].append(
                        {"name": name, "arguments": args, "ok": True, "pending": True, "result": result}
                    )
                    yield event
            else:
                result = await execute_tool(session, user_id, name, args)
                ok = bool(result.get("ok", True))
                state["trace"].append({"name": name, "arguments": args, "ok": ok, "result": result})
                yield {"type": "tool", "name": name, "arguments": args, "ok": ok, "result": result}
                if name == "search_knowledge" and isinstance(result, dict):
                    for hit in result.get("hits") or []:
                        citation = {
                            "source": hit.get("source", ""),
                            "snippet": hit.get("snippet", ""),
                            "score": float(hit.get("score", 0)),
                        }
                        state["citations"].append(citation)
                        yield {"type": "citation", **citation}
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": json.dumps(result, ensure_ascii=False)[:4000],
                }
            )


def _fallback_reply(message: str) -> str:
    return (
        "抱歉，AI 服务暂时不可用，请稍后再试。"
        "你仍然可以在页面上直接使用「今天吃了什么」快速记录，或点击「查看今日汇总」查看数据。"
    )


async def run_agent(
    session: Session,
    user: User,
    message: str,
    history: list[Any],
    session_id: str | None = None,
) -> dict[str, Any]:
    """Non-streaming variant used by /api/chat and WebSocket."""
    sid = resolve_session_id(session_id)
    messages = build_messages(session, user, message, history, sid, SYSTEM_PROMPT)
    state = _new_state()
    try:
        async for _event in _plan_tools(session, user.id, messages, state):
            pass
        parts: list[str] = []
        async for delta in chat_stream(messages):
            parts.append(delta)
        reply = "".join(parts).strip() or _fallback_reply(message)
    except LLMError as exc:
        reply = f"{_fallback_reply(message)}（{exc}）"
        state = _new_state()
    except Exception:  # noqa: BLE001 - never leak a 500 to the chat client
        logger.exception("run_agent failed for user %s", user.id)
        session.rollback()
        reply = _fallback_reply(message)
        state = _new_state()

    user_message_id, assistant_message_id = save_turn(session, user.id, sid, message, reply)
    return {
        "reply": reply,
        "tool_calls": state["trace"],
        "citations": state["citations"],
        "pending": state["pending"],
        "user_message_id": user_message_id,
        "assistant_message_id": assistant_message_id,
    }


async def run_agent_events(
    session: Session,
    user: User,
    message: str,
    history: list[Any],
    session_id: str | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Streaming variant used by /api/chat/stream (SSE) and WebSocket.

    Emits dicts: {"type": "tool"|"confirm"|"citation"|"delta"|"done", ...}
    """
    sid = resolve_session_id(session_id)
    messages = build_messages(session, user, message, history, sid, SYSTEM_PROMPT)
    state = _new_state()
    parts: list[str] = []

    try:
        async for event in _plan_tools(session, user.id, messages, state):
            yield event
        async for delta in chat_stream(messages):
            parts.append(delta)
            yield {"type": "delta", "text": delta}
    except LLMError as exc:
        fallback = f"{_fallback_reply(message)}（{exc}）"
        parts = [fallback]
        yield {"type": "delta", "text": fallback}
    except Exception:  # noqa: BLE001 - report a readable fallback instead of breaking the stream
        logger.exception("run_agent_events failed for user %s", user.id)
        session.rollback()
        fallback = _fallback_reply(message)
        parts = [fallback]
        yield {"type": "delta", "text": fallback}

    reply = "".join(parts).strip() or _fallback_reply(message)
    user_message_id: int | None = None
    assistant_message_id: int | None = None
    try:
        user_message_id, assistant_message_id = save_turn(session, user.id, sid, message, reply)
    except Exception:  # noqa: BLE001 - a logging failure must not lose the reply
        logger.exception("saving chat turn failed for user %s", user.id)
        session.rollback()
    yield {
        "type": "done",
        "reply": reply,
        "tool_calls": state["trace"],
        "citations": state["citations"],
        "pending": state["pending"],
        "user_message_id": user_message_id,
        "assistant_message_id": assistant_message_id,
    }
