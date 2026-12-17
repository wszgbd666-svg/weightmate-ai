"""Lightweight retrieval-augmented generation index.

Pure-Python TF-IDF vectors over Chinese character bigrams + ASCII words, ranked
by cosine similarity. No external vector database needed for a few dozen
knowledge chunks, and it runs identically on any Python 3.10 host.

Retrieval hardening (v1.1):
- title tokens are weighted twice so a chunk about 八段锦 outranks a chunk that
  merely mentions it;
- a small synonym table expands colloquial queries (寒湿 → 痰湿/湿气/畏寒 …);
- hits below `DEFAULT_MIN_SCORE` are dropped instead of being passed to the
  model as "references";
- `search_with_meta` reports `low_confidence` so the agent can say "knowledge
  base does not cover this" instead of inventing a source.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

KNOWLEDGE_DIR = Path(__file__).resolve().parent.parent / "knowledge"

CATEGORY_BY_SOURCE = {
    "nutrition": "营养与体重管理",
    "qigong": "传统养生功法",
    "tcm": "中医体质",
    "exercise": "运动健康",
    "daily": "日常健康管理",
    "safety": "安全边界",
}

DEFAULT_MIN_SCORE = 0.08
LOW_CONFIDENCE_SCORE = 0.14

SYNONYMS: dict[str, tuple[str, ...]] = {
    "寒湿": ("痰湿", "湿气", "畏寒", "怕冷", "身体沉重"),
    "痰湿": ("寒湿", "湿气", "舌苔", "身体沉重"),
    "气虚": ("乏力", "气短", "容易疲劳", "脾虚"),
    "阳虚": ("怕冷", "手脚冰凉", "畏寒"),
    "阴虚": ("上火", "口干", "便秘"),
    "高血压": ("血压", "心血管", "慢病"),
    "失眠": ("睡不着", "睡眠", "入睡"),
    "膝盖": ("膝关节", "关节", "疼痛"),
    "喝水": ("饮水", "水量", "补水"),
    "减肥": ("减脂", "减重", "热量缺口"),
    "跑步": ("有氧", "慢跑", "运动"),
    "加班": ("久坐", "作息", "熬夜"),
    "久坐": ("日常活动", "起身", "步数"),
    "吃多少": ("摄入", "热量目标", "热量缺口"),
    "睡不着": ("睡眠", "入睡", "失眠"),
    "感冒": ("发烧", "休息", "恢复"),
}


_STOP_CHARS = set("的了是在我你他她它吗呢啊吧和与及或就都也还很太么怎什哪这那不有人可为以要会能想吃个把被给让对从向于之其")
_STOP_BIGRAMS = {
    "怎么", "什么", "多少", "可以", "适合", "需要", "应该", "不能", "怎么办", "如何", "哪些",
    "这个", "那个", "一下", "一个", "每天", "一天", "还是", "或者", "但是", "因为", "所以",
    "如果", "就是", "不是", "有没有", "能不能", "要不要", "请问", "告诉", "帮我", "我的",
    "你的", "我们", "你们", "他们", "么办", "吃多", "少热", "么样", "怎样", "为何", "是否",
}


def _tokenize(text: str) -> list[str]:
    text = text.lower()
    tokens: list[str] = []
    for match in re.finditer(r"[a-z0-9]+|[\u4e00-\u9fff]+", text):
        piece = match.group(0)
        if piece[0].isascii():
            tokens.append(piece)
            continue
        # 中文按 2-gram 切分（无分词依赖），单字也保留用于短词匹配；过滤虚词降低噪声
        if len(piece) == 1:
            if piece not in _STOP_CHARS:
                tokens.append(piece)
            continue
        for i in range(len(piece) - 1):
            gram = piece[i : i + 2]
            if gram not in _STOP_BIGRAMS:
                tokens.append(gram)
        for ch in piece:
            if ch not in _STOP_CHARS:
                tokens.append(ch)
    return tokens


def expand_query(query: str) -> str:
    """Add synonyms for known colloquial terms so recall does not depend on exact wording."""
    extra: list[str] = []
    for key, values in SYNONYMS.items():
        if key in query:
            extra.extend(values)
    return query + (" " + " ".join(extra) if extra else "")


@dataclass
class Chunk:
    source: str
    title: str
    text: str
    category: str = ""
    tf: Counter = field(default_factory=Counter)
    vec: dict[str, float] = field(default_factory=dict)
    norm: float = 0.0


class RagIndex:
    def __init__(self) -> None:
        self.chunks: list[Chunk] = []
        self.idf: dict[str, float] = {}
        self._loaded = False

    def load(self, directory: Path = KNOWLEDGE_DIR) -> "RagIndex":
        self.chunks = []
        if directory.exists():
            for path in sorted(directory.glob("*.md")):
                self._split_markdown(path.stem, path.read_text(encoding="utf-8"))
        self._build()
        self._loaded = True
        return self

    def _split_markdown(self, source: str, text: str) -> None:
        parts = re.split(r"(?m)^##\s+", text)
        for part in parts[1:] or [text]:
            lines = part.strip().splitlines()
            if not lines:
                continue
            title = lines[0].strip()
            body = "\n".join(lines[1:]).strip()
            if len(body) < 12:
                continue
            self.chunks.append(
                Chunk(source=source, title=title, text=body[:1200], category=CATEGORY_BY_SOURCE.get(source, "其他"))
            )

    def _build(self) -> None:
        df: Counter = Counter()
        for chunk in self.chunks:
            # 标题加权：标题里的词出现两次
            chunk.tf = Counter(_tokenize(f"{chunk.title} {chunk.title} {chunk.text}"))
            df.update(chunk.tf.keys())
        n = max(1, len(self.chunks))
        self.idf = {token: math.log((n + 1) / (count + 1)) + 1 for token, count in df.items()}
        for chunk in self.chunks:
            total = max(1, sum(chunk.tf.values()))
            vec = {tok: (cnt / total) * self.idf.get(tok, 1.0) for tok, cnt in chunk.tf.items()}
            norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
            chunk.vec = vec
            chunk.norm = norm

    def search(
        self,
        query: str,
        k: int = 3,
        min_score: float | None = None,
        category: str | None = None,
    ) -> list[dict]:
        if not self._loaded:
            self.load()
        if not self.chunks:
            return []
        threshold = DEFAULT_MIN_SCORE if min_score is None else min_score
        q_tf = Counter(_tokenize(expand_query(query)))
        if not q_tf:
            return []
        total = max(1, sum(q_tf.values()))
        q_vec = {tok: (cnt / total) * self.idf.get(tok, 1.0) for tok, cnt in q_tf.items()}
        q_norm = math.sqrt(sum(v * v for v in q_vec.values())) or 1.0

        scored: list[tuple[float, Chunk]] = []
        for chunk in self.chunks:
            if category and chunk.category != category:
                continue
            dot = sum(w * chunk.vec.get(tok, 0.0) for tok, w in q_vec.items())
            score = dot / (q_norm * chunk.norm)
            if score >= threshold:
                scored.append((score, chunk))
        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [
            {
                "source": f"{chunk.source} › {chunk.title}",
                "category": chunk.category,
                "snippet": chunk.text[:260],
                "score": round(score, 4),
            }
            for score, chunk in scored[: max(1, k)]
        ]

    def search_with_meta(
        self,
        query: str,
        k: int = 3,
        min_score: float | None = None,
        category: str | None = None,
    ) -> dict:
        hits = self.search(query, k=k, min_score=min_score, category=category)
        top = float(hits[0]["score"]) if hits else 0.0
        return {
            "hits": hits,
            "top_score": top,
            "low_confidence": (not hits) or top < LOW_CONFIDENCE_SCORE,
        }


rag = RagIndex()
