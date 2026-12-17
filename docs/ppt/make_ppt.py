"""Generate the 5-minute defense deck: docs/ppt/WeightMate-Agent-5min.pptx (v1.6 content)."""
from __future__ import annotations

import pathlib

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt

GREEN = RGBColor(0x16, 0xA3, 0x4A)
DARK = RGBColor(0x14, 0x23, 0x1C)
MUTED = RGBColor(0x5C, 0x6F, 0x65)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)

OUT = pathlib.Path(__file__).with_name("WeightMate-Agent-5min.pptx")


def add_slide(prs: Presentation, title: str, bullets: list[str], kicker: str = "") -> None:
    slide = prs.slides.add_slide(prs.slide_layouts[6])  # blank
    bar = slide.shapes.add_shape(1, Inches(0), Inches(0), Inches(0.18), prs.slide_height)
    bar.fill.solid()
    bar.fill.fore_color.rgb = GREEN
    bar.line.fill.background()

    if kicker:
        tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.3), Inches(11.8), Inches(0.4))
        p = tb.text_frame.paragraphs[0]
        r = p.add_run()
        r.text = kicker
        r.font.size = Pt(13)
        r.font.bold = True
        r.font.color.rgb = GREEN

    tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.68), Inches(12.2), Inches(0.8))
    p = tb.text_frame.paragraphs[0]
    r = p.add_run()
    r.text = title
    r.font.size = Pt(27)
    r.font.bold = True
    r.font.color.rgb = DARK

    tb = slide.shapes.add_textbox(Inches(0.72), Inches(1.55), Inches(12.0), Inches(5.55))
    tf = tb.text_frame
    tf.word_wrap = True
    for i, b in enumerate(bullets):
        para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        para.space_after = Pt(7)
        r = para.add_run()
        r.text = ("• " if not b.startswith(("【", ">")) else "") + b
        r.font.size = Pt(15.5 if not b.startswith(">") else 13)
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

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(1.45), Inches(11.5), Inches(0.6))
    r = tb.text_frame.paragraphs[0].add_run()
    r.text = "智能体开发技术（Python + FastAPI）期末项目"
    r.font.size = Pt(16)
    r.font.color.rgb = GREEN
    r.font.bold = True

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(2.05), Inches(11.8), Inches(1.3))
    r = tb.text_frame.paragraphs[0].add_run()
    r.text = "WeightMate AI 健康管理智能体"
    r.font.size = Pt(44)
    r.font.bold = True
    r.font.color.rgb = DARK

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(3.45), Inches(11.8), Inches(1.0))
    p = tb.text_frame.paragraphs[0]
    r = p.add_run()
    r.text = "Python · FastAPI · Function Calling · RAG · 语音/TTS · 视觉 · 多端同步"
    r.font.size = Pt(19)
    r.font.color.rgb = MUTED

    tb = slide.shapes.add_textbox(Inches(0.9), Inches(4.95), Inches(11.5), Inches(1.5))
    for i, line in enumerate(
        [
            "在线演示：https://app.zhinengzhuli.xyz/agent/",
            "GitHub：https://github.com/wszgbd666-svg/weightmate-ai",
            "SDD 文档：docs/sdd/01-spec · 02-design · 03-tasks · 04-product-analysis · 05-accounts-sync-dashboard · 06-tdd",
            "备用演示录屏：WeightMate-AI-2分钟备用演示.mp4（2:02 · 1080p）",
        ]
    ):
        p = tb.text_frame.paragraphs[0] if i == 0 else tb.text_frame.add_paragraph()
        r = p.add_run()
        r.text = line
        r.font.size = Pt(13.5)
        r.font.color.rgb = GREEN if i == 0 else MUTED


def main() -> None:
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    cover(prs)

    add_slide(
        prs,
        "选题：把「记录健康」变简单",
        [
            "【痛点】减脂/养生 App 的流失不在功能少，而在记录成本高：查食物、称克数、算热量，坚持一周就放弃",
            "【场景 1】上班族：说一句「午饭番茄炒蛋盖饭 650 千卡」→ 确认卡片入库；拍外卖照片估热量并可改后保存",
            "【场景 2】养生人群：语音问「我偏寒湿体质适合练什么功法」→ 检索知识库并给出带来源的回答",
            "【场景 3】练功者：上传练功视频 → 浏览器抽 4 帧 → 结构化动作分析与建议，可一键记为运动",
            "【已有基础】官网 + React Native App（自研并上线）：步数原生模块、AI 教练语音/朗读/拍照识食物",
            "【本轮扩展】邮箱账号、手机↔电脑双向同步、健康数据看板、养生知识库检索、CSV 导出、最近会话",
            "> 语音、视觉、看板都围绕「少打字、真数据、能坚持」——不是为炫技而加",
        ],
        kicker="01 · 选题价值与需求分析（3+4 分）",
    )

    add_slide(
        prs,
        "功能清单与整体方案",
        [
            "【对话】SSE 流式（POST /api/chat/stream）+ WebSocket（/ws/chat），事件 tool/confirm/citation/delta/done",
            "【智能体】Function Calling：14 个常驻工具 + 可选联网搜索（记录/查询/分析/总结/记忆），写操作先确认后落库",
            "【RAG】自研 TF-IDF：6 类 39 个知识块（营养/运动/中医体质/八段锦·太极·金刚功），带来源与低置信度提示",
            "【语音】网页 Web Speech 语音输入 + speechSynthesis 朗读；App 原生 SpeechRecognizer + TextToSpeech",
            "【视觉】食物照片→可编辑估算→记入饮食；视频 4 帧→ JSON 结构化动作分析→ 记为运动",
            "【账号与同步】邮箱+密码（PBKDF2）注册登录；POST /api/sync 以 client_id 幂等双向同步（饮食/体重/运动/档案/目标）",
            "【网页功能】可编辑汇总、看板（目标进度/体重曲线/7 日热量）、知识库检索、最近会话、CSV 导出、档案目标弹窗",
            "【数据】SQLModel + SQLite：users / profiles / meal_logs / weight_logs / exercise_logs / step_logs / sync_docs 等",
        ],
        kicker="02 · 功能列表与技术选型",
    )

    add_slide(
        prs,
        "SDD + TDD：规格到代码再到测试",
        [
            "【规格说明书】docs/sdd/01-spec.md v1.6：F-01 ~ F-48，全部 Given-When-Then 可验收（含 v1.5 账号/同步、v1.6 看板）",
            "【技术设计】02-design.md v1.6：架构图/模块/ER/接口 + 一致性矩阵；05 专门写同步时序、幂等与墓碑规则",
            "【任务清单】03-tasks.md：T-01 ~ T-13 及 T5/T6/T7 系列，逐条对应文件与提交哈希（如 a8e7280、15fd822）",
            "【TDD】06-tdd.md：先测后改，红→绿 8 个真实案例（时区 aware、邮箱校验、墓碑优先、看板公式…）",
            "【自动化】pytest 74 passed（14 文件）+ App tsc 0 错 / tsx 61 passed；GitHub Actions main a8e7280 全绿",
            "【GitHub】feature 分支 → --no-ff 合并 main；早期 phase2–4 有 PR #1–#3 评审记录，移动端另有独立源码分支",
            "【双创分析】04-product-analysis.md：竞品（薄荷/Keep/通用大模型）、3 类画像、4 种商业模式",
        ],
        kicker="03 · SDD 驱动与测试（10 分 + 双创加分）",
    )

    add_slide(
        prs,
        "技术架构与关键实现",
        [
            "【架构】浏览器/App → nginx :443（/agent/ 保留前缀代理）→ FastAPI :8003 → SQLite；LLM=DeepSeek，视觉=ArK 多模态",
            "【智能体循环】模型规划（最多 4 轮工具）→ 校验参数 → 执行/确认令牌 → 流式回答；工具错误作为观察回传",
            "【同步协议】client_id = 记录 UUID；同请求墓碑优先删除；按 (user_id, client_id) 幂等 upsert；文档 updatedAt LWW",
            "【同步触发】App 登录/启动、回前台、写操作 1.5s 防抖、手动「立即同步」；网页改档案目标写 sync_docs 供手机拉取",
            "【看板】Mifflin-St Jeor：BMR/TDEE/建议摄入（减脂-400、上限保护）/蛋白 1.6g/kg；真实记录聚合 7 日/30 日序列",
            "【安全】PBKDF2-SHA256 加盐口令（12 万次）、HMAC Token、不诊断/不开方、热量下限、上传 ≤20/50MB、密钥只存服务器 .env",
            "【前端】原生 JS 单页：SSE/WS 双通道、Markdown-lite 渲染（先转义防 XSS）、SVG 图表、全屏 app-shell 布局",
        ],
        kicker="04 · 核心实现（40 分权重）",
    )

    add_slide(
        prs,
        "现场演示（2 分钟）与备用路径",
        [
            "1. 打开 https://app.zhinengzhuli.xyz/agent/ → 邮箱登录演示账号（demo2026@weightmate.cn）→ 最近会话 / 今日汇总（540 千卡 · 步数 6789）",
            "2. 输入「帮我记录：午饭鸡胸肉沙拉 420 千卡，蛋白 38 克」→ 弹确认卡片 → 点确认落库，今日汇总 540→960",
            "3. 点快捷问题「体质与功法」→ 知识库检索 39 块 + 可追溯来源引用；右上可切 SSE / WebSocket",
            "4. 点 🎤 语音提问（真实麦克风，识别后自动发送）+ 🔊 朗读 / ⏹ 停止；点 📷 上传食物图 → 可改估算（约 480 千卡）→ 确认记入（960→1440）",
            "5. 点 🎬 上传练功视频 → 浏览器抽 4 帧 → 识别太极拳练习 + 动作建议 → 「记为运动」（20 分钟 · 约 68 千卡）",
            "6. 下拉看板：能量目标 1440/1901、体重 SVG 曲线、7 日热量柱图；「编辑档案与目标」实时重算；「导出 CSV」",
            "7. 手机 App（1.5.1）「我的 → 账号与云同步」登录同邮箱 → 手机记一条 → 网页刷新可见；网页删除 → 手机立即同步消失",
            "> 备用录屏已就绪：WeightMate-AI-2分钟备用演示.mp4（2:02 / 1080p，流程同 1–6；等待视觉模型的片段 ×16 / ×15 加速并标注；语音输入以现场真实麦克风为准）",
        ],
        kicker="05 · 现场演示",
    )

    add_slide(
        prs,
        "工程质量与线上验证",
        [
            "【后端测试】pytest 74 passed：鉴权策略、邮箱账号、CRUD/422、工具/确认/重放、RAG 评测、记忆、同步协议、看板、CSV、备份、迁移",
            "【App 测试】tsc --noEmit 0 错；tsx --test 61 passed；APK 1.5.1/20 校验版本、签名一致（可覆盖安装）、包内关键串",
            "【CI】GitHub Actions：quality + build + agent-tests（Python 3.12 + compileall + pytest）；main 最新 af1fb4a",
            "【线上冒烟】/api/health 200；看板 BMR 1669 / TDEE 2295 / 摄入 1895 / 蛋白 115；同步双向、CSV、知识库命中均 200",
            "【本轮修复】桌面端 .app-shell 固定 100vh：长对话在 #messages 内滚动，输入框与右侧汇总常驻视口（1600×900 / 1366×768 实测，af1fb4a）",
            "【部署】systemd weightmate-agent（uvicorn 127.0.0.1:8003）+ nginx /agent/；scripts/backup_db.py 在线备份保留 10 份",
            "【安全】仓库无密钥（.env 忽略）；密码 PBKDF2、令牌 HMAC + 过期、Pydantic 校验与 401/409/422 用例；HTML/404 no-store + 资源 ?v=20261217h",
            "【工程规范】结构：app/（models/db/security/tools/agent/rag/vision/scheduler/sync）、tests/、static/、deploy/、docs/sdd/",
        ],
        kicker="06 · 质量保障（落地与运行质量 8 分）",
    )

    add_slide(
        prs,
        "产品价值、创新点与商业化",
        [
            "【竞品差异】薄荷/Keep/华为健康强在记录或内容，缺「个人数据 + 中医体质知识 + 工具调用」的组合；通用大模型不知道你吃了多少",
            "【用户画像】27 岁加班白领（减脂、外卖）、52 岁养生教师（怕冷便秘、怕被骗）、B 端健身房/康养机构（白牌 API）",
            "【创新 1】中医体质 + 现代营养融合：39 个知识块有来源、有安全边界（不诊断不开方、热量下限）",
            "【创新 2】多端同一账号：网页看板 + App 原生语音/计步 + 双向同步（client_id 幂等 + 墓碑），记录不丢不重复",
            "【商业模式】C 端订阅 18–28 元/月、增值方案 9.9–39 元/份、B 端 SaaS 5000–30000 元/年、内容与课程分成",
            "【成本】单台 2C/4G 服务器 + DeepSeek/视觉按量计费；SQLite 单文件 + 定时备份，适合个人/小团队冷启动",
        ],
        kicker="07 · 双创特色与商业分析（加分项）",
    )

    add_slide(
        prs,
        "总结、不足与下一步",
        [
            "【已交付】可运行智能体 + 官网/App 联动 + 邮箱账号 + 双向同步 + 看板/知识库/导出/会话 + SDD/TDD 文档 + 5 分钟 PPT + 2 分钟备用录屏（2:02/1080p）",
            "【量化】后端 74 测试、App 61 测试、30 个 API 路由、15 个工具、39 个知识块、3 个线上地址（官网 / /agent/ / APK）",
            "【不足】语音/视觉真机与浏览器手测未完全自动化；RAG 为 TF-IDF 非向量库；官网未加 /agent/ 入口；App 教练仍走旧 AI 通道",
            "【下一步】接入 embedding + 向量召回重排；App 教练切 FastAPI；配置 FCM 推送与联网搜索；补充身体围度/饮水/睡眠同步",
            "【答辩准备】可现场打开 Git 历史说明任意提交对应的 SDD 任务；可解释同步幂等、墓碑优先、密码哈希、看板公式推导",
            "> 演示地址：https://app.zhinengzhuli.xyz/agent/ ｜ GitHub：https://github.com/wszgbd666-svg/weightmate-ai",
        ],
        kicker="08 · 结语与致谢",
    )

    prs.save(OUT)
    print("saved", OUT, "slides:", len(prs.slides))


if __name__ == "__main__":
    main()
