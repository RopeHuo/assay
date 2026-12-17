# 在其他 Mac 上测试 assay GUI

适用：**Apple Silicon（M 系列芯片）macOS**。Intel Mac 不能运行本包（arm64-only）。

## 安装（1 分钟）

1. 从 GitHub Release 下载 `assay-<版本>-arm64.dmg`：
   https://github.com/RopeHuo/assay/releases （选最新版 v0.3.5+）
2. 打开 DMG，把 `assay.app` 拖进 Applications。
3. **首次打开会提示"已损坏/无法验证开发者"**——这是因为包是 ad-hoc 签名、未做 Apple 公证（没有付费开发者证书），不是真损坏。任选其一解除隔离：
   - 在 Finder 里**右键点 assay.app → 打开 → 打开**；或
   - 终端执行：`xattr -dr com.apple.quarantine /Applications/assay.app` 后正常双击。

之后正常双击启动即可。

## 开箱就能用 vs 需要自备

| 功能 | 需要什么 |
| --- | --- |
| 界面浏览、历史、矩阵、证据查看 | 无（引擎已随包，免装 Python/uv） |
| `oracle` / `nop` 两个内置目标 | 无（不调用任何模型，零成本看完整流程） |
| `*-free` 模型目标（deepseek/hy/mimo free） | 本机装 OpenCode 并登录（见下），free 档不消耗付费订阅 |
| `opencode-go/*` 付费模型目标 | OpenCode 登录且订阅额度足够，**测试时不要误点，会烧流量** |
| docker 沙箱 | 本机 Docker 引擎在运行（Docker Desktop 或 Colima）；不用 docker 档时本项可无视，local 档照常跑 |

装 OpenCode（供模型目标使用）：

```bash
curl -fsSL https://opencode.ai/v2/install | bash -s -- --version 2.5.1
opencode auth login   # 按提示完成登录（free 模型走 opencode 官方 provider）
opencode run --model opencode/deepseek-v4.1-flash-free "Reply with exactly: OK"  # 验证能通
```

界面顶部状态灯：ENGINE 版本、DOCKER、OPENCODE 三个灯——前两个是随包/可选，OPENCODE 灯亮说明命令行认得 `opencode`。

## 建议测试路径

打开默认是**简单版**（普通用户也能看懂）：

1. 任务默认选“快速体验”，工具默认选 OpenCode（已连接），模型默认选 DeepSeek（免费）；点“开始测试”会看到真实进度条。想零模型消耗，就在模型区下方改勾“标准答案（不用 AI）”。
2. 想对比差距：再勾 Hy（免费）或 MiMo（免费）一起测（会同时开测）。结果区会按模型分别显示通过次数和平均用时，并在“这次的差别”里逐题说明谁做对了、谁还没做对；分数一样时也会显示用时差距。
3. 点任意一题的“看看”：只显示通俗结论和用了多久；点“技术详情”会切到专业版定位那条记录。
4. 顶部切到**专业版**：能看任务筛选、全部模型目标、local/docker、重复次数、实时日志、模型矩阵，以及 diff / 轨迹 / 判卷输出 / 结构化 result。

## 自动更新（v0.3.4 起）

- v0.3.4 起，正式安装版会在启动约 10 秒后自动检查一次更新，之后每 4 小时检查一次；检查到新版会后台下载，下载好后顶部出现提示条，点「重启并更新」即可完成升级。不点的话，下次退出 assay 时也会自动装好。
- 更新不会丢测试记录：历史数据存在 `~/Library/Application Support/assay-desktop/runs/`，不在 app 本体里。
- **v0.3.3 及更早版本没有自动更新代码**，装了旧版的机器需要最后手动下载一次最新版（覆盖安装即可），之后版本更新就全自动了。v0.3.5 起 GUI 为紧凑的新设计（简单版首屏即可开始测试）。
- 专业版顶部有「检查更新」按钮可以手动触发一次；更新失败只弹窗提示，不影响继续使用当前版本。

## 数据在哪、怎么反馈问题

- GUI 的运行记录在：`~/Library/Application Support/assay-desktop/runs/`（每组一个目录，含 summary、每 trial 的 result.json/diff/轨迹/判卷输出），和命令行版的仓库 `runs/` 互不干扰。
- 反馈时请带上：①顶部的状态和工具选择（简单版只显示一个状态，专业版有三个状态灯）②出问题那组的组名 ③该组目录打包（或至少 `summary.json` + 失败 trial 的 `result.json`、`verifier-stdout.txt`）。组名在 GUI 历史列表里能看到。

## 已知限制

- 仅 Apple Silicon；Windows/Linux/Intel 未构建。
- 未公证签名，目标机首次打开要走上面的解除隔离步骤。
- Claude Code / Codex 在简单版里未装对应 CLI 时显示“未连接”且不可选；在专业版里运行会报 agent_missing（预期行为，不影响其他目标）。
- GUI 里 `opencode-go/*` 目标是付费模型，测试请优先用 `*-free` 目标或 oracle/nop。
