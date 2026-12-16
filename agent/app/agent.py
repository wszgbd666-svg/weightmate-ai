"""Agent loop: tool planning (non-stream) followed by a streamed final answer."""
from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

from sqlmodel import Session

from .llm import LLMError, chat_once, chat_stream
from .models import ChatLog, User
from .tools import TOOL_SCHEMAS, execute_tool, parse_tool_arguments

SYSTEM_PROMPT = """你是 WeightMate AI，一位可靠、温和的健康管理智能体。

## 工作方式
- 需要记录或查询用户的饮食/体重时，必须调用工具（log_meal / log_weight / today_summary），不得编造数字。
- 回答营养、体质、养生功法等专业问题时，先调用 search_knowledge 检索知识库，再结合检索结果作答，并在回答末尾用「参考：」列出用到的来源标题。
- 计算每日消耗或给热量目标时，可以使用 calculate_bmr。

## 安全边界
- 不诊断疾病、不推荐药物或剂量；遇到明显医疗问题要建议就医。
- 不建议低于 1200 kcal（女）/1500 kcal（男）的极低热量饮食或催吐、断食超过 16 小时。
- 不对体重或身材做羞辱性评价；单日体重波动属于噪声，看 7 日均值趋势。
- 用户表现出进食障碍倾向时，停止给热量目标，建议寻求专业帮助。

## 风格
- 使用用户的语言（中文或英文），简洁、具体、可执行。
- 给出数字时引用用户自己的真实数据；不确定就直说不知道。
- 回答一般不超过 200 字，除非用户要求详细方案。"""

MAX_TOOL_ROUNDS = 4
HISTORY_LIMIT = 8


def _build_messages(message: str, history: list[Any]) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = [{"role": "system", "content": SYSTEM_PROMPT}]
    for item in history[-HISTORY_LIMIT:]:
        role = getattr(item, "role", None) or (item.get("role") if isinstance(item, dict) else None)
        content = getattr(item, "content", None) or (item.get("content") if isinstance(item, dict) else None)
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": str(content)[:2000]})
    messages.append({"role": "user", "content": message})
    return messages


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


async def _plan_tools(
    session: Session, user_id: int, messages: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Run the tool-calling rounds.

    Returns (trace, citations, messages_with_tool_exchanges). Leaves `messages`
    ready for the final streaming completion.
    """
    trace: list[dict[str, Any]] = []
    citations: list[dict[str, Any]] = []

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
                    {
                        "id": tc.get("id"),
                        "type": "function",
                        "function": tc.get("function", {}),
                    }
                    for tc in tool_calls
                ],
            }
        )
        for tc in tool_calls:
            call_id, name, args, args_text = _normalize_tool_call(tc)
            result = await execute_tool(session, user_id, name, args)
            trace.append({"name": name, "arguments": args, "result": result})
            if name == "search_knowledge" and isinstance(result, dict):
                for hit in result.get("hits", []):
                    citations.append(
                        {
                            "source": hit.get("source", ""),
                            "snippet": hit.get("snippet", ""),
                            "score": float(hit.get("score", 0)),
                        }
                    )
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": json.dumps(result, ensure_ascii=False)[:4000],
                }
            )
    return trace, citations, messages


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
) -> dict[str, Any]:
    """Non-streaming variant used by /api/chat and WebSocket."""
    messages = _build_messages(message, history)
    try:
        trace, citations, messages = await _plan_tools(session, user.id, messages)
        parts: list[str] = []
        async for delta in chat_stream(messages):
            parts.append(delta)
        reply = "".join(parts).strip() or _fallback_reply(message)
    except LLMError as exc:
        reply = f"{_fallback_reply(message)}（{exc}）"
        trace, citations = [], []

    session.add(ChatLog(user_id=user.id, role="user", content=message[:2000]))
    session.add(ChatLog(user_id=user.id, role="assistant", content=reply[:8000]))
    session.commit()
    return {"reply": reply, "tool_calls": trace, "citations": citations}


async def run_agent_events(
    session: Session,
    user: User,
    message: str,
    history: list[Any],
) -> AsyncIterator[dict[str, Any]]:
    """Streaming variant used by /api/chat/stream (SSE).

    Emits dicts: {"type": "tool"|"citation"|"delta"|"done"|"error", ...}
    """
    messages = _build_messages(message, history)
    trace: list[dict[str, Any]] = []
    citations: list[dict[str, Any]] = []
    parts: list[str] = []

    try:
        trace, citations, messages = await _plan_tools(session, user.id, messages)
        for item in trace:
            yield {"type": "tool", **item}
        for item in citations:
            yield {"type": "citation", **item}

        async for delta in chat_stream(messages):
            parts.append(delta)
            yield {"type": "delta", "text": delta}
    except LLMError as exc:
        fallback = f"{_fallback_reply(message)}（{exc}）"
        parts = [fallback]
        yield {"type": "delta", "text": fallback}

    reply = "".join(parts).strip() or _fallback_reply(message)
    session.add(ChatLog(user_id=user.id, role="user", content=message[:2000]))
    session.add(ChatLog(user_id=user.id, role="assistant", content=reply[:8000]))
    session.commit()
    yield {"type": "done", "reply": reply, "tool_calls": trace, "citations": citations}
