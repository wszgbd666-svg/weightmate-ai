"""Regression evaluation for the knowledge base: top-1 relevance and low-confidence handling."""
from __future__ import annotations

from app.rag import RagIndex

RagIndex().load()  # warm the module-level index

# (query, accepted keywords for the top-1 source title)
CASES: list[tuple[str, tuple[str, ...]]] = [
    ("八段锦 动作要点", ("八段锦的动作要点",)),
    ("寒湿体质适合练什么功法", ("痰湿/寒湿",)),
    ("减脂期每天吃多少热量", ("热量缺口",)),
    ("蛋白质摄入量", ("蛋白质摄入",)),
    ("高血压能不能练太极", ("慢性病", "二十四式太极拳")),
    ("晚上睡不着怎么办", ("睡眠",)),
    ("一天喝多少水", ("每天喝多少水",)),
    ("膝盖疼能练八段锦吗", ("关节不适",)),
    ("跑步减肥效果", ("有氧运动",)),
    ("气虚体质的表现", ("气虚",)),
    ("24式太极拳", ("二十四式太极拳",)),
    ("胸痛胸闷", ("及时就医",)),
    ("增肌要做力量训练吗", ("力量训练",)),
    ("久坐怎么运动", ("久坐",)),
    ("体重平台期怎么办", ("体重平台期",)),
    ("感冒了还能锻炼吗", ("感冒",)),
    ("在外吃饭怎么点菜", ("烹饪方式", "外食")),
    ("月经不调能减肥吗", ("热量缺口", "月经不调")),
]


def test_top1_relevance_rate():
    from app.rag import rag

    hits = 0
    for query, accepted in CASES:
        result = rag.search_with_meta(query, k=3)
        assert result["hits"], f"no hit for {query}"
        top_source = result["hits"][0]["source"]
        if any(keyword in top_source for keyword in accepted):
            hits += 1
    rate = hits / len(CASES)
    assert rate >= 0.85, f"top-1 relevance {hits}/{len(CASES)} = {rate:.2f}"


def test_no_hit_below_threshold_and_offtopic_is_low_confidence():
    from app.rag import rag

    result = rag.search_with_meta("量子纠缠与相对论", k=3)
    assert result["low_confidence"] is True
    assert all(hit["score"] >= 0.08 for hit in result["hits"])


def test_citations_include_category_and_all_new_domains_exist():
    from app.rag import rag

    categories = {chunk.category for chunk in rag.chunks}
    assert {"营养与体重管理", "传统养生功法", "中医体质", "运动健康", "日常健康管理", "安全边界"} <= categories
    hit = rag.search("久坐 步数", k=1)[0]
    assert hit["category"] == "运动健康"
