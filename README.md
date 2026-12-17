# assay

**任何模型 × 任何智能体，在同一批任务上评测。**

assay 是一个评测运行框架：任务集 × agent（opencode、Claude Code、Codex……）× 模型构成矩阵，每一格跑若干次 trial，判卷只看最终工作区状态，全部证据落盘可复查。

> 状态：v0.3.4（含桌面 GUI，macOS 自动更新：Sparkle，见 `docs/testing-guide.md`）。引擎自研，但任务格式、判卷契约、轨迹形状对齐 Harbor / ATIF（见 `docs/design.md`）。已用真 Harbor（0.28.0）对全部 7 道任务做 oracle/nop parity 对照，双引擎 reward 逐格一致（见 `docs/design.md` 第 5 节）；`uv run python scripts/harbor_parity.py` 可复现。首次模型矩阵实验（同 agent 换模型，DeepSeek vs Hy）见 `docs/results-model-matrix-2026-12-15.md`；Terminal-Bench 子集 free 模型试点见 `docs/results-terminal-bench-free-2026-12-15.md`。

## 为什么需要它

- 公开榜单测的是别人家的题目，容易被训练数据污染（SWE-bench Verified 已因此于 2026 年被弃报）；选型决策要靠自有、私有、未泄漏的任务集。
- 单看模型分数没用：同一个模型换脚手架（harness）表现会变。assay 评的是 **agent × model 组合**，外加中立脚手架与 oracle/nop 基线。
- 无证据不结论：每次 trial 留 prompt、原始输出、文件 diff、判卷输出、耗时与失败分类。分数必须能被复查。

## 快速开始

需要 [uv](https://docs.astral.sh/uv/)（它会按 `.python-version` 拉 Python 3.12 并建 `.venv`，项目本身零第三方依赖）。Docker 沙箱另需 Docker 引擎（Docker Desktop 或 Colima：`brew install colima docker && colima start`）。

```bash
uv run assay list --suite suites/smoke          # 看任务 + 探测本机 agent / docker
uv run assay oracle-check --suite suites/smoke  # oracle 必须全对、nop 必须全错
uv run assay run --suite suites/smoke --agent opencode
uv run assay run --suite suites/smoke --agent opencode --model opencode-go/glm-5.3-flash
uv run assay run --suite suites/smoke --agent opencode --sandbox docker   # 容器隔离
uv run assay run --suite suites/smoke --targets targets.example.json --n-attempts 3 --jobs 2
```

沙箱两档（`--sandbox` 或 target 的 `"sandbox"` 字段）：`local` 在宿主目录副本里跑（快、无需守护进程）；`docker` 按任务 `environment/Dockerfile` 构建镜像、容器内只挂工作区，tests/ 与 oracle 解法在判卷阶段才复制进容器（Harbor 式阶段分离）。Docker 模式下 opencode 的 auth.json/opencode.json 以只读文件挂载入容器，agent 版本在任务 Dockerfile 里钉版保证可复现（OpenCode 2 需走 v2 安装线，见 `suites/smoke/*/environment/Dockerfile`）。

任务集两套：`suites/smoke`（3 道 trivial/easy 冒烟题）与 `suites/core`（4 道 medium 题：多文件 bugfix、配置合并、CSV 汇总、JSONL 规范化，均带可见项目测试作 PASS_TO_PASS 基线 + 防篡改哈希断言）。全部 7 道任务与 Harbor 双向兼容（`environment/Dockerfile` 自带 COPY starter、`tests/test.sh` 双引擎找 reward 路径），可用 `scripts/harbor_parity.py` 一键复跑双引擎对照。

## 桌面版（GUI）

macOS Apple Silicon：从 [Releases](https://github.com/RopeHuo/assay/releases) 下载 DMG（或 zip）拖入 Applications。包内含冻结的 assay 引擎二进制（PyInstaller），无需预装 Python/uv；仅 docker 沙箱需要本机 Docker 引擎在运行（界面顶部状态灯会提示）。应用为 ad-hoc 签名未公证，首次打开请右键 → 打开（其他电脑上的完整安装与测试说明见 `docs/testing-guide.md`）。真实模型目标优先用名字带 `-free` 的，不消耗付费订阅额度。

GUI 与 CLI 共用同一引擎：左侧选套件/任务/目标发起评测并看实时日志，右侧看历史、矩阵总览与每次 trial 的证据（diff / 轨迹 / 判卷输出）。GUI 的 runs 存放在应用 userData 目录，与仓库 `runs/` 互不干扰。

桌面端开发（与 braid 同栈：Electron 45 + electron-vite 6 + React 19 + Tailwind v4）：

```bash
cd desktop    # 需 Node 22 + pnpm 9（packageManager 已钉版）
pnpm install
pnpm dev      # 开发运行（通过 uv run 调用仓库引擎）
pnpm build:backend   # PyInstaller 冻结引擎到 build/backend/assay
pnpm dist:mac        # 打 DMG + zip(arm64) 到 dist/
```

产物在 `runs/<时间戳-套件名>/`（不进 git）：

```text
<task>__<target>/            一次 trial 的全部证据
  workspace/                 agent 改动后的工作区
  result.json                reward、失败分类、耗时、改动文件清单
  trajectory.json            指令 + agent 原始输出（ATIF 对齐见 design.md）
  diff.patch                 相对起始环境的文件 diff
  stdout.txt / stderr.txt    agent 原始流
  verifier-stdout.txt        判卷输出
  reward.txt                 判卷契约：1 / 0（或 JSON 多维 reward）
summary.md / summary.html / summary.json   矩阵汇总
```

> ⚠️ 安全：trial 用 agent 自己的权限和 `--auto` 方式运行。`local` 档只是目录隔离（agent 理论上能摸到工作区外），正式跑分推荐 `docker` 档；任务的 `tests/` 在 agent 执行期间不可见，判卷只看最终状态。

## 任务格式（Harbor 子集）

```text
my-task/
  instruction.md     给 agent 的指令
  task.toml          [metadata] id/category/difficulty/tags，[agent]/[verifier] timeout_sec
  environment/       起始文件（local 档复制为工作区；Dockerfile 定义 docker 镜像）
  tests/test.sh      判卷：检查最终状态，reward 写入 $REWARD_FILE
  solution/solve.sh  oracle 解法（任务能解的证明）
```

铁律：**新任务必须先过 `oracle-check`**（oracle 得 1、nop 得 0），否则任务本身有问题，测出的分数没有意义。

## 统计口径

- pass = reward ≥ 1； harness 错误（`agent_missing`/`infra_error`）单列，但**留在分母**，不许悄悄剔除。
- 单次运行只说明方向；下结论用 `--n-attempts 3+` 看每格均值。
- 失败分类：`agent_timeout`、`agent_exit_nonzero`、`reward_zero`、`verifier_timeout`，与 infra 错误分开。

## 文档

- [设计：与 Harbor/ATIF/SWE-bench 的关系](docs/design.md)
- [路线图：从自研引擎到 Harbor 对照（兼学习路径）](docs/roadmap.md)

## 测试

```bash
uv run python -m unittest discover -s tests -v
# 真 Docker 集成测试（构建镜像，约两分钟起，用缓存后更快）：
ASSAY_DOCKER_TEST=1 uv run python -m unittest tests.test_engine.TestDockerTrial -v
```

## License

MIT
