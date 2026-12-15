# 模型矩阵实验：DeepSeek vs Hy（同 agent，不同样）

日期：2026-12-15。问题：固定 harness，只换模型，assay 能测出差异吗？

## 方法

- agent：`opencode`（宿主 v2.5.1），四格完全一致，只变 `--model`
- 模型：`opencode-go/deepseek-v4.1-flash`、`opencode-go/hy4-flash`、`opencode-go/deepseek-v4-pro`、`opencode-go/hy4`（订阅内额度，`cost` 上报为 0，所以成本轴只报 token，不报美元）
- 任务：`suites/core` 4 道 medium 题；沙箱：local；每格 `n=3` 尝试；`--jobs 3` 并行（耗时为并发下近似值，同组间可比）
- 判卷：确定性隐藏测试，reward 1/0；token 来自 OpenCode 事件流的 `step_finish` 字段聚合（assay 0.2.1 起原生支持）
- 原始证据：`runs/20261215-141330-core`（flash 配对）、`runs/20261215-142007-core`（旗舰配对），本地不进 git，结构见 README

## 结果

### 配对一：flash 档

| 模型 | 通过 | 非缓存 token | 其中 reasoning | cache read | 步数 | 平均耗时 | 工具调用分布（12 trial 合计） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| deepseek-v4.1-flash | 12/12 | 175,913 | 8,155 | 611,712 | 58 | 25.9s | read 23, shell 22, edit 9, glob 5, write 5 |
| hy4-flash | 12/12 | 316,927 | 45,531 | 1,557,760 | 111 | 60.2s | shell 69, read 36, edit 9, write 6 |

通过率打平（core 对这两家都是天花板），但效率差异在每一道题上都成立（耗时与 token 按题配对完全分离）：Hy 约花 1.8× token、2.3× 时间、~2× 步数；reasoning token 差 5.6 倍。行为构成上 Hy 的 shell 调用是 DeepSeek 的 3 倍、文本步数 66 vs 12——它更依赖反复跑命令验证，DeepSeek 更少步直达。

### 配对二：旗舰档

| 模型 | 通过 | 非缓存 token | 其中 reasoning | cache read | 步数 | 平均耗时（中位） |
| --- | --- | --- | --- | --- | --- | --- |
| deepseek-v4-pro | 11/12 (92%) | 362,905 | 54,817 | 1,488,934 | 104 | 159.4s (108.8s) |
| hy4 | 12/12 | 316,715 | 45,299 | 2,390,784 | 150 | 104.2s (106.2s) |

唯一失败：deepseek-v4-pro 在 csv-sales-summary 第 2 次尝试把空行算成 invalid（8 vs 期望 7），其余 7 个隐藏用例全过——是单条规格边角（"空行不计入任何一类"）的漏检，不是整体崩盘。榜单式解读（92% vs 100%）在这里是误导：差的就是这一格。Hy4 步数更多（150 vs 104）、edit/write 也更多，但平均更快且全过。

## 结论与局限

- **assay 能测出差异，但当前任务集只测得出效率轴**：通过率在四格全在天花板附近（47/48），token/步数/耗时反而稳定分开。想测能力轴，必须先有更难的题（真实仓库改动、多步长程）。
- n=3 太小：通过率格子粒度是 1/12 ≈ 8 个百分点，本实验不能给任何模型排名结论；效率类指标因为逐题配对一致，信号更硬。
- local 沙箱：agent 与宿主同文件系统。正式跑分换 docker 档（任务镜像已备好，auth 路径见 README）。
- DeepSeek 与 Hy 的相对位置随档位反转（flash 档 DS 全面更快，旗舰档 Hy 通过率更高但步数更多）——单点结论不可外推，这正是要重复跑、多档位跑的原因。

复现：

```bash
uv run assay run --suite suites/core --targets targets.example.json \
  --target opencode-deepseek-flash --target opencode-hy4-flash \
  --n-attempts 3 --jobs 3
```
