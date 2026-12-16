"""Generate the 5-minute defense deck: docs/ppt/WeightMate-Agent-5min.pptx"""
from __future__ import annotations

import pathlib

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt

GREEN = RGBColor(0x16, 0xA3, 0x4A)
DARK = RGBColor(0x14, 0x23, 0x1C)
MUTED = RGBColor(0x5C, 0x6F, 0x65)
LIGHT = RGBColor(0xE6, 0xF6, 0xEC)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)

OUT = pathlib.Path(__file__).with_name("WeightMate-Agent-5min.pptx")


def add_slide(prs: Presentation, title: str, bullets: list[str], kicker: str = "") -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[6])  # blank
    # left accent bar
    bar = slide.shapes.add_shape(1, Inches(0), Inches(0), Inches(0.18), prs.slide_height)
    bar.fill.solid()
    bar.fill.fore_color.rgb = GREEN
    bar.line.fill.background()

    # kicker
    if kicker:
        tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.35), Inches(11.5), Inches(0.4))
        p = tb.text_frame.paragraphs[0]
        r = p.add_run()
        r.text = kicker
        r.font.size = Pt(13)
        r.font.bold = True
        r.font.color.rgb = GREEN

    # title
    tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.75), Inches(12.2), Inches(0.9))
    p = tb.text_frame.paragraphs[0]
    r = p.add_run()
    r.text = title
    r.font.size = Pt(30)
    r.font.bold = True
    r.font.color.rgb = DARK

    # bullets
    tb = slide.shapes.add_textbox(Inches(0.75), Inches(1.85), Inches(12.0), Inches(5.0))
    tf = tb.text_frame
    tf.word_wrap = True
    for i, b in enumerate(bullets):
        para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        para.space_after = Pt(10)
        r = para.add_run()
        r.text = ("• " if not b.startswith(("【", ">")) else "") + b
        r.font.size = Pt(17 if not b.startswith(">") else 15)
        r.font.color.rgb = DARK if not b.startswith(">") else MUTED
        if b.startswith("【"):
            r.font.bold = True
            r.font.color.rgb = GREEN
    return slide


def cover(prs: Presentation) -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    bg = slide.shapes.add_shape(1, Inches(0), Inches(0), prs.slide_width, prs.slide_height)
    bg.fill.solid()
    bg.fill.fore_color.rgb = RGBColor(0xF4, 0xFA, 0xF6)
    bg.line.fill.background()

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(1.6), Inches(11.5), Inches(0.6))
    r = tb.text_frame.paragraphs[0].add_run()
    r.text = "智能体开发技术（Python + FastAPI）期末项目"
    r.font.size = Pt(16)
    r.font.color.rgb = GREEN
    r.font.bold = True

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(2.25), Inches(11.8), Inches(1.4))
    r = tb.text_frame.paragraphs[0].add_run()
    r.text = "WeightMate AI 健康管理智能体"
    r.font.size = Pt(44)
    r.font.bold = True
    r.font.color.rgb = DARK

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(3.75), Inches(11.8), Inches(1.0))
    p = tb.text_frame.paragraphs[0]
    r = p.add_run()
    r.text = "Python · FastAPI · Function Calling · RAG · 语音 · 视觉"
    r.font.size = Pt(20)
    r.font.color.rgb = MUTED

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(5.2), Inches(11.5), Inches(1.2))
    for i, line in enumerate(
        [
            "在线演示：https://app.zhinengzhuli.xyz/agent/",
            "GitHub：https://github.com/wszgbd666-svg/weightmate-ai",
        ]
    ):
        p = tb.text_frame.paragraphs[0] if i == 0 else tb.text_frame.add_paragraph()
        r = p.add_run()
        r.text = line
        r.font.size = Pt(14)
        r.font.color.rgb = GREEN if i == 0 else MUTED


def main() -> None:
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    cover(prs)

    add_slide(
        prs,
        "选题：把「记录」变简单",
        [
            "【痛点】减脂 App 的流失不在功能少，而在记录成本高：查食物、称克数、算热量，一周就放弃",
            "【场景 1】上班族：说一句话记午饭；拍一张外卖照片估热量",
            "【场景 2】养生人群：语音问「我偏寒湿体质适合练什么功法」→ 有来源的回答",
            "【场景 3】练功者：上传练功视频 → 关键帧分析动作要点",
            "【已有基础】官网 https://app.zhinengzhuli.xyz + React Native App（自研，已上线）",
            "> 语音与视觉不是炫技，而是记录入口的自然延伸",
        ],
        kicker="01 · 选题价值与需求",
    )

    add_slide(
        prs,
        "方案与功能清单",
        [
            "【对话】SSE 流式（POST /api/chat/stream）+ WebSocket（/ws/chat）",
            "【智能体】Function Calling：log_meal / log_weight / today_summary / calculate_bmr / search_knowledge",
            "【RAG】20 个知识块（营养 / 中医体质 / 八段锦·太极·金刚功），回答附「参考」来源",
            "【语音】Web Speech API 语音输入 + speechSynthesis 朗读",
            "【视觉】食物照片 → 菜品/热量/三大营养素；视频 3 关键帧 → 动作分析",
            "【数据】SQLModel + SQLite：users / meal_logs / weight_logs / chat_logs / daily_summaries",
            "【其他】Token 鉴权、21:00 定时小结、可选 SearXNG 联网搜索",
        ],
        kicker="02 · 功能列表",
    )

    add_slide(
        prs,
        "SDD 规范驱动开发",
        [
            "【规格说明书】docs/sdd/01-spec.md：12 个用户故事，Given-When-Then 验收标准",
            "【技术设计】docs/sdd/02-design.md：架构图（mermaid）、模块划分、ER 模型、接口定义、一致性追踪矩阵",
            "【任务清单】docs/sdd/03-tasks.md：T-01 ~ T-13 与 GitHub 提交一一对应（如 T-05 → 6e204a5）",
            "【产品分析】docs/sdd/04-product-analysis.md：竞品、用户画像、商业模式、创新点",
            "【GitHub】feature 分支 feat/agent-fastapi → main；提交粒度小且语义清晰：",
            "> 1e1cfa9 骨架 · a1289b1 LLM/RAG/工具 · 6e204a5 路由/视觉/定时 · 69e052b 前端 · bdb024d 测试 · 4ea6771 文档",
            "【变更同步】时区修复、WS Session、日期查询等 5 项变更已回写 03-tasks.md",
        ],
        kicker="03 · SDD 流程与 GitHub",
    )

    add_slide(
        prs,
        "技术实现要点",
        [
            "【架构】浏览器 → nginx :443 /agent/ → uvicorn :8003（FastAPI）→ SQLite + DeepSeek + Ark 视觉",
            "【智能体循环】非流式 tools 规划（最多 4 轮）→ 执行工具 → 流式最终回答（event: tool/citation/delta/done）",
            "【RAG】自实现 TF-IDF（中文 2-gram + ASCII 词）+ 余弦相似度，纯标准库、无需向量库",
            "【视觉】Ark 多模态；食物要求只输出 JSON 并正则容错；视频由浏览器 canvas 抽 10%/50%/85% 三帧",
            "【数据】SQLModel 表 + UTC 时区感知时间；本地日经 day_bounds() 换算 UTC 区间查询",
            "【安全】不诊断/不开方、热量下限、HMAC Token、密钥只存 .env、上传 ≤20MB",
        ],
        kicker="04 · 核心实现",
    )

    add_slide(
        prs,
        "现场演示（2 分钟）",
        [
            "1. 打开 https://app.zhinengzhuli.xyz/agent/（右侧为今日汇总）",
            "2. 点「记录午饭」→ 看到 🔧 记录饮食 ✓ 与流式回答；右侧今日累计同步增加 650 kcal",
            "3. 点「体质与功法」→ 看到 📚 知识库引用（八段锦 / 太极 / 金刚功）",
            "4. 点 🎤 说一句话；打开「语音播报」听 TTS 朗读",
            "5. 点 📷 上传食物照片 → 识别 → 点「记录到今日饮食」",
            "6. 点 🎬 上传练功视频 → 自动抽 3 帧并输出动作分析",
            "7. 顶部「传输」切到 WebSocket 再问一次",
            "> 离线兜底：若现场网络波动，模型不可达时返回可读降级回复，不白屏",
        ],
        kicker="05 · 演示脚本",
    )

    add_slide(
        prs,
        "工程质量与验证",
        [
            "【自动化测试】pytest 8 passed（鉴权、CRUD+422、RAG、SSE 降级、视觉 503 等）",
            "【线上冒烟】/api/health 200；记录午饭 → tool log_meal + 69 delta + done；RAG 提问 → 5 条 citation",
            "【视觉实测】食物接口 200（非食物正确返回「未识别」）；视频帧接口 200（输出动作分析与建议）",
            "【部署】/opt/weightmate-agent（venv + .env 600）；systemd weightmate-agent.service；nginx /agent/ 反代",
            "【密钥】不出现在 GitHub：只提交 .env.example，仓库已忽略 .env / *.db / venv",
            "【可维护】agent/README.md 一分钟本地跑 + 部署步骤 + 演示脚本",
        ],
        kicker="06 · 质量保障",
    )

    add_slide(
        prs,
        "总结与展望",
        [
            "【已交付】Python + FastAPI 智能体：流式对话、5 个工具、RAG、语音输入/TTS、图片/视频识别、数据库、Token、定时任务",
            "【SDD】规格 → 设计 → 任务 → 代码 → 测试 全程可追溯（GitHub 分支 feat/agent-fastapi）",
            "【不足】语音识别依赖浏览器 Web Speech API；RAG 为 TF-IDF；demo 单账号",
            "【下一步】接入现有 Supabase 登录做多租户；换 embedding + 向量库；接入 whisper/云端 TTS；小程序端复用同一 API",
            "【谢谢】演示地址：https://app.zhinengzhuli.xyz/agent/",
            "> GitHub：https://github.com/wszgbd666-svg/weightmate-ai",
        ],
        kicker="07 · 结语",
    )

    prs.save(OUT)
    print("saved", OUT)


if __name__ == "__main__":
    main()
