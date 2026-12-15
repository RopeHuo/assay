# 设计：站在 Harbor 的肩膀上，自研引擎

## 1. 业界共识（2026）与 assay 的取舍

| 共识 | 出处 | assay 的做法 |
| --- | --- | --- |
| 任务 = 指令 + 隔离环境 + 程序化判卷 + oracle 解法；按最终状态判分，不信过程自述 | Harbor / Terminal-Bench 2.0 | 任务格式即 Harbor 子集；agent 无论超时或报错都照常判卷 |
| trial = agent 在单任务上的一次尝试；结论是 agent × model × task × n 的矩阵统计，不是单点分数 | Terminal-Bench 2.0（32,155 trials） | `--targets` × `--n-attempts` 矩阵；报告均值、每格通过数 |
| 轨迹统一格式 ATIF（canonical actions）才能跨 harness 比较 | ATIF v2（Harbor 生态） | v0 先存原始流 + `assay-trajectory/0.1`；解析各 harness 原生事件为 ATIF 是第二阶段 |
| 确定性判卷优先；LLM 裁判必须用独立 grader 模型 | Inspect AI、SWE-bench 经验 | v0 无 LLM 裁判；加时 grader 与被测模型必须分离配置 |
| 公开榜单会泄漏，决策题要用自有私有题；回归要测 PASS_TO_PASS | SWE-bench Verified 弃报（2026-02） | 自有任务集 + `tests/` 对 agent 不可见；后续任务加“不得破坏既有测试”项 |
| 脚手架本身影响成绩，要有中立基线解耦模型与 harness | Terminus-2 | 内置 `oracle`（可解性）与 `nop`（平凡性）；接入 Terminus-2 为后续 |
| 每任务独立沙箱、可复现 | Harbor（Docker/Daytona/Modal/E2B） | v0.0.1 已实现 docker 档：任务 `environment/Dockerfile` 建镜像，容器只挂工作区，tests/与解法判卷阶段才入容器；local 目录档保留为快速通道 |

为什么不直接用 Harbor：直接用能跑，但学不到任务设计、判卷契约、trial 编排、失败分类这些核心手艺；自研一个格式兼容的子集，再用 Harbor 做 parity 对照，两头都占。详见 `roadmap.md`。

## 2. 核心对象

- **Task**：`instruction.md + task.toml + environment/ + tests/ + solution/`。
  `tests/` 在 agent 工作区之外——agent 改不到自己的考卷；判卷脚本在副本的最终状态上运行。
- **Target**：矩阵的一格 = agent 预设（`opencode`/`claude-code`/`codex`/`cli`/内置 `oracle`/`nop`）+ 模型名 + 可选 env/timeout 覆盖。`targets.json` 是可提交的配置，跑分结果不进 git。
- **Trial**：一次尝试。隔离复制环境 → 拍文件哈希快照 → 子进程跑 agent（cwd=工作区，超时）→ 判卷（`tests/test.sh`，reward 写入 `$REWARD_FILE`）→ diff 证据。
- **Reward**：`1`/`0` 二值起步，契约允许 JSON 多维 reward（`{"reward": 0.5, ...}`），与 Harbor 一致。

## 3. 失败分类（先分清是谁的错）

| failure_kind | 含义 | 计入分数？ |
| --- | --- | --- |
| `""` | 通过（reward ≥ 1） | 是 |
| `reward_zero` | agent 正常结束但没做对 | 是 |
| `agent_timeout` / `agent_exit_nonzero` | 过程异常，但按最终状态判卷 | 是（reward 决定） |
| `verifier_timeout` | 判卷超时，reward 强制 0 | 是 |
| `agent_missing` / `infra_error` | 二进制不存在或 assay 自身异常 | 单列展示，留分母 |

## 4. Adapter 验证状态

| agent | 调用方式 | 状态 |
| --- | --- | --- |
| `opencode` | `opencode run --format json --auto --archived --model {model} {prompt}` | ✅ 本机已验证（opencode 2.4.6，2026-12-14；宿主 2/2、Docker 内 1/1）。坑：v1 安装线装不了 OpenCode 2，镜像须用 `opencode.ai/v2/install` 并钉版；auth 只能挂单个文件只读，挂整个数据目录会因写日志失败而崩 |
| `claude-code` | `claude -p {prompt} --output-format json --model {model}` | ⚠️ 未验证：本机未装，按官方 headless 模式预置；首次真跑前先核对 `claude --help` |
| `codex` | `codex exec --model {model} {prompt}` | ⚠️ 未验证：本机未装，同上先核对 `codex exec --help` |
| `oracle` / `nop` | `solution/solve.sh` / 空转 | ✅ 内置，`oracle-check` 守门 |

`{model}` 为空时，`--model {model}` 一对参数一起省略，用 harness 自身默认模型——这样同一套任务可以先用各家默认模型建立基线，再逐个替换模型做矩阵。

## 5. Harbor parity（2026-12-14，Harbor 0.28.0）

同一批任务在真 Harbor 与 assay 两套引擎上跑 oracle/nop，逐格比对 reward：**14/14 格一致**（7 道任务 × 2 个 agent：oracle 全 1.0、nop 全 0.0）。两档沙箱（assay local + docker）下 `oracle-check` 亦全过。复现：`uv run python scripts/harbor_parity.py`（需 Harbor 的 docker 环境能跑，本机另装了 `docker-compose` 插件）。

对照中发现并已修复的双引擎格式差异（都是真跑出来的，不是猜的）：

| 差异 | Harbor 的要求 | assay 原状 | 修法（任务侧） |
| --- | --- | --- | --- |
| starter 文件 | 镜像即工作区，Dockerfile 必须 `COPY` starter 进去 | local 档靠复制 `environment/` 目录，Dockerfile 没 COPY | 每个任务 Dockerfile 补 `COPY`（对 assay 两档无害） |
| reward 路径 | `tests/test.sh` 写 `/logs/verifier/reward.txt`，tests 在 `/tests` | 用 `$REWARD_FILE` / `$TASK_TESTS` 环境变量 | test.sh 双模式：有 env 用 env，否则回退 Harbor 路径 |
| task.toml | `schema_version = "1.4"` + `[task] name = "org/name"` | 只有 assay 的 `[metadata]` | 并存：加 `[task]` 段，`[metadata]` 给 assay 读，Harbor 忽略多余字段 |

未做的 parity：用 Harbor 的 `opencode` agent（需要把模型凭据注入容器）与 assay 侧真 agent 结果对照——这属于 agent 层差异而非引擎层，排在 core 任务集扩充之后。

## 6. 已知简化（不装懂）

- 轨迹只有原始文本流，没有逐工具步骤；逐步骤 ATIF 需要解析每个 harness 的原生事件流（opencode `--format json`、Claude 的 JSONL、Codex 的 JSONL）。
- local 档隔离弱于 docker 档（同一宿主文件系统）；docker 档的工作区是宿主bind-mount，容器系统层隔离但工作区文件对宿主可见——刻意取舍，换取判卷阶段的简易状态交接。云沙箱 provider 未接。
- 成本统计只覆盖 OpenCode：聚合其 `step_finish` 事件的 tokens/cost 进 `result.json` 与汇总（订阅模式 cost 上报 0，token 口径可用）；其他 harness 的 usage 格式各异，未接则记 null，不猜。首次矩阵实验见 `docs/results-model-matrix-2026-12-15.md`。
- core 套件 4 道 medium 题用本机默认模型（OpenCode）单次尝试 4/4 通过（20–83 秒/题）：能证明题目可解、判卷不冤枉人，但区分度还没测出来——拉开档次需要弱模型对照或更难的题。
