"""Voice input ASR endpoint: mocked transcription, validation and rate limiting."""
from __future__ import annotations

import asyncio

import pytest
from fastapi.testclient import TestClient

import app.main as main_mod
from app import asr, vision


def test_transcribe_cleans_model_output(monkeypatch):
    seen = {}

    async def fake_chat(content, max_tokens=600):
        seen["content"] = content
        return '“今天吃了多少热量？”\n'

    monkeypatch.setattr(vision, "_vision_chat", fake_chat)
    text = asyncio.run(asr.transcribe_audio("QUJD", "wav", "zh"))
    assert text == "今天吃了多少热量？"
    assert seen["content"][0]["type"] == "input_audio"
    assert seen["content"][0]["input_audio"] == {"data": "QUJD", "format": "wav"}
    assert "大概率是中文" in seen["content"][1]["text"]


def test_transcribe_handles_empty_and_bad_format(monkeypatch):
    async def fake_chat(content, max_tokens=600):
        return "```\n\n```"

    monkeypatch.setattr(vision, "_vision_chat", fake_chat)
    assert asyncio.run(asr.transcribe_audio("QUJD")) == ""

    with pytest.raises(asr.AsrError):
        asyncio.run(asr.transcribe_audio("QUJD", "exe"))
    with pytest.raises(asr.AsrError):
        asyncio.run(asr.transcribe_audio("", "wav"))


def test_asr_endpoint_returns_text_and_validates(monkeypatch):
    async def no_vision():
        return None

    async def fake_transcribe(b64, fmt, lang_hint=""):
        return "帮我记一下午饭"

    monkeypatch.setattr(main_mod, "_ensure_vision", no_vision)
    monkeypatch.setattr(main_mod, "transcribe_audio", fake_transcribe)
    main_mod._asr_hits.clear()

    with TestClient(main_mod.app) as client:
        ok = client.post(
            "/api/asr?lang=zh",
            files={"file": ("voice.wav", b"RIFF", "audio/wav")},
        )
        assert ok.status_code == 200, ok.text
        assert ok.json() == {"text": "帮我记一下午饭", "chars": 7}

        empty = client.post("/api/asr", files={"file": ("voice.wav", b"", "audio/wav")})
        assert empty.status_code == 400

        wrong = client.post("/api/asr", files={"file": ("notes.txt", b"hello", "text/plain")})
        assert wrong.status_code == 400

        huge = client.post(
            "/api/asr",
            files={"file": ("voice.wav", b"0" * (asr.MAX_AUDIO_BYTES + 1), "audio/wav")},
        )
        assert huge.status_code == 413


def test_asr_endpoint_maps_engine_errors_and_rate_limits(monkeypatch):
    async def no_vision():
        return None

    async def failing(b64, fmt, lang_hint=""):
        raise asr.AsrError("视觉模型返回 500")

    monkeypatch.setattr(main_mod, "_ensure_vision", no_vision)
    monkeypatch.setattr(main_mod, "transcribe_audio", failing)
    monkeypatch.setattr(main_mod, "_ASR_MAX_PER_WINDOW", 2)
    main_mod._asr_hits.clear()

    with TestClient(main_mod.app) as client:
        first = client.post("/api/asr", files={"file": ("a.wav", b"RIFF", "audio/wav")})
        assert first.status_code == 502
        second = client.post("/api/asr", files={"file": ("a.wav", b"RIFF", "audio/wav")})
        assert second.status_code == 502
        third = client.post("/api/asr", files={"file": ("a.wav", b"RIFF", "audio/wav")})
        assert third.status_code == 429
    main_mod._asr_hits.clear()
