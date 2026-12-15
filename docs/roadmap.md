# 路线图：自研核心 + Harbor 对照（兼学习路径）

目标双修：(1) 解决真实需求——任何模型 × 任何智能体横评；(2) 吃透评测项目搭建，为向评测方向求职攒可展示的作品与谈资。每一阶段的验收物就是下一阶段的素材。

## 阶段 0：概念（已完成调研）

读：Harbor 任务格式文档、Terminal-Bench 2.0 论文（重点看 error analysis）、ATIF 规范、SWE-bench harness 的 FAIL_TO_PASS/PASS_TO_PASS 判卷、Inspect AI 的 epochs/误差棒。

已吸收的共识写在 `design.md`。这一阶段对应岗位关键词：**benchmark 设计、outcome-driven grading、污染与泄漏、统计口径**。

## 阶段 1：自研最小引擎 ✅ 已完成（v0.0.1，含提前落地的 Docker 档）

- Harbor 子集任务格式、`tests/` 隔离、reward 契约
- `oracle`/`nop` 任务自检（任务可解性与平凡性守门）
- 通用 CLI adapter（opencode 已验证；claude-code/codex 同接口预置）
- trial 全证据落盘、失败分类、矩阵多次重复、summary 三件套
- 单元测试守住引擎行为（相对路径二次解析这类 bug 就是测试抓的）

对应岗位关键词：**harness 工程、沙箱隔离、超时/重试/并发、失败分类、可复现证据链**。

## 阶段 2：与 Harbor 对照（oracle parity 已完成，剩 agent 层对照）

1. ✅ `uv tool install harbor`（0.28.0），真实 Harbor 跑本仓库全部任务；
2. ✅ parity（oracle/nop）：同一任务集两套引擎的 reward 逐格一致（14/14），差异都是格式层（starter COPY、reward 路径、`[task]` 段），已修并记录在 `design.md` 第 5 节；`scripts/harbor_parity.py` 一键复跑；
3. 用 Harbor 的 `opencode` agent 跑同一模型，与 assay 侧结果对照（agent 层 parity，需要凭据注入容器）；
4. ✅ 跑 Terminal-Bench 2.1 子集试点（4 题经 oracle 守门，Harbor+opencode-v2，free 模型 DeepSeek/Hy 各 3/4，失败归因清晰，见 `results-terminal-bench-free-2026-12-15.md`；Harbor 容器内 npm 装 OpenCode 超时，改用镜像预装+`skip_install`，工具固化在 `scripts/prepare_tb_subset.py`）；剩 `terminus-2` 中立脚手架同题对照与扩子集；
5. 轨迹升级：解析各 harness 原生事件流导出 ATIF v2 步骤，回答“它在哪一步、因为什么失败”；
6. Docker 环境模式：~~任务补 `environment/Dockerfile`~~ 已在 v0.0.1 落地（本地目录退为快速通道）；Harbor 的云沙箱 provider（Daytona/Modal）仍未接。

对应岗位关键词：**主流框架精通（Harbor/Inspect）、轨迹分析、跨 harness 公平比较**。

## 阶段 3：自有任务集长大（core 套件已落地，继续加难）

- 难度梯度：smoke（3 道 trivial/easy）→ core（4 道 medium，已落地）→ 真实仓库改动（带依赖安装与回归测试）→ 长程任务（多文件、多轮）；
- ✅ 每题 PASS_TO_PASS 回归项与防作弊项（core 全员标配：可见项目测试作基线、隐藏判卷里嵌受保护文件哈希断言，改考卷必挂）；
- ✅ 多模型对照已跑（2026-12-15，DeepSeek/Hy 各两档 × core × n=3，见 `results-model-matrix-2026-12-15.md`）：结论是 core 只有效率轴区分度、通过率全在天花板——下一批任务必须先把难度拉上去（真实仓库改动带依赖、长程多步），再谈模型排名；
- 成本维度：OpenCode 的 token/费用已接入（v0.2.1，订阅模式 cost=0 只看 token）；其他 harness 按各自 usage 格式补，“pass 率/每美元”一起看；
- LLM 裁判（可选）：独立 grader 模型 + rubric，只给确定性判卷覆盖不了的主观项，且永远不单独定论；
- 失败分析报告：按 failure taxonomy 聚类，写成一篇可公开的分析（学 Terminal-Bench 的 error analysis 体例）。

对应岗位关键词：**任务作者能力、评测集治理、成本-效果权衡、失败分析写作**。

## 阶段 4（远期）：产品化

按需：GHA 定时跑回归并 diff 基线、团队共享的私有榜单页、接入 Inspect AI 补通用/安全评测。明确不做：SaaS、替厂商宣传的榜单。

桌面 GUI 已在 v0.1.0 落地（Electron+React 与 braid 同栈，PyInstaller 冻结引擎随包，macOS arm64 先行）：发起评测、实时日志、历史与矩阵、trial 证据浏览。Windows 与公证签名后续按 braid 的双平台经验补。

## 阅读清单（按阶段取用）

- Harbor 文档：tasks overview / pre-integrated agents / loading trajectories
- Terminal-Bench 2.0 论文（ICLR 2026）：任务构成、Terminus-2、error analysis
- ATIF：<https://atif.harborframework.com/>（canonical actions 目录）
- SWE-bench：官方 harness 的 Docker 评测与 FAIL_TO_PASS 定义
- Inspect AI：epochs、reducers（mean/pass-at-k）、grader 模型隔离
