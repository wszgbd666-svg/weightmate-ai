# docs/ppt · 5 分钟答辩 PPT（v1.7）

- **成稿**：`WeightMate-Agent-5min.pptx`（9 页，1280×720，学术深绿风）
- **源文件**：`v1.7/DESIGN.md`、`v1.7/slides/01–09.slide`、`v1.7/assets/*.jpg`
- **讲稿与问答**：`outline.md`
- **演示脚本与备用录屏说明**：`../demo-2min-script.md`

## 这一版改了什么（v1.7）

- 版式从「纯文字项目符号页」重做为设计稿：封面/结尾深绿满版 + 真实产品截图；内容页统一「眉题 → 细线 → 主标题 → 正文 → 页脚」母版，配有流程链、KPI 行、证据表、竞品对比表、产品截图证言等不同版式（相邻页不重复版式）。
- 配图全部为真实产品截图（来自 2 分钟备用录屏的录屏帧，`assets/`），不使用装饰插画。
- 文案与数据刷新为最新实测：74 pytest / 61 tsx / 30 API 路由 / 39 知识块 / GitHub Actions 最新 main `af1fb4a` / App 1.5.1(20) / 桌面端 100vh 布局修复；现场演示数字 540→960→1440、视频记运动 20 分钟约 68 千卡。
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
