"""Lightweight retrieval-augmented generation index.

Pure-Python TF-IDF vectors over Chinese character bigrams + ASCII words, ranked
by cosine similarity. No external vector database needed for a few dozen
knowledge chunks, and it runs identically on any Python 3.10 host.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

KNOWLEDGE_DIR = Path(__file__).resolve().parent.parent / "knowledge"


def _tokenize(text: str) -> list[str]:
    text = text.lower()
    tokens: list[str] = []
    for match in re.finditer(r"[a-z0-9]+|[\u4e00-\u9fff]+", text):
        piece = match.group(0)
        if piece[0].isascii():
            tokens.append(piece)
        else:
            # 中文按 2-gram 切分（无分词依赖），单字也保留用于短词匹配
            if len(piece) == 1:
                tokens.append(piece)
            else:
                tokens.extend(piece[i : i + 2] for i in range(len(piece) - 1))
                tokens.extend(piece)
    return tokens


@dataclass
class Chunk:
    source: str
    title: str
    text: str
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
            self.chunks.append(Chunk(source=source, title=title, text=body[:1200]))

    def _build(self) -> None:
        df: Counter = Counter()
        for chunk in self.chunks:
            chunk.tf = Counter(_tokenize(f"{chunk.title} {chunk.text}"))
            df.update(chunk.tf.keys())
        n = max(1, len(self.chunks))
        self.idf = {token: math.log((n + 1) / (count + 1)) + 1 for token, count in df.items()}
        for chunk in self.chunks:
            total = max(1, sum(chunk.tf.values()))
            vec = {
                tok: (cnt / total) * self.idf.get(tok, 1.0)
                for tok, cnt in chunk.tf.items()
            }
            norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
            chunk.vec = vec
            chunk.norm = norm

    def search(self, query: str, k: int = 3) -> list[dict]:
        if not self._loaded:
            self.load()
        if not self.chunks:
            return []
        q_tf = Counter(_tokenize(query))
        if not q_tf:
            return []
        total = max(1, sum(q_tf.values()))
        q_vec = {
            tok: (cnt / total) * self.idf.get(tok, 1.0) for tok, cnt in q_tf.items()
        }
        q_norm = math.sqrt(sum(v * v for v in q_vec.values())) or 1.0

        scored: list[tuple[float, Chunk]] = []
        for chunk in self.chunks:
            dot = sum(w * chunk.vec.get(tok, 0.0) for tok, w in q_vec.items())
            score = dot / (q_norm * chunk.norm)
            if score > 0:
                scored.append((score, chunk))
        scored.sort(key=lambda pair: pair[0], reverse=True)
        return [
            {
                "source": f"{chunk.source} › {chunk.title}",
                "snippet": chunk.text[:260],
                "score": round(score, 4),
            }
            for score, chunk in scored[:k]
        ]


rag = RagIndex()
