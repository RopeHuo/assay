# Terminal-Bench 子集试点：free 模型双跑（2026-12-15）

问题：离开自有题（core 全员通过），在业界公开难题上，同 agent 换 free 模型还能测出差异吗？

## 方法

- 数据集：Terminal-Bench 2.1（89 题，Harbor Hub），先下载全量并逐题看 `task.toml` 超时与资源
- 子集选法：agent 超时 900s、CPU、无 GPU 的题中挑 6 道多样的（log-summary-date-ranges、kv-store-grpc、fix-git、regex-log、sanitize-git-repo、build-cython-ext）
- **oracle 守门**：改造后先跑 Harbor oracle，2 道被淘汰：
  - `fix-git`：构建期要 clone 一个现已无法公开访问的 GitHub 仓库（`could not read Username for https://github.com`），本地建不出镜像——预构建镜像在 Harbor 里又与 skip_install 路线冲突
  - `build-cython-ext`：oracle 解法在本环境未通过仓库自带测试（11 项挂 1 项），任务本身坏的
  - 剩余 **4 题**进入模型对比
- 运行通道：Harbor 0.28.0，agent=`opencode-v2`，模型=`opencode/deepseek-v4.1-flash-free` vs `opencode/hy4-flash-free`（按要求只用名字带 `free` 的模型，不消耗订阅额度），每格 n=1，concurrency=2，agent 超时沿用任务默认 900s
- 关键改造（`scripts/prepare_tb_subset.py`）：Harbor 默认的容器内 npm 安装 OpenCode 在本机 360s/1440s 两档超时下都装不完，所以改为构建期把 OpenCode 2.5.1 装进任务镜像、运行时 `--ak skip_install=true`，并删掉 `task.toml` 的 `docker_image` 让 Harbor 走本地构建。改造后 oracle 4/4 通过才开跑。

## 结果（reward 为判卷终值）

| 任务 | deepseek-v4.1-flash-free | hy4-flash-free |
| --- | --- | --- |
| log-summary-date-ranges | ✅ 1.0（19s） | ✅ 1.0（30s） |
| kv-store-grpc | ✅ 1.0（42s） | ❌ 0.0（900s 超时） |
| regex-log | ✅ 1.0（121s，agent 非零退出但判卷通过） | ✅ 1.0（85s） |
| sanitize-git-repo | ❌ 0.0（160s） | ✅ 1.0（59s） |
| **合计** | **3/4** | **3/4** |

token（Harbor `agent_result` 合计）：DeepSeek 输入 1,884,028 / 输出 13,796（其中 sanitize 一题烧掉 1,498,952 输入）；Hy 输入 476,883 / 输出 7,335。墙钟：DeepSeek 4m37s vs Hy 15m27s（差距主要来自 kv 一题的 900s 超时）。注：两家 cost 均无法报（free 档），只比 token。

## 失败归因（看轨迹和判卷输出，不是猜）

- **Hy × kv-store-grpc（超时）**：双层失败。① 它把 proto 字段命名为 `val`，自测 client 用同名所以"set 42 → get 42"全过，但判卷用 `value=` 调用直接报错（`Protocol message SetValRequest has no "value" field`，判卷 5/7 过、server 在跑也认）。② 它把 server 以后台进程方式拉起，会话迟迟不退出，白白耗到 900s 上限——超时后 Harbor 仍跑了判卷并计 0。
- **DeepSeek × sanitize-git-repo**：秘密清除两项判卷已过，挂在 `test_no_other_files_changed`：改写 git 历史后留下一个无法解析的引用 SHA（`d6987af0... missing`），判卷读历史时抛错。它在这题烧了 150 万输入 token——大仓库里反复读文件。
- **DeepSeek × regex-log**：agent 进程非零退出，但最终工作区正确、判卷 1.0。若只看退出码会误判失败，这正是 outcome-driven 判卷的价值，是 assay 与 Harbor 的共同设计。

## 结论与局限

- 公开难题上通过率立刻有了区分度（两家各 3/4、失败点还完全不同），对比 core 的 47/48 天花板——**任务难度就是测量上限**这句话有了实证。
- n=1 只能做定性分析，不能排名；free 档的限流与模型版本漂移也会污染结果，本轮未观察到限流类异常。
- 公开题只适合能力探针：训练污染决定了它不能用来做选型决策，正式题仍走自有/私有路线。且 2/6 的淘汰率说明：任何公开集进实验室前都要先过 oracle 门。
- TB 子集暂未导入 assay 的 `suites/`：这类任务的工作区靠镜像构建期生成（如 log 题的日志、sanitize 的 git 仓库），assay 的 docker 档用宿主目录 bind-mount 覆盖 `/app` 会遮蔽镜像内状态。导入需要先把镜像内工作区物化出来，是独立的一步改造。

复现：

```bash
harbor download terminal-bench/terminal-bench-2-1 -o ./tb21
uv run python scripts/prepare_tb_subset.py --source ./tb21/terminal-bench-2-1 --out ./tb-subset
harbor run -p ./tb-subset -a opencode-v2 -m opencode/deepseek-v4.1-flash-free \
  --ak skip_install=true -y -o ./jobs --environment-build-timeout-multiplier 2 --n-concurrent 2
```
