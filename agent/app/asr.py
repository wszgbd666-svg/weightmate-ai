"""Speech-to-text for the Android app's voice input.

The phone records 16 kHz mono PCM WAV and uploads it here; we forward the audio
to the Ark vision model (it accepts ``input_audio``) so voice input works in
mainland China without Google's SpeechRecognizer service.
"""
from __future__ import annotations

import re

from . import vision

# Recording is capped at ~20 s; 5 MB covers 16 kHz mono 16-bit WAV for minutes.
MAX_AUDIO_BYTES = 5 * 1024 * 1024
ALLOWED_FORMATS = {"wav", "mp3", "m4a", "ogg", "webm", "aac", "flac", "pcm"}

ASR_PROMPT = """你是语音转写器。请把这段音频里用户说的话原样转写成文字：
- 中文语音输出简体中文，英文语音输出英文，中英混说按原样保留；
- 只输出转写文本，不要解释、不要加引号、不要列表符号、不要加句号以外的任何格式；
- 不要回答问题，也不要补充音频里没有的内容；
- 如果音频里没有可识别的人声，只输出空字符串。"""


class AsrError(RuntimeError):
    pass


def _clean(text: str) -> str:
    value = (text or "").strip()
    value = re.sub(r"^```[a-zA-Z]*\s*", "", value)
    value = re.sub(r"\s*```$", "", value).strip()
    value = value.strip("\"“”'‘’「」『』")
    value = re.sub(r"\s*\n+\s*", " ", value).strip()
    if value in {"空字符串", "（空）", "(空)", "无", "N/A", "none"}:
        return ""
    return value[:500]


async def transcribe_audio(b64: str, fmt: str = "wav", lang_hint: str = "") -> str:
    """Transcribe base64 audio. ``lang_hint`` is "" (auto), "zh" or "en"."""
    audio_format = (fmt or "wav").lower().lstrip(".")
    if audio_format not in ALLOWED_FORMATS:
        raise AsrError("不支持的音频格式")
    if not b64:
        raise AsrError("音频为空")

    prompt = ASR_PROMPT
    if lang_hint == "zh":
        prompt += "\n提示：这段语音大概率是中文。"
    elif lang_hint == "en":
        prompt += "\n提示：这段语音大概率是英文。"
    content = [
        {"type": "input_audio", "input_audio": {"data": b64, "format": audio_format}},
        {"type": "text", "text": prompt},
    ]
    try:
        raw = await vision._vision_chat(content, max_tokens=400)
    except vision.VisionError as exc:
        raise AsrError(str(exc)) from exc
    return _clean(raw)
