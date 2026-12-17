"""Structured video analysis and image validation, with the vision model mocked."""
from __future__ import annotations

import asyncio
import json

from app import vision


def _frames(n: int = 2) -> list[dict[str, str]]:
    return [{"mime": "image/jpeg", "data": "A" * 64} for _ in range(n)]


def test_video_analysis_parses_structured_json(monkeypatch):
    payload = {
        "summary": "画面里有人在练八段锦，动作舒缓。",
        "activity": {"is_exercise": True, "name": "八段锦", "confidence": 0.86},
        "issues": ["第二式手臂抬得略低"],
        "suggestions": ["手臂与肩同高", "保持呼吸均匀"],
    }

    async def fake_chat(content, max_tokens=600):
        assert "只输出一个 JSON 对象" in content[0]["text"]
        return "```json\n" + json.dumps(payload, ensure_ascii=False) + "\n```"

    monkeypatch.setattr(vision, "_vision_chat", fake_chat)
    res = asyncio.run(vision.analyze_video_frames(_frames(2), question="动作标准吗"))
    assert res["summary"] == payload["summary"]
    assert res["activity"] == {"is_exercise": True, "name": "八段锦", "confidence": 0.86}
    assert res["issues"] == ["第二式手臂抬得略低"] and len(res["suggestions"]) == 2
    assert res["confidence"] == 0.86
    assert res["frames"] == [{"index": 1, "mime": "image/jpeg"}, {"index": 2, "mime": "image/jpeg"}]
    assert "AI" in res["disclaimer"] and "不是" in res["disclaimer"]


def test_low_confidence_activity_is_reported_as_unknown(monkeypatch):
    payload = {"summary": "画面较暗，看不清具体动作。", "activity": {"is_exercise": True, "name": "深蹲", "confidence": 0.1}, "issues": [], "suggestions": []}

    async def fake_chat(content, max_tokens=600):
        return json.dumps(payload, ensure_ascii=False)

    monkeypatch.setattr(vision, "_vision_chat", fake_chat)
    res = asyncio.run(vision.analyze_video_frames(_frames(1)))
    assert res["activity"]["name"] == "无法确认"
    assert res["confidence"] == 0.1


def test_non_json_answer_degrades_without_inventing_structure(monkeypatch):
    async def fake_chat(content, max_tokens=600):
        return "画面里似乎是一个人在做操，但无法确认动作名称。"

    monkeypatch.setattr(vision, "_vision_chat", fake_chat)
    res = asyncio.run(vision.analyze_video_frames(_frames(1)))
    assert res["summary"].startswith("画面里似乎")
    assert res["activity"] == {"is_exercise": False, "name": "无法确认", "confidence": 0.0}
    assert res["issues"] == [] and res["suggestions"] == []


def test_food_analysis_keeps_estimates_bounded(monkeypatch):
    async def fake_chat(content, max_tokens=600):
        return json.dumps({"dish": "鸡胸肉沙拉", "kcal": 420, "protein_g": 35, "carbs_g": 20, "fat_g": 15, "confidence": 1.7, "advice": "搭配主食更好"})

    monkeypatch.setattr(vision, "_vision_chat", fake_chat)
    res = asyncio.run(vision.analyze_food_image("A" * 32, "image/jpeg"))
    assert res["dish"] == "鸡胸肉沙拉" and res["kcal"] == 420.0
    assert res["confidence"] == 1.0  # clamped
