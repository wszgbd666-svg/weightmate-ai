# docs/ppt · 5 分钟答辩 PPT（v1.7）

- **成稿**：`WeightMate-Agent-5min.pptx`（9 页正文 + 1 页附录「评分对照与加分项」，1280×720，学术深绿风）
- **源文件**：`v1.7/DESIGN.md`、`v1.7/slides/01–10.slide`、`v1.7/assets/*.jpg`
- **讲稿与问答**：`outline.md`
- **演示脚本与备用录屏说明**：`../demo-2min-script.md`

## 这一版改了什么（v1.7）

- 版式从「纯文字项目符号页」重做为设计稿：封面/结尾深绿满版 + 真实产品截图；内容页统一「眉题 → 细线 → 主标题 → 正文 → 页脚」母版，配有流程链、KPI 行、证据表、竞品对比表、产品截图证言等不同版式（相邻页不重复版式）。
- 配图全部为真实产品截图（来自 2 分钟备用录屏的录屏帧，`assets/`），不使用装饰插画。
- 文案与数据刷新为最新实测：82 pytest / 61 tsx / 44 API 路由 / 39 知识块 / main `945454d` / App 1.5.5(24)；现场演示数字 540→960→1440、视频记运动 20 分钟约 68 千卡。
- **v1.7.1（2026-12-22）**：全篇数字同步到最新；新增第 10 页附录「评分表每一栏，都有对应证据」（SDD 10 / GitHub 10 / 技术 40 / 落地 8 / PPT 12 / 答辩 13 / 双创 +2 / 否决项 + 三句话答辩口径 + 演示兜底清单）；正文页脚注明「9 页 + 附录」。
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
