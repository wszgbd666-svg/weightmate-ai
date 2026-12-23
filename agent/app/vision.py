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

FRAME_PROMPT = """这是同一个视频按时间顺序抽取的关键帧（可能 1~6 张）。只输出一个 JSON 对象，不要 Markdown 代码围栏，字段固定为：
{"summary":"3~6 句中文总结（不超过 200 字）","activity":{"is_exercise":true或false,"name":"动作或场景名称；无法确认时填\"无法确认\"","confidence":0到1},"issues":["观察到的动作不规范或风险点，没有则为空数组"],"suggestions":["1~3 条具体可执行的建议"]}
要求：
- 只写能从画面确认的内容；看不清动作时 is_exercise 填 false、name 填"无法确认"、confidence 不高于 0.3，并在 summary 里说明看不清，不要编造次数、时长或器材；
- 是锻炼动作时，issues 针对动作要点（如膝盖是否超脚尖、腰背是否弓起），suggestions 给出改进建议；
- 是食物或物品时，activity.is_exercise 填 false，name 写识别结果；
- 不做医疗诊断，不建议任何极端或危险动作。"""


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


VIDEO_DISCLAIMER = "以上为 AI 对关键帧的估算与观察，不是专业动作评估或医疗建议；无法从画面确认的信息已标注不确定。"


def _str_list(value: Any, limit: int = 5, max_len: int = 160) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip()[:max_len] for item in value[:limit] if str(item).strip()]


def _clamp01(value: Any, default: float = 0.0) -> float:
    try:
        return max(0.0, min(1.0, float(value)))
    except (TypeError, ValueError):
        return default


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
    raw = await _vision_chat(content, max_tokens=700)
    frames_meta = [{"index": i + 1, "mime": f.get("mime", "image/jpeg")} for i, f in enumerate(frames)]
    data = _extract_json(raw)
    if not data:
        # Keep the plain-text answer rather than dropping it, but never invent structure.
        text = raw.strip() or "（视觉模型未返回可读结果）"
        return {
            "frames": frames_meta,
            "summary": text[:1200],
            "activity": {"is_exercise": False, "name": "无法确认", "confidence": 0.0},
            "issues": [],
            "suggestions": [],
            "confidence": 0.0,
            "disclaimer": VIDEO_DISCLAIMER,
        }
    activity_raw = data.get("activity") if isinstance(data.get("activity"), dict) else {}
    activity = {
        "is_exercise": bool(activity_raw.get("is_exercise", False)),
        "name": str(activity_raw.get("name") or "无法确认")[:40],
        "confidence": _clamp01(activity_raw.get("confidence"), 0.0),
    }
    if activity["confidence"] < 0.3:
        activity["name"] = "无法确认"
    return {
        "frames": frames_meta,
        "summary": str(data.get("summary") or raw).strip()[:1200],
        "activity": activity,
        "issues": _str_list(data.get("issues")),
        "suggestions": _str_list(data.get("suggestions")),
        "confidence": activity["confidence"],
        "disclaimer": VIDEO_DISCLAIMER,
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


OCR_PROMPT = """请把图片中的全部文字按原有顺序转写为纯文本。要求：
- 保留标题、分节、项目符号、数值与单位（如 mmol/L、mmHg、kg、次/日）；
- 表格用「|」分隔各列，每行一条；
- 看不清的字用「[看不清]」标注，不要猜测或编造；
- 只输出转写文字，不要解释、不要总结。"""


async def ocr_image(b64: str, mime: str) -> str:
    """Transcribes text from an uploaded image (private documents, not food)."""
    text = await _vision_chat(
        [
            {"type": "image_url", "image_url": _image_url(b64, mime)},
            {"type": "text", "text": OCR_PROMPT},
        ],
        max_tokens=1800,
    )
    return text.strip()
