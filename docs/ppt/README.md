# docs/ppt · 5 分钟答辩 PPT（v1.7）

- **成稿**：`WeightMate-Agent-5min.pptx`（9 页正文 + 3 页内容附录：A TDD / B 双创 / C 其他加分项，1280×720，学术深绿风）
- **源文件**：`v1.7/DESIGN.md`、`v1.7/slides/01–12.slide`、`v1.7/assets/*.jpg`
- **讲稿与问答**：`outline.md`
- **演示脚本与备用录屏说明**：`../demo-2min-script.md`

## 这一版改了什么（v1.7）

- 版式从「纯文字项目符号页」重做为设计稿：封面/结尾深绿满版 + 真实产品截图；内容页统一「眉题 → 细线 → 主标题 → 正文 → 页脚」母版，配有流程链、KPI 行、证据表、竞品对比表、产品截图证言等不同版式（相邻页不重复版式）。
- 配图全部为真实产品截图（来自 2 分钟备用录屏的录屏帧，`assets/`），不使用装饰插画；附录另有 3 张由真实测试输出 / 源码 / git 日志渲染的证据图：`tdd_terminal.png`、`tdd_code.png`、`git_log.png`（`v1.7/make_evidence_images.py` 可复现）。
- 文案与数据刷新为最新实测：82 pytest / 61 tsx / 44 API 路由 / 39 知识块 / main `945454d` / App 1.5.5(24)；现场演示数字 540→960→1440、视频记运动 20 分钟约 68 千卡。
- **v1.7.1（2026-12-22）**：全篇数字同步到最新；正文页脚注明「9 页 + 附录」。
- **v1.7.2（2026-12-22）**：把「证据在哪」索引附录替换成 3 页**具体内容**——附录 A TDD（测试统计、8 组红→绿、17 个测试文件分布、命令与 CI）；附录 B 双创 +2（5 类竞品、3 类画像、4 种收入、成本与路径）；附录 C 其他加分项（技术综合度 4 类、创新性 3 点、SDD/GitHub/任务/线上证据、否决项实现位置）。
- **v1.7.3（2026-12-22）**：正文 08 移除「四种收入 / 成本与落地路径」块并改为全宽竞品表（收入明细只在附录 B）；附录 A/B/C 全部改为与 03 页相同的「左编号步骤 + 右标签行 + 2 张真实截图」结构（TDD 终端与代码、双创看板与识别卡、其他加分 git log 与确认卡片）。
- 全篇版本管理平台统一写 **GitHub**（仓库、提交历史、PR、Actions）。

## 如何再生成

本稿用 slidep 的页面源文件生成（设计规范见 `v1.7/DESIGN.md`）：

```bash
cd docs/ppt/v1.7
slidep create WeightMate-Agent-5min.pptx   # 或使用已有成稿逐页 replace
slidep page append WeightMate-Agent-5min.pptx --dsl-file slides/01.slide
# 02–08 为内容页追加/替换时加 --visual；09 为结尾页不加
slidep page append WeightMate-Agent-5min.pptx --dsl-file slides/02.slide --visual
```

> 说明：旧的 `make_ppt.py`（v1.6 纯文字版生成脚本）已由本目录的 `.slide` 源文件取代并移除。
