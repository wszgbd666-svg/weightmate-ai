"""Multimodal (image / video key-frame) analysis via an OpenAI-compatible vision API."""
from __future__ import annotations

import base64
import json
import re
from typing import Any

import httpx

from .config import settings


class VisionError(RuntimeError):
    pass


def _headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {settings.vision_api_key}",
        "Content-Type": "application/json",
    }


async def _vision_chat(content: list[dict[str, Any]], max_tokens: int = 600) -> str:
    if not settings.vision_api_key or not settings.vision_model:
        raise VisionError("视觉模型未配置（VISION_API_KEY / VISION_MODEL）")

    payload = {
        "model": settings.vision_model,
        "messages": [{"role": "user", "content": content}],
        "max_tokens": max_tokens,
        "temperature": 0.2,
    }
    try:
        async with httpx.AsyncClient(timeout=settings.vision_timeout_seconds) as client:
            resp = await client.post(
                f"{settings.vision_base_url}/chat/completions",
                headers=_headers(),
                json=payload,
            )
            resp.raise_for_status()
            data = resp.json()
    except httpx.HTTPStatusError as exc:
        raise VisionError(f"视觉模型返回 {exc.response.status_code}") from exc
    except httpx.HTTPError as exc:
        raise VisionError(f"视觉模型不可达：{exc}") from exc

    try:
        return str(data["choices"][0]["message"]["content"] or "")
    except (KeyError, IndexError, TypeError) as exc:
        raise VisionError("视觉模型返回格式异常") from exc


def _image_url(b64: str, mime: str) -> dict[str, Any]:
    return {"url": f"data:{mime};base64,{b64}"}


FOOD_PROMPT = """你是营养师助手。识别图片中的食物并估算份量与营养。
只输出一个 JSON 对象，不要 Markdown 代码围栏，字段固定为：
{"dish":"菜名","kcal":数值,"protein_g":数值,"carbs_g":数值,"fat_g":数值,"confidence":0到1,"advice":"不超过40字建议"}
如果图中有多种食物，dish 用中文顿号连接，营养数值为合计。无法识别时 dish 填"未识别"，confidence 填 0。"""

FRAME_PROMPT = """这是同一个视频按时间顺序抽取的关键帧（可能 1~4 张）。请用中文回答：
1. 画面主体是什么/正在做什么动作或展示什么场景；
2. 若为锻炼/健身或做操动作，评估动作要点与可能的改进建议；若为食物/物品，说明识别结果；
3. 用 3~6 句话给出总结。总字数不超过 200 字。"""


def _extract_json(text: str) -> dict[str, Any] | None:
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    candidate = fence.group(1) if fence else None
    if candidate is None:
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end > start:
            candidate = text[start : end + 1]
    if not candidate:
        return None
    try:
        data = json.loads(candidate)
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        return None


async def analyze_food_image(b64: str, mime: str) -> dict[str, Any]:
    text = await _vision_chat(
        [
            {"type": "text", "text": FOOD_PROMPT},
            {"type": "image_url", "image_url": _image_url(b64, mime)},
        ]
    )
    data = _extract_json(text)
    if not data:
        return {
            "dish": "未识别",
            "kcal": 0.0,
            "protein_g": 0.0,
            "carbs_g": 0.0,
            "fat_g": 0.0,
            "confidence": 0.0,
            "advice": text[:200],
            "raw": text,
        }

    def num(key: str, default: float = 0.0) -> float:
        try:
            return float(data.get(key, default) or default)
        except (TypeError, ValueError):
            return default

    return {
        "dish": str(data.get("dish") or "未识别")[:80],
        "kcal": num("kcal"),
        "protein_g": num("protein_g"),
        "carbs_g": num("carbs_g"),
        "fat_g": num("fat_g"),
        "confidence": max(0.0, min(1.0, num("confidence", 0.5))),
        "advice": str(data.get("advice") or "")[:200],
        "raw": text,
    }


async def analyze_video_frames(frames: list[dict[str, str]], question: str = "") -> dict[str, Any]:
    """frames: [{"mime": "image/jpeg", "data": "<base64>"}, ...]"""
    content: list[dict[str, Any]] = [{"type": "text", "text": FRAME_PROMPT}]
    if question:
        content.append({"type": "text", "text": f"用户的问题：{question}"})
    for index, frame in enumerate(frames):
        content.append({"type": "text", "text": f"第 {index + 1} 帧："})
        content.append(
            {"type": "image_url", "image_url": _image_url(frame["data"], frame.get("mime", "image/jpeg"))}
        )
    summary = await _vision_chat(content, max_tokens=700)
    return {
        "frames": [{"index": i + 1, "mime": f.get("mime", "image/jpeg")} for i, f in enumerate(frames)],
        "summary": summary.strip(),
    }


def decode_data_url(value: str) -> tuple[str, str]:
    """Accepts a raw base64 string or a data URL; returns (mime, base64)."""
    if value.startswith("data:"):
        header, _, data = value.partition(",")
        mime = header.split(";", 1)[0].removeprefix("data:") or "image/jpeg"
        return mime, data
    return "image/jpeg", value


def read_b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")
