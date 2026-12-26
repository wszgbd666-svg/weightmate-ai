# docs/ppt · 5 分钟答辩 PPT（v1.7）

- **成稿**：`WeightMate-Agent-5min.pptx`（12 页正文，无附录；04 SDD 截图页 / 05 TDD 具体 / 09 技术加分 / 11 双创画像，1280×720，学术深绿风）
- **源文件**：`v1.7/DESIGN.md`、`v1.7/slides/01–12.slide`、`v1.7/assets/*.jpg`
- **讲稿与问答**：`outline.md`
- **演示脚本与备用录屏说明**：`../demo-2min-script.md`

## 这一版改了什么（v1.7）

- 版式从「纯文字项目符号页」重做为设计稿：封面/结尾深绿满版 + 真实产品截图；内容页统一「眉题 → 细线 → 主标题 → 正文 → 页脚」母版，配有流程链、KPI 行、证据表、竞品对比表、产品截图证言等不同版式（相邻页不重复版式）。
- 配图全部为真实产品截图（来自 2 分钟备用录屏的录屏帧，`assets/`），不使用装饰插画；另有 3 张由真实测试输出 / 源码 / git 日志渲染的证据图：`tdd_terminal.png`、`tdd_code.png`、`git_log.png`（`v1.7/make_evidence_images.py` 可复现），用于第 05 / 09 页。
- 文案与数据刷新为最新实测：82 pytest / 61 tsx / 44 API 路由 / 39 知识块 / main `945454d` / App 1.5.5(24)；现场演示数字 540→960→1440、视频记运动 20 分钟约 68 千卡。
- **v1.7.1（2026-12-22）**：全篇数字同步到最新；正文页脚注明「9 页 + 附录」。
- **v1.7.2（2026-12-22）**：把「证据在哪」索引附录替换成 3 页**具体内容**——附录 A TDD（测试统计、8 组红→绿、17 个测试文件分布、命令与 CI）；附录 B 双创 +2（5 类竞品、3 类画像、4 种收入、成本与路径）；附录 C 其他加分项（技术综合度 4 类、创新性 3 点、SDD/GitHub/任务/线上证据、否决项实现位置）。
- **v1.7.3（2026-12-22）**：正文 08 移除「四种收入 / 成本与落地路径」块并改为全宽竞品表（收入明细只在附录 B）；附录 A/B/C 全部改为与 03 页相同的「左编号步骤 + 右标签行 + 2 张真实截图」结构（TDD 终端与代码、双创看板与识别卡、其他加分 git log 与确认卡片）。
- **v1.8（2026-12-22）**：取消「附录」——三页内容按叙事顺序插入正文：`05 TDD 具体内容`（紧随 04）、`09 技术加分与创新留痕`（紧随 08 工程质量）、`11 双创画像、收入与成本`（紧随 10 双创商业分析）；页眉改为连续章节号（03 / 07 / 08），页脚统一 `NN / 12`，正文页眉「5 分钟答辩 · 12 页」；`outline.md` 重排为 12 页时间表。
- 全篇版本管理平台统一写 **GitHub**（仓库、提交历史、PR、Actions）。
- **v1.9（2026-12-26）**：第 04 页由纯文字总览改为 **SDD 截图页**——保留 4 步链路，新增 2 张真实 GitHub 截图：`assets/sdd_github_docs.png`（docs/sdd 目录 11 份文档 + 最近提交）与 `assets/sdd_github_gwt.png`（01-spec.md 的 Given-When-Then 片段）；底部列出在线文档 12 篇与 08–11 增量设计。同步全篇数据：pytest **93**（19 文件）、tsx **72**（5 套）、App **1.5.6/25**、main **fc02211**；重新生成 `tdd_terminal.png` 与 `git_log.png`（最新 5 次真实提交）；修正口令哈希文案（统一写为代码里的 pbkdf2_sha256）。截图来源为公开仓库 `wszgbd666-svg/weightmate-ai` 的 GitHub 页面实拍（Edge + Playwright，2x 裁切）。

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
