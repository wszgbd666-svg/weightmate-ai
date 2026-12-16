"""OpenAI-compatible LLM client: non-streaming (tool planning) + streaming (final answer)."""
from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx

from .config import settings


class LLMError(RuntimeError):
    """Raised when the upstream model cannot be reached or returns an error."""


def _headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {settings.llm_api_key}",
        "Content-Type": "application/json",
    }


async def chat_once(
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None = None,
    temperature: float = 0.4,
    max_tokens: int = 1500,
) -> dict[str, Any]:
    """One non-streaming completion. Returns the assistant message object."""
    if not settings.llm_api_key:
        raise LLMError("LLM_API_KEY 未配置")

    payload: dict[str, Any] = {
        "model": settings.llm_model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"

    try:
        async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
            resp = await client.post(
                f"{settings.llm_base_url}/chat/completions",
                headers=_headers(),
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()
    except httpx.HTTPStatusError as exc:
        raise LLMError(f"模型接口返回 {exc.response.status_code}") from exc
    except httpx.HTTPError as exc:
        raise LLMError(f"模型接口不可达：{exc}") from exc

    choices = data.get("choices") or []
    if not choices:
        raise LLMError("模型返回为空")
    return choices[0]["message"]


async def chat_stream(
    messages: list[dict[str, Any]],
    temperature: float = 0.5,
    max_tokens: int = 1500,
) -> AsyncIterator[str]:
    """Stream text deltas from the model."""
    if not settings.llm_api_key:
        raise LLMError("LLM_API_KEY 未配置")

    payload = {
        "model": settings.llm_model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
    }

    try:
        async with httpx.AsyncClient(timeout=settings.llm_timeout_seconds) as client:
            async with client.stream(
                "POST",
                f"{settings.llm_base_url}/chat/completions",
                headers=_headers(),
                json=payload,
            ) as resp:
                resp.raise_for_status()
                async for raw_line in resp.aiter_lines():
                    line = raw_line.strip()
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    content = delta.get("content")
                    if content:
                        yield content
    except httpx.HTTPStatusError as exc:
        raise LLMError(f"模型接口返回 {exc.response.status_code}") from exc
    except httpx.HTTPError as exc:
        raise LLMError(f"模型接口不可达：{exc}") from exc


def is_configured() -> bool:
    return bool(settings.llm_api_key)
