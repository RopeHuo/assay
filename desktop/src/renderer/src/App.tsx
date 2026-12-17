import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Doctor, GroupInfo, RunProgress, Suite, TargetInfo, TrialDetail, TrialSummary, UpdateStatus, UsageInfo } from "../../preload/index";

const api = window.assayApi;
type GroupCell = GroupInfo["cells"][number];

const isBuiltIn = (t: TargetInfo) => t.agent === "oracle" || t.agent === "nop";
const isFreeTarget = (t: TargetInfo) => t.name.includes("-free") || t.model.includes("-free");
const int = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function formatTokens(usage: UsageInfo | null | undefined): string {
  if (!usage || usage.trials === 0) return "—";
  return compact.format(usage.inputTokens + usage.outputTokens + usage.reasoningTokens);
}
function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}
function formatGroupDate(id: string): string {
  const m = id.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(.+)$/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : id;
}
function groupSuite(id: string): string {
  const m = id.match(/^\d{8}-\d{6}-(.+)$/);
  return m ? m[1] : id;
}
function groupPassed(g: GroupInfo): number {
  return g.cells.reduce((sum, c) => sum + Object.values(c.byTask).reduce((s, t) => s + t.passed, 0), 0);
}
function groupTokenUsage(g: GroupInfo | undefined): UsageInfo | null {
  if (!g) return null;
  let found = false;
  const total: UsageInfo = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, steps: 0, trials: 0 };
  for (const cell of g.cells) {
    if (!cell.usage) continue;
    found = true;
    total.inputTokens += cell.usage.inputTokens;
    total.outputTokens += cell.usage.outputTokens;
    total.reasoningTokens += cell.usage.reasoningTokens;
    total.cacheReadTokens += cell.usage.cacheReadTokens;
    total.cacheWriteTokens += cell.usage.cacheWriteTokens;
    total.costUsd += cell.usage.costUsd;
    total.steps += cell.usage.steps;
    total.trials += cell.usage.trials;
  }
  return found && total.trials > 0 ? total : null;
}
function passClass(rate: number): string {
  return rate >= 0.999 ? "good" : rate >= 0.5 ? "warn" : "bad";
}

const SUITE_COPY: Record<string, { name: string; desc: string }> = {
  smoke: { name: "快速体验", desc: "简单任务，先看看流程顺不顺。" },
  core: { name: "正式挑战", desc: "中等难度，更容易看出 AI 之间的差距。" },
};
const TASK_COPY: Record<string, string> = {
  "fix-off-by-one": "算页数（修一个小错误）",
  "add-slugify": "生成网址短名",
  "scope-report": "写报告（其他文件不许乱改）",
  "fix-inventory-reservation": "库存下单别出错",
  "harden-config-loader": "配置别互相冲突",
  "csv-sales-summary": "销售表格汇总",
  "normalize-user-records": "整理用户记录",
};
function friendlySuiteName(s: Suite): string {
  return SUITE_COPY[s.name]?.name ?? s.name;
}
function friendlySuiteDesc(s: Suite): string {
  return SUITE_COPY[s.name]?.desc ?? `${s.tasks.length} 个任务，结果会逐个显示。`;
}
function friendlyTaskTitle(taskId: string, fallback?: string): string {
  return TASK_COPY[taskId] ?? fallback ?? taskId.replace(/-/g, " ");
}
function friendlyTargetName(t: TargetInfo): string {
  if (t.agent === "oracle") return "标准答案";
  if (t.agent === "nop") return "什么都不做";
  const hay = `${t.name} ${t.model}`.toLowerCase();
  if (hay.includes("deepseek")) return isFreeTarget(t) ? "DeepSeek（免费）" : "DeepSeek";
  if (hay.includes("hy4")) return isFreeTarget(t) ? "Hy（免费）" : "Hy";
  if (hay.includes("mimo")) return isFreeTarget(t) ? "MiMo（免费）" : "MiMo";
  if (hay.includes("claude")) return "Claude Code（默认模型）";
  if (hay.includes("codex")) return "Codex（默认模型）";
  if (hay.includes("glm")) return "GLM";
  return t.name;
}
const AGENT_COPY: Record<string, { name: string; desc: string }> = {
  opencode: { name: "OpenCode", desc: "在电脑上动手做任务" },
  "claude-code": { name: "Claude Code", desc: "在电脑上动手做任务" },
  codex: { name: "Codex", desc: "在电脑上动手做任务" },
};
function friendlyAgentName(agent: string): string {
  return AGENT_COPY[agent]?.name ?? agent;
}
function isSimpleModelTarget(t: TargetInfo): boolean {
  if (isBuiltIn(t)) return false;
  if (t.agent === "opencode") return isFreeTarget(t);
  return true;
}
function friendlyTargetDesc(t: TargetInfo): string {
  if (t.agent === "oracle") return "不用 AI，用题目自带答案检查流程。";
  if (t.agent === "nop") return "故意空着，用来确认判卷没有放水。";
  if (isFreeTarget(t)) return "免费模型，适合体验和测试。";
  return "需要你的 OpenCode 订阅额度。";
}
interface ProgressState {
  done: number;
  total: number;
  active: RunProgress[];
  last: RunProgress | null;
  startedAt: number;
}
function progressKey(p: RunProgress): string {
  return `${p.taskId}__${p.target}#${p.attempt}`;
}
function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function friendlyFailure(t: TrialSummary): string {
  if (t.reward >= 1) return "做对了";
  if (t.status === "error") return "这次没跑完，环境可能没准备好";
  switch (t.failureKind) {
    case "agent_timeout": return "超时了，还没做完";
    case "verifier_timeout": return "检查结果时超时";
    case "agent_exit_nonzero": return "运行中出了问题，看看详情";
    case "agent_missing": return "还没连接好这个 AI";
    case "infra_error": return "这次运行出了问题";
    default: return "还没做对";
  }
}

function BrandMark() {
  return (
    <svg width="34" height="24" viewBox="0 0 34 24" fill="none" aria-hidden="true">
      <path d="M2 17 C7 6 11 21 18 10 C21 6 24 8 26 11" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" />
      <rect x="26" y="7" width="6" height="7" fill="var(--c-accent)" />
    </svg>
  );
}
const CheckIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.7 L6.2 11.2 L12.5 4.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="round" /></svg>
);
const PlayIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8 L12.8 8 L4.5 13.2 Z" fill="currentColor" /></svg>
);
const ArrowRight = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 8 H12.5 M9 3.8 L13.2 8 L9 12.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="round" /></svg>
);
const RefreshIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13.4 4.2v3.6H9.8M13 7.6A5.2 5.2 0 1 0 13.7 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" strokeLinejoin="round" /></svg>
);
const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.4" stroke="currentColor" strokeWidth="1.6" /><path d="M10.4 10.4 L13.6 13.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" /></svg>
);
const AlertIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: "none", marginTop: 1 }}><path d="M8 2.2 L14 13 H2 Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M8 6.2v3.4M8 11.2v.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" /></svg>
);

function StatusPill({ ok, label, value, title }: { ok: boolean | null; label: string; value: string; title?: string }) {
  return (
    <span className="status-pill" title={title}>
      <span className={`status-dot ${ok === null ? "" : ok ? "ok" : "bad"}`} />
      <span className="pill-label">{label}</span>
      <span className="pill-value">{value}</span>
    </span>
  );
}

function SectionHead({ index, title, note, actionLabel, onAction }: { index: string; title: string; note?: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <div className="section-head">
      <span className="section-index">{index}</span>
      <span className="section-title">{title}</span>
      {note && <span className="section-note">{note}</span>}
      {actionLabel && onAction && (
        <button type="button" className="section-action" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  );
}

function Checkbox() {
  return <span className="checkbox"><CheckIcon /></span>;
}

function TargetRow({ target, selected, onToggle }: { target: TargetInfo; selected: boolean; onToggle: () => void }) {
  const free = isFreeTarget(target);
  const builtin = isBuiltIn(target);
  const badge = builtin ? <span className="badge badge-builtin">BASELINE</span> : free ? <span className="badge badge-free">FREE</span> : <span className="badge badge-paid">PAID</span>;
  return (
    <button type="button" className={`check-row ${selected ? "selected" : ""}`} aria-pressed={selected} onClick={onToggle}>
      <Checkbox />
      <span className="row-main">
        <span className="row-title">{target.name}</span>
        <span className="row-sub">{target.agent}{target.model ? ` · ${target.model}` : builtin ? " · 内置" : " · 默认模型"} · {target.sandbox}</span>
      </span>
      {badge}
    </button>
  );
}

type DetailTab = "diff" | "trajectory" | "verifier" | "output" | "result";
const DETAIL_TABS: { id: DetailTab; label: string }[] = [
  { id: "diff", label: "Diff" },
  { id: "trajectory", label: "Trajectory" },
  { id: "verifier", label: "Verifier" },
  { id: "output", label: "Output" },
  { id: "result", label: "Result" },
];

function DiffView({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <code>
      {lines.map((line, i) => {
        let cls = "";
        if (line.startsWith("+++") || line.startsWith("---")) cls = "diff-meta";
        else if (line.startsWith("@@")) cls = "diff-hunk";
        else if (line.startsWith("+")) cls = "diff-add";
        else if (line.startsWith("-")) cls = "diff-remove";
        return <span key={i} className={cls}>{line}{i < lines.length - 1 ? "\n" : ""}</span>;
      })}
    </code>
  );
}

export default function App() {
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [suites, setSuites] = useState<Suite[]>([]);
  const [targets, setTargets] = useState<TargetInfo[]>([]);
  const [runs, setRuns] = useState<GroupInfo[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [mode, setMode] = useState<"simple" | "pro">(() => (localStorage.getItem("assay-ui-mode") === "pro" ? "pro" : "simple"));
  const [simpleExpandedTask, setSimpleExpandedTask] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ state: "idle" });
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);

  const [suiteName, setSuiteName] = useState("");
  const [pickedAgents, setPickedAgents] = useState<Set<string>>(new Set(["opencode"]));
  const [pickedTargets, setPickedTargets] = useState<Set<string>>(new Set());
  const [pickedTasks, setPickedTasks] = useState<Set<string>>(new Set());
  const [sandbox, setSandbox] = useState("");
  const [nAttempts, setNAttempts] = useState(1);
  const [jobs, setJobs] = useState(2);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [now, setNow] = useState(Date.now());
  const [log, setLog] = useState("");
  const logRef = useRef<HTMLPreElement>(null);

  const [groupId, setGroupId] = useState("");
  const [trials, setTrials] = useState<TrialSummary[]>([]);
  const [trialName, setTrialName] = useState("");
  const [trialQuery, setTrialQuery] = useState("");
  const [detail, setDetail] = useState<TrialDetail | null>(null);
  const [tab, setTab] = useState<DetailTab>("diff");

  const suite = suites.find((s) => s.name === suiteName) ?? suites[0];
  const group = runs.find((g) => g.id === groupId) ?? runs[0];
  const selectedGroupId = group?.id ?? "";

  const refreshRuns = useCallback(async (selectId?: string) => {
    const list = await api.listRuns();
    setRuns(list);
    if (selectId) setGroupId(selectId);
    else if (list.length) setGroupId((cur) => (list.some((g) => g.id === cur) ? cur : list[0].id));
  }, []);

  const refreshDoctor = useCallback(async () => {
    setRefreshing(true);
    try {
      setDoctor(await api.doctor());
      await refreshRuns();
    } finally {
      setRefreshing(false);
    }
  }, [refreshRuns]);

  useEffect(() => {
    void api.doctor().then(setDoctor);
    void api.listSuites().then((s) => { setSuites(s); const preferredSuite = s.find((x) => x.name === "smoke") ?? s[0]; if (preferredSuite) setSuiteName(preferredSuite.name); });
    void api.listTargets().then((t) => {
      setTargets(t);
      const agents = [...new Set(t.filter((x) => !isBuiltIn(x)).map((x) => x.agent))];
      if (agents.length) setPickedAgents(new Set([agents.includes("opencode") ? "opencode" : agents[0]]));
      const preferred =
        t.find((x) => x.name === "opencode-deepseek-flash-free") ??
        t.find((x) => isFreeTarget(x)) ??
        t.find((x) => x.agent === "oracle") ??
        t[0];
      if (preferred) setPickedTargets(new Set([preferred.name]));
    });
    void refreshRuns();
    const offLog = api.onLog((text) => setLog((cur) => (cur + text).slice(-120_000)));
    const offProgress = api.onProgress((p) => {
      setProgress((prev) => {
        const active = new Map((prev?.active ?? []).map((x) => [progressKey(x), x]));
        if (p.event === "started") active.set(progressKey(p), p);
        else active.delete(progressKey(p));
        return {
          done: p.done,
          total: p.total,
          active: [...active.values()],
          last: p.event === "completed" ? p : prev?.last ?? null,
          startedAt: prev?.startedAt ?? Date.now(),
        };
      });
    });
    void api.getUpdateStatus().then(setUpdateStatus).catch(() => undefined);
    const offUpdate = api.onUpdateStatus(setUpdateStatus);
    const offDone = api.onDone((info) => {
      setRunning(false);
      if (info.groupDir) void refreshRuns(info.groupDir.split("/").pop() ?? undefined);
      else void refreshRuns();
    });
    return () => { offLog(); offProgress(); offDone(); offUpdate(); };
  }, [refreshRuns]);

  useEffect(() => { localStorage.setItem("assay-ui-mode", mode); }, [mode]);

  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [log]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => {
    setTrialQuery("");
    setDetail(null);
    if (!selectedGroupId) { setTrials([]); setTrialName(""); return; }
    let cancelled = false;
    void api.listTrials(selectedGroupId).then((list) => {
      if (cancelled) return;
      setTrials(list);
      setTrialName(list[0]?.name ?? "");
    });
    return () => { cancelled = true; };
  }, [selectedGroupId]);

  useEffect(() => {
    if (!selectedGroupId || !trialName) { setDetail(null); return; }
    let cancelled = false;
    void api.trialDetail(selectedGroupId, trialName).then((d) => { if (!cancelled) setDetail(d); });
    return () => { cancelled = true; };
  }, [selectedGroupId, trialName]);

  const taskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const cell of group?.cells ?? []) for (const id of Object.keys(cell.byTask ?? {})) ids.add(id);
    return [...ids].sort();
  }, [group]);

  const filteredTrials = useMemo(() => {
    const q = trialQuery.trim().toLowerCase();
    if (!q) return trials;
    return trials.filter((t) => [t.name, t.taskId, t.target, t.failureKind, t.status].join(" ").toLowerCase().includes(q));
  }, [trials, trialQuery]);

  const selectedTrial = trials.find((t) => t.name === trialName);
  const totalPassed = group ? groupPassed(group) : 0;
  const totalTrials = group?.trials ?? 0;
  const passRate = totalTrials ? totalPassed / totalTrials : 0;
  const failureTotal = group ? Object.values(group.failures).reduce((a, b) => a + b, 0) : 0;
  const errorTotal = group?.cells.reduce((a, c) => a + c.errors, 0) ?? 0;
  const tokenUsage = groupTokenUsage(group);

  const selectedTaskCount = pickedTasks.size > 0 ? pickedTasks.size : (suite?.tasks.length ?? 0);
  const estimate = selectedTaskCount * pickedTargets.size * nAttempts;
  const pickedPaidRisk = targets.some((t) => pickedTargets.has(t.name) && !isBuiltIn(t) && !isFreeTarget(t));

  const freeTargets = targets.filter((t) => isFreeTarget(t));
  const modelTargets = targets.filter((t) => !isBuiltIn(t) && !isFreeTarget(t));
  const builtInTargets = targets.filter((t) => isBuiltIn(t));
  const agentAvailable = (agent: string) => {
    if (!doctor) return false;
    if (agent === "opencode") return doctor.opencode !== "not found";
    if (agent === "claude-code") return doctor.claudeCode !== "not found";
    if (agent === "codex") return doctor.codex !== "not found";
    return false;
  };
  const simpleAgents = [...new Set(targets.filter((t) => !isBuiltIn(t)).map((t) => t.agent))].sort(
    (a, b) => ["opencode", "claude-code", "codex"].indexOf(a) - ["opencode", "claude-code", "codex"].indexOf(b),
  );
  const simpleModelsForAgent = (agent: string) => targets.filter((t) => t.agent === agent && isSimpleModelTarget(t));
  const oracleTarget = targets.find((t) => t.agent === "oracle");
  const simplePickedTargets = targets.filter(
    (t) => pickedTargets.has(t.name) && (t.agent === "oracle" || (pickedAgents.has(t.agent) && isSimpleModelTarget(t) && agentAvailable(t.agent))),
  );
  const simpleEstimate = (suite?.tasks.length ?? 0) * simplePickedTargets.length;
  const simpleSuites = [...suites].sort((a, b) => {
    const order = (name: string) => (name === "smoke" ? 0 : name === "core" ? 1 : 2);
    return order(a.name) - order(b.name);
  });
  const simpleTaskGroups = taskIds.map((id) => {
    const records = trials.filter((t) => t.taskId === id);
    const cellTotal = group?.cells.reduce((sum, c) => sum + (c.byTask[id]?.trials ?? 0), 0) ?? 0;
    const cellPassed = group?.cells.reduce((sum, c) => sum + (c.byTask[id]?.passed ?? 0), 0) ?? 0;
    return {
      id,
      records,
      total: records.length || cellTotal,
      passed: records.length ? records.filter((r) => r.reward >= 1).length : cellPassed,
    };
  });
  const decorateCell = (c: GroupCell) => {
    const info = targets.find((t) => t.name === c.target) ?? { name: c.target, agent: c.agent, model: c.model, sandbox: "" };
    const passedCount = Object.values(c.byTask).reduce((s, t) => s + t.passed, 0);
    const targetTrials = trials.filter((t) => t.target === c.target);
    const durations = targetTrials.filter((t) => t.durationSec !== null).map((t) => t.durationSec as number);
    const avgDuration = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
    const connectionIssue = targetTrials.length > 0 && targetTrials.every((t) => t.status === "error");
    return {
      ...c,
      passedCount,
      totalCount: c.trials,
      rate: c.trials ? passedCount / c.trials : 0,
      avgDuration,
      connectionIssue,
      friendlyName: friendlyTargetName(info),
      agentFriendly: friendlyAgentName(c.agent),
    };
  };
  const simpleCompetitorCells = (group?.cells ?? [])
    .filter((c) => c.agent !== "oracle" && c.agent !== "nop")
    .map(decorateCell)
    .sort((a, b) => b.passedCount - a.passedCount || (a.avgDuration ?? Infinity) - (b.avgDuration ?? Infinity));
  const simpleReferenceCells = (group?.cells ?? []).filter((c) => c.agent === "oracle" || c.agent === "nop").map(decorateCell);
  const simpleDisplayCells = simpleCompetitorCells.length ? simpleCompetitorCells : simpleReferenceCells;
  const simpleCompPassed = simpleCompetitorCells.reduce((s, c) => s + c.passedCount, 0);
  const simpleCompTotal = simpleCompetitorCells.reduce((s, c) => s + c.totalCount, 0);
  const simpleCompRate = simpleCompTotal ? simpleCompPassed / simpleCompTotal : 0;
  const cellTaskWord = (c: GroupCell, taskId: string) => {
    const t = c.byTask[taskId];
    if (!t) return "未测";
    if (t.passed === t.trials) return "做对了";
    if (t.passed === 0) return "还没做对";
    return "有对有错";
  };
  const simpleDifferences = simpleCompetitorCells.length > 1
    ? taskIds.flatMap((id) => {
        const parts = simpleCompetitorCells.map((c) => `${c.friendlyName} ${cellTaskWord(c, id)}`);
        const passedSet = new Set(simpleCompetitorCells.map((c) => c.byTask[id]?.passed ?? -1));
        return passedSet.size > 1 ? [`「${friendlyTaskTitle(id, suite?.tasks.find((t) => t.id === id)?.title)}」：${parts.join("；")}`] : [];
      })
    : [];
  const timedCompetitors = simpleCompetitorCells.filter((c) => c.avgDuration !== null);
  const simpleSpeedText = timedCompetitors.length > 1
    ? `平均每次用时：${timedCompetitors.map((c) => `${c.friendlyName} 约 ${formatDuration(c.avgDuration)}`).join("；")}。`
    : "";
  const simpleScoreTitle = simpleCompetitorCells.length ? `通过 ${simpleCompPassed} / ${simpleCompTotal} 次` : "这次只是检查流程";
  const simpleScoreText = simpleCompetitorCells.length === 1
    ? `${simpleCompetitorCells[0].friendlyName} 通过 ${simpleCompetitorCells[0].passedCount}/${simpleCompetitorCells[0].totalCount} 次${simpleCompetitorCells[0].avgDuration !== null ? `，平均每次约 ${formatDuration(simpleCompetitorCells[0].avgDuration)}` : ""}。`
    : simpleCompetitorCells.length > 1
      ? simpleDifferences.length
        ? "已经能看出差距了，下面会逐项说明。"
        : "这次通过次数一样，可能差在用时上，往下看每个 AI 的用时。"
      : "标准答案应该全部通过；如果不是，说明这组题暂时不可信，去专业版看看。";
  const simpleStatusValue = !doctor ? "正在准备…" : doctor.engine === "unavailable" ? "还差一点准备" : pickedAgents.size && ![...pickedAgents].some((a) => agentAvailable(a)) ? "需要先连接工具" : "可以开始";
  const simpleOracleCell = simpleReferenceCells.find((c) => c.agent === "oracle");

  const progressElapsed = progress ? formatElapsed(now - progress.startedAt) : "0:00";
  const progressPct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const progressLabel = (p: RunProgress) => {
    const t = targets.find((x) => x.name === p.target);
    return `${friendlyTaskTitle(p.taskId)} · ${t ? friendlyTargetName(t) : p.target}`;
  };
  const activeProgressText = progress?.active.length
    ? progress.active.length > 1
      ? `正在同时测 ${progress.active.length} 项：${progressLabel(progress.active[progress.active.length - 1])} 等`
      : `正在测：${progressLabel(progress.active[0])}`
    : "正在准备…";
  const lastProgressText = progress?.last
    ? `刚完成：${progressLabel(progress.last)}（${(progress.last.reward ?? 0) >= 1 ? "做对了" : "还没做对"}）`
    : "";

  const toggle = (set: Set<string>, value: string, apply: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value); else next.add(value);
    apply(next);
  };

  function toggleSimpleAgent(agent: string, available: boolean) {
    if (!available) return;
    const nextAgents = new Set(pickedAgents);
    if (nextAgents.has(agent)) {
      nextAgents.delete(agent);
      const nextTargets = new Set(pickedTargets);
      for (const t of targets) if (t.agent === agent) nextTargets.delete(t.name);
      setPickedTargets(nextTargets);
    } else {
      nextAgents.add(agent);
    }
    setPickedAgents(nextAgents);
  }

  async function startRun(overrides?: { targets?: string[]; sandbox?: string; nAttempts?: number; jobs?: number; tasks?: string[] }) {
    if (!suite || running) return;
    setLog("");
    setProgress(null);
    setNow(Date.now());
    setRunning(true);
    const res = await api.startRun({
      suitePath: suite.path,
      targets: overrides?.targets ?? [...pickedTargets],
      sandbox: overrides?.sandbox ?? sandbox,
      nAttempts: overrides?.nAttempts ?? nAttempts,
      jobs: overrides?.jobs ?? jobs,
      tasks: overrides?.tasks ?? [...pickedTasks],
    });
    if (!res.ok) { setRunning(false); setLog(`[error] ${res.error ?? "could not start"}\n`); }
  }

  async function startSimpleRun() {
    if (!suite || running || simplePickedTargets.length === 0) return;
    setPickedTasks(new Set());
    setSimpleExpandedTask(null);
    await startRun({
      targets: simplePickedTargets.map((t) => t.name),
      sandbox: "local",
      nAttempts: 1,
      jobs: Math.min(4, Math.max(2, simplePickedTargets.length)),
      tasks: [],
    });
  }

  const r = detail?.result ?? {};
  const str = (k: string) => (typeof r[k] === "string" || typeof r[k] === "number" ? String(r[k]) : "—");
  const list = (k: string) => (Array.isArray(r[k]) ? (r[k] as string[]) : []);
  const usageRaw = (r.usage && typeof r.usage === "object" ? (r.usage as Record<string, unknown>) : null);
  const usageNum = (k: string) => (usageRaw ? Number(usageRaw[k] ?? 0) || 0 : 0);
  const detailReward = selectedTrial?.reward ?? (typeof r.reward === "number" ? r.reward : 0);
  const detailPass = detailReward >= 1;

  const resultCells: { label: string; value: string; mono?: boolean }[] = [
    { label: "Reward", value: str("reward"), mono: true },
    { label: "Status", value: str("status"), mono: true },
    { label: "Failure kind", value: str("failure_kind") === "—" ? "—" : str("failure_kind"), mono: true },
    { label: "Agent", value: `${str("agent")}${str("model") !== "—" ? ` · ${str("model")}` : ""}`, mono: true },
    { label: "Sandbox", value: str("sandbox"), mono: true },
    { label: "Attempt", value: str("attempt"), mono: true },
    { label: "Agent duration", value: `${str("agent_duration_sec")}s`, mono: true },
    { label: "Verifier duration", value: `${str("verifier_duration_sec")}s`, mono: true },
    { label: "Agent exit code", value: str("agent_exit_code"), mono: true },
    { label: "Agent timed out", value: str("agent_timed_out"), mono: true },
    { label: "Input tokens", value: usageRaw ? int.format(usageNum("input_tokens")) : "—", mono: true },
    { label: "Output / reasoning tokens", value: usageRaw ? `${int.format(usageNum("output_tokens"))} / ${int.format(usageNum("reasoning_tokens"))}` : "—", mono: true },
    { label: "Cache read tokens", value: usageRaw ? int.format(usageNum("cache_read_tokens")) : "—", mono: true },
    { label: "Steps", value: usageRaw ? int.format(usageNum("steps")) : "—", mono: true },
    { label: "Changed files", value: list("changed_files").join("\n") || "—", mono: true },
    { label: "Added files", value: list("added_files").join("\n") || "—", mono: true },
    { label: "Removed files", value: list("removed_files").join("\n") || "—", mono: true },
    { label: "Command", value: list("command").join(" ") || "—", mono: true },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <BrandMark />
        <span>
          <span className="brand-name">assay</span>
          <span className="brand-sub" style={{ display: "block", textTransform: mode === "simple" ? "none" : undefined, letterSpacing: mode === "simple" ? "0.02em" : undefined }}>{mode === "simple" ? "看懂 AI 做得怎么样" : "Any model × any harness"}</span>
        </span>
        <span className="mode-switch" role="group" aria-label="界面模式">
          <button type="button" className={mode === "simple" ? "selected" : ""} aria-pressed={mode === "simple"} onClick={() => setMode("simple")}>简单版</button>
          <button type="button" className={mode === "pro" ? "selected" : ""} aria-pressed={mode === "pro"} onClick={() => setMode("pro")}>专业版</button>
        </span>
        <span style={{ flex: 1 }} />
        <span className="status-cluster">
          {mode === "pro" ? (
            doctor ? (
              <>
                <StatusPill ok={doctor.engine !== "unavailable"} label="Engine" value={doctor.engine.replace("assay ", "")} title={doctor.engine} />
                <StatusPill ok={doctor.dockerDaemon} label="Docker" value={doctor.dockerDaemon ? "Ready" : doctor.dockerCli ? "Daemon down" : "Not found"} />
                <StatusPill ok={doctor.opencode !== "not found"} label="OpenCode" value={doctor.opencode} title={doctor.opencode} />
              </>
            ) : (
              <StatusPill ok={null} label="Engine" value="Probing…" />
            )
          ) : (
            <StatusPill ok={doctor ? doctor.engine !== "unavailable" && (pickedAgents.size === 0 || [...pickedAgents].some((a) => agentAvailable(a))) : null} label="状态" value={simpleStatusValue} />
          )}
          {mode === "pro" && (
            <button type="button" className="update-check-button" title="手动检查一次更新（平时会自动检查）" onClick={() => void api.checkForUpdate()}>
              {updateStatus.state === "checking" ? "检查中…" : "检查更新"}
            </button>
          )}
          <button type="button" className={`icon-button ${refreshing ? "spinning" : ""}`} title="刷新状态与运行记录" onClick={() => void refreshDoctor()}>
            <RefreshIcon />
          </button>
        </span>
      </header>

      {updateStatus.state === "downloading" && (
        <div className="update-bar" role="status">
          <span>{updateStatus.phase === "apply" ? "正在安装新版本，请稍等…" : `正在下载新版本${updateStatus.version ? ` v${updateStatus.version}` : ""}… ${updateStatus.percent ?? 0}%`}</span>
        </div>
      )}
      {updateStatus.state === "downloaded" && dismissedUpdateVersion !== updateStatus.version && (
        <div className="update-bar ready" role="status">
          <span>新版本 v{updateStatus.version} 已下载好，更新不会丢你的测试记录。</span>
          <button type="button" className="update-bar-primary" onClick={() => void api.installUpdate()}>重启并更新</button>
          <button type="button" className="update-bar-ghost" onClick={() => setDismissedUpdateVersion(updateStatus.version ?? "")}>下次退出时自动更新</button>
        </div>
      )}

      {mode === "simple" ? (
        <main className="simple-main">
          <div className="simple-inner">
            <section className="simple-hero rise">
              <p className="mono-label">简单版</p>
              <h1>不用懂代码，<br />也能看懂 AI 做得怎么样</h1>
              <p>先选任务，再选工具和模型。选好后会同时开测；选多个时，下面会直接对比谁做对了、谁还没做对。专业细节都在“专业版”里。</p>
            </section>

            <div className="simple-steps">
              <section className="simple-card rise" style={{ animationDelay: "50ms" }}>
                <div className="simple-card-head">
                  <span className="simple-step">1</span>
                  <div>
                    <h3>选任务</h3>
                    <p>先用“快速体验”看看流程，再试“正式挑战”。</p>
                  </div>
                </div>
                <div className="simple-options">
                  {simpleSuites.map((s) => {
                    const selected = suite?.name === s.name;
                    return (
                      <button key={s.name} type="button" className={`simple-option ${selected ? "selected" : ""}`} aria-pressed={selected} onClick={() => { setSuiteName(s.name); setPickedTasks(new Set()); }}>
                        <span className="simple-option-main">
                          <strong>{friendlySuiteName(s)}</strong>
                          <span>{friendlySuiteDesc(s)}</span>
                        </span>
                        <span className="simple-option-meta">{s.tasks.length} 个任务</span>
                      </button>
                    );
                  })}
                  {suites.length === 0 && <p className="simple-empty-note">正在准备任务…</p>}
                </div>
              </section>

              <section className="simple-card rise" style={{ animationDelay: "100ms" }}>
                <div className="simple-card-head">
                  <span className="simple-step">2</span>
                  <div>
                    <h3>选工具和模型</h3>
                    <p>工具负责动手，模型负责思考。先选工具，再选它的模型；可以多选，会同时开测。</p>
                  </div>
                </div>
                <p className="simple-sub-label">先选工具（可多选）</p>
                <div className="simple-agents">
                  {simpleAgents.map((agent) => {
                    const available = agentAvailable(agent);
                    const selected = pickedAgents.has(agent);
                    return (
                      <button
                        key={agent}
                        type="button"
                        className={`simple-agent ${selected ? "selected" : ""}`}
                        aria-pressed={selected}
                        disabled={!available}
                        title={available ? AGENT_COPY[agent]?.desc : "这台电脑还没连接好这个工具"}
                        onClick={() => toggleSimpleAgent(agent, available)}
                      >
                        <span className="simple-option-main">
                          <strong>{friendlyAgentName(agent)}</strong>
                          <span>{AGENT_COPY[agent]?.desc ?? "执行任务的工具"}</span>
                        </span>
                        <span className={`simple-agent-state ${available ? "ok" : ""}`}>{doctor ? (available ? "已连接" : "未连接") : "确认中"}</span>
                      </button>
                    );
                  })}
                  {simpleAgents.length === 0 && <p className="simple-empty-note">正在准备可用的工具…</p>}
                </div>

                <p className="simple-sub-label">再选模型（可多选）</p>
                {[...pickedAgents].sort((a, b) => simpleAgents.indexOf(a) - simpleAgents.indexOf(b)).map((agent) => {
                  const available = agentAvailable(agent);
                  const models = simpleModelsForAgent(agent);
                  return (
                    <div key={agent} className="simple-model-group">
                      <p className="simple-group-label">{friendlyAgentName(agent)} 的模型</p>
                      <div className="simple-options">
                        {models.map((t) => {
                          const selected = pickedTargets.has(t.name);
                          return (
                            <button key={t.name} type="button" className={`simple-option ${selected ? "selected" : ""}`} aria-pressed={selected} disabled={!available} onClick={() => toggle(pickedTargets, t.name, setPickedTargets)}>
                              <span className="simple-option-main">
                                <strong>{friendlyTargetName(t)}</strong>
                                <span>{friendlyTargetDesc(t)}</span>
                              </span>
                              <span className="simple-check">{selected ? <CheckIcon /> : null}</span>
                            </button>
                          );
                        })}
                        {models.length === 0 && <p className="simple-empty-note">这个工具还没有可直接测试的模型。</p>}
                        {!available && <p className="simple-empty-note">这台电脑还没连接好{friendlyAgentName(agent)}，先用已连接的工具。</p>}
                      </div>
                    </div>
                  );
                })}
                {pickedAgents.size === 0 && <p className="simple-empty-note">先选一个工具，再选它的模型。</p>}

                {oracleTarget && (
                  <>
                    <p className="simple-sub-label">想先检查流程时</p>
                    <button type="button" className={`simple-option ${pickedTargets.has(oracleTarget.name) ? "selected" : ""}`} aria-pressed={pickedTargets.has(oracleTarget.name)} onClick={() => toggle(pickedTargets, oracleTarget.name, setPickedTargets)}>
                      <span className="simple-option-main">
                        <strong>标准答案（不用 AI）</strong>
                        <span>用题目自带答案跑一遍，确认流程和判卷正常。</span>
                      </span>
                      <span className="simple-check">{pickedTargets.has(oracleTarget.name) ? <CheckIcon /> : null}</span>
                    </button>
                  </>
                )}
              </section>
            </div>

            <section className="simple-runbar rise" style={{ animationDelay: "140ms" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{running ? "正在测试…" : "准备好了"}</strong>
                {running && progress ? (
                  <>
                    <p>已完成 {progress.done} / {progress.total} · 已运行 {progressElapsed}{lastProgressText ? <><br />{lastProgressText}</> : null}<br />{activeProgressText}</p>
                    <div className="simple-progress"><span className="progress-track"><span className="progress-fill" style={{ display: "block", width: `${progressPct}%` }} /></span></div>
                  </>
                ) : (
                  <p>{running ? "正在准备第一项…" : simplePickedTargets.length ? `这次会同时测 ${simplePickedTargets.length} 个组合、共 ${simpleEstimate} 次。简单版固定测整包任务，不需要你设置参数。` : "请先选工具，再选至少一个模型。"}</p>
                )}
              </div>
              {running ? (
                <button type="button" className="simple-stop" onClick={() => void api.cancelRun()}>停止</button>
              ) : (
                <button type="button" className="simple-cta" disabled={!suite || simplePickedTargets.length === 0} onClick={() => void startSimpleRun()}>
                  开始测试 <ArrowRight />
                </button>
              )}
            </section>

            {group ? (
              <section className="rise" style={{ animationDelay: "180ms" }}>
                <div className="simple-result-head">
                  <div>
                    <p className="mono-label">{running ? "上一次结果（这次跑完会更新）" : "最新结果"}</p>
                    <h2>{formatGroupDate(group.id)} · {friendlySuiteName(suites.find((s) => s.name === groupSuite(group.id)) ?? suite ?? { name: groupSuite(group.id), path: "", tasks: [] } as Suite)}</h2>
                  </div>
                  <button type="button" className="simple-link" onClick={() => setMode("pro")}>查看专业版详情</button>
                </div>

                <div className="simple-score">
                  <div className="simple-score-number">{simpleCompetitorCells.length ? `${Math.round(simpleCompRate * 100)}%` : "—"}</div>
                  <div>
                    <strong>{simpleScoreTitle}</strong>
                    <p>{simpleScoreText}</p>
                  </div>
                </div>

                {simpleDisplayCells.length !== 1 && simpleDisplayCells.length > 0 && (
                  <>
                    <div className="simple-model-grid">
                      {simpleDisplayCells.map((c) => (
                        <div key={c.target} className="simple-model-card">
                          <p className="mono-label">{c.agentFriendly}</p>
                          <strong>{c.friendlyName}</strong>
                          <div className="simple-model-score">通过 {c.passedCount}/{c.totalCount}</div>
                          <span className="progress-track"><span className={`progress-fill ${passClass(c.rate)}`} style={{ display: "block", width: `${Math.round(c.rate * 100)}%` }} /></span>
                          <span className="simple-model-sub">{c.connectionIssue ? "这次没连上，点下面对应题目看详情" : c.avgDuration !== null ? `平均每次约 ${formatDuration(c.avgDuration)}` : "用时还没记录"}</span>
                        </div>
                      ))}
                    </div>
                    {simpleCompetitorCells.length > 1 && (
                      <div className="simple-compare-summary">
                        <p className="mono-label">这次的差别</p>
                        {simpleDifferences.slice(0, 4).map((d) => <p key={d}>{d}</p>)}
                        {simpleDifferences.length === 0 && <p>这次通过次数一样，没有哪一题单独拉开差距。</p>}
                        {simpleDifferences.length > 4 && <p>还有 {simpleDifferences.length - 4} 题有差距，下面逐题能看到。</p>}
                        {simpleSpeedText && <p>{simpleSpeedText}</p>}
                      </div>
                    )}
                    {simpleCompetitorCells.length === 0 && (
                      <p className="simple-ref-note">这次测的是检查流程，不是 AI 能力。标准答案应全部通过；“什么都不做”应全部不通过。</p>
                    )}
                  </>
                )}
                {simpleCompetitorCells.length > 0 && simpleOracleCell && (
                  <p className="simple-ref-note">参考：标准答案通过 {simpleOracleCell.passedCount}/{simpleOracleCell.totalCount} 次（用来确认题目和判卷正常）。</p>
                )}

                {runs.length > 1 && (
                  <div className="simple-history">
                    <p className="mono-label">最近测试</p>
                    <div className="simple-history-row">
                      {runs.slice(0, 8).map((g) => {
                        const compCells = g.cells.filter((c) => c.agent !== "oracle" && c.agent !== "nop");
                        const compPassed = compCells.reduce((s, c) => s + Object.values(c.byTask).reduce((a, t) => a + t.passed, 0), 0);
                        const compTotal = compCells.reduce((s, c) => s + c.trials, 0);
                        const rateLabel = compCells.length && compTotal ? `通过 ${Math.round((compPassed / compTotal) * 100)}%` : "检查流程";
                        return (
                          <button key={g.id} type="button" className={`simple-history-card ${g.id === group.id ? "selected" : ""}`} aria-pressed={g.id === group.id} onClick={() => { setGroupId(g.id); setSimpleExpandedTask(null); }}>
                            <strong>{formatGroupDate(g.id)}</strong>
                            <span>{SUITE_COPY[groupSuite(g.id)]?.name ?? groupSuite(g.id)} · {rateLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="simple-task-list">
                  {simpleTaskGroups.map((g) => {
                    const label = !g.total ? "正在读取" : g.passed === g.total ? "做对了" : g.passed === 0 ? "还没做对" : "有对有错";
                    const tone = !g.total ? "pending" : g.passed === g.total ? "ok" : g.passed === 0 ? "fail" : "partial";
                    const expanded = simpleExpandedTask === g.id;
                    const fallbackTitle = suite?.tasks.find((t) => t.id === g.id)?.title;
                    const compareBits = simpleCompetitorCells.map((c) => `${c.friendlyName} ${cellTaskWord(c, g.id)}`).join(" · ");
                    return (
                      <article key={g.id} className="simple-task-card">
                        <button type="button" className="simple-task-head" aria-expanded={expanded} onClick={() => setSimpleExpandedTask(expanded ? null : g.id)}>
                          <span className={`simple-status ${tone}`}>{label}</span>
                          <span className="simple-task-main">
                            <strong>{friendlyTaskTitle(g.id, fallbackTitle)}</strong>
                            <span>{g.total ? `通过 ${g.passed} / ${g.total} 次` : "正在读取这次结果…"}</span>
                            {simpleCompetitorCells.length > 1 && <span className="simple-task-compare">{compareBits}</span>}
                          </span>
                          <span className="simple-task-toggle">{expanded ? "收起" : "看看"}</span>
                        </button>
                        {expanded && (
                          <div className="simple-records">
                            {g.records.map((rec) => {
                              const target = targets.find((t) => t.name === rec.target);
                              return (
                                <div key={rec.name} className="simple-record">
                                  <span className={`trial-status ${rec.reward >= 1 ? "pass" : "fail"}`} />
                                  <span className="simple-record-main">
                                    <strong>{target ? friendlyTargetName(target) : rec.target}</strong>
                                    <span>{friendlyFailure(rec)}{rec.durationSec !== null ? ` · 用了 ${formatDuration(rec.durationSec)}` : ""}</span>
                                  </span>
                                  <button type="button" className="simple-link" onClick={() => { setTrialName(rec.name); setMode("pro"); }}>技术详情</button>
                                </div>
                              );
                            })}
                            {g.records.length === 0 && <p className="simple-empty-note">正在读取详情…</p>}
                          </div>
                        )}
                      </article>
                    );
                  })}
                  {simpleTaskGroups.length === 0 && <p className="simple-empty-note">这组还没有任务结果。</p>}
                </div>
              </section>
            ) : (
              <section className="simple-empty rise">
                <h2>还没有结果</h2>
                <p>选好任务、工具和模型，点“开始测试”。完成后，这里会用简单的说法告诉你每题做对了还是没做对；选多个时会直接对比差别。</p>
              </section>
            )}
          </div>
        </main>
      ) : (
      <div className="workspace">
        <aside className="composer">
          <div className="composer-intro rise">
            <p className="mono-label" style={{ color: "#ff8a68" }}>New evaluation</p>
            <h1>把一次评测<br />做成可复查的证据</h1>
            <p>同一批任务跑不同模型与智能体；每次尝试的输出、差异、轨迹和判卷结果都会完整落盘。</p>
          </div>

          <section className="composer-section rise" style={{ animationDelay: "40ms" }}>
            <SectionHead index="01" title="任务集" note="SUITE" />
            <div className="suite-list">
              {suites.map((s) => {
                const selected = suite?.name === s.name;
                const cats = [...new Set(s.tasks.map((t) => t.category).filter(Boolean))];
                return (
                  <button
                    key={s.name}
                    type="button"
                    className={`suite-option ${selected ? "selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() => { setSuiteName(s.name); setPickedTasks(new Set()); }}
                  >
                    <span className="suite-main">
                      <span className="suite-name">{s.name}</span>
                      <span className="suite-desc" style={{ display: "block" }}>{cats.slice(0, 3).join(" · ") || s.tasks[0]?.title || "ready"}</span>
                    </span>
                    <span className="suite-count"><strong>{s.tasks.length}</strong>tasks</span>
                  </button>
                );
              })}
              {suites.length === 0 && <p style={{ color: "var(--rail-muted)", fontSize: 12.5, margin: 0 }}>尚未发现任务集</p>}
            </div>
          </section>

          <section className="composer-section rise" style={{ animationDelay: "80ms" }}>
            <SectionHead index="02" title="任务范围" note={pickedTasks.size ? `${pickedTasks.size} selected` : "all"} />
            <div>
              <div className="all-tasks-note">
                <span>{pickedTasks.size === 0 ? <><strong>全部任务</strong> · 共 {suite?.tasks.length ?? 0} 个</> : <><strong>已选 {pickedTasks.size} 个任务</strong> · 其余将被跳过</>}</span>
                <span className="mono-label" style={{ color: "var(--rail-muted)" }}>empty = all</span>
              </div>
              <div className="check-list">
                {(suite?.tasks ?? []).map((t) => {
                  const on = pickedTasks.has(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`check-row ${on ? "selected" : ""}`}
                      aria-pressed={on}
                      title={`${t.title} [${t.category}/${t.difficulty}]`}
                      onClick={() => toggle(pickedTasks, t.id, setPickedTasks)}
                    >
                      <Checkbox />
                      <span className="row-main">
                        <span className="row-title">{t.id}</span>
                        <span className="row-sub" style={{ display: "block" }}>{t.title}</span>
                      </span>
                      <span className="row-meta">{t.difficulty || "—"}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="composer-section rise" style={{ animationDelay: "120ms" }}>
            <SectionHead index="03" title="模型与智能体" note={`${pickedTargets.size} selected`} />
            {freeTargets.length > 0 && (
              <>
                <p className="target-group-label">Free models · 免费模型</p>
                <div className="check-list">
                  {freeTargets.map((t) => (
                    <TargetRow key={t.name} target={t} selected={pickedTargets.has(t.name)} onToggle={() => toggle(pickedTargets, t.name, setPickedTargets)} />
                  ))}
                </div>
              </>
            )}
            {modelTargets.length > 0 && (
              <>
                <p className="target-group-label">Model targets · 其他模型</p>
                <div className="check-list">
                  {modelTargets.map((t) => (
                    <TargetRow key={t.name} target={t} selected={pickedTargets.has(t.name)} onToggle={() => toggle(pickedTargets, t.name, setPickedTargets)} />
                  ))}
                </div>
              </>
            )}
            {builtInTargets.length > 0 && (
              <>
                <p className="target-group-label">Baselines · 内置基线</p>
                <div className="check-list">
                  {builtInTargets.map((t) => (
                    <TargetRow key={t.name} target={t} selected={pickedTargets.has(t.name)} onToggle={() => toggle(pickedTargets, t.name, setPickedTargets)} />
                  ))}
                </div>
              </>
            )}
            {pickedPaidRisk && (
              <div className="paid-warning">
                <AlertIcon />
                <span>当前选择包含非 free 模型目标，运行可能消耗 OpenCode 订阅额度。测试时建议只保留 FREE 或 oracle / nop。</span>
              </div>
            )}
          </section>

          <section className="composer-section rise" style={{ animationDelay: "160ms" }}>
            <SectionHead index="04" title="执行设置" note="RUN" />
            <div className="segmented" role="group" aria-label="Sandbox">
              {[{ v: "", label: "跟随目标" }, { v: "local", label: "LOCAL" }, { v: "docker", label: "DOCKER" }].map((o) => (
                <button key={o.v} type="button" className={sandbox === o.v ? "selected" : ""} onClick={() => setSandbox(o.v)}>{o.label}</button>
              ))}
            </div>
            <div className="settings-grid">
              <div className="stepper-box">
                <span className="mono-label">Attempts · 重复</span>
                <div className="stepper">
                  <button type="button" aria-label="减少重复次数" onClick={() => setNAttempts((v) => Math.max(1, v - 1))}>−</button>
                  <span className="stepper-value">{nAttempts}</span>
                  <button type="button" aria-label="增加重复次数" onClick={() => setNAttempts((v) => Math.min(10, v + 1))}>+</button>
                </div>
              </div>
              <div className="stepper-box">
                <span className="mono-label">Jobs · 并发</span>
                <div className="stepper">
                  <button type="button" aria-label="减少并发" onClick={() => setJobs((v) => Math.max(1, v - 1))}>−</button>
                  <span className="stepper-value">{jobs}</span>
                  <button type="button" aria-label="增加并发" onClick={() => setJobs((v) => Math.min(8, v + 1))}>+</button>
                </div>
              </div>
            </div>
            <div className="estimate-box">
              <span>预计 trial 数</span>
              <span><strong>{estimate}</strong> <span className="mono-label" style={{ color: "var(--rail-muted)" }}>{selectedTaskCount} × {pickedTargets.size} × {nAttempts}</span></span>
            </div>
            <button type="button" className="run-button" disabled={running || pickedTargets.size === 0 || !suite} onClick={() => void startRun()}>
              {running ? <><span className="live-dot on" /> 正在运行…</> : <><PlayIcon /> 开始评测 <ArrowRight /></>}
            </button>
            {running && (
              <button type="button" className="stop-button" onClick={() => void api.cancelRun()}>Stop run</button>
            )}
            {running && progress && (
              <div className="run-progress">
                <div className="run-progress-head">
                  <span>{progress.done}/{progress.total} trials</span>
                  <span>elapsed {progressElapsed}</span>
                </div>
                <span className="progress-track"><span className="progress-fill" style={{ display: "block", width: `${progressPct}%` }} /></span>
                <p>{activeProgressText}{lastProgressText ? <><br />{lastProgressText}</> : null}</p>
              </div>
            )}
          </section>

          <section className="terminal-panel rise" style={{ animationDelay: "200ms" }}>
            <div className="terminal-head">
              <span className={`live-dot ${running ? "on" : ""}`} />
              <span>Live output</span>
              <span style={{ marginLeft: "auto" }}>{log ? `${log.split("\n").length} lines` : "idle"}</span>
            </div>
            <pre ref={logRef}>
              {log || <span className="terminal-empty">No run yet. 选择目标后点击“开始评测”，这里会实时显示引擎输出。</span>}
            </pre>
          </section>
        </aside>

        <main className="main-scroll">
          <div className="main-inner">
            <div className="page-head rise">
              <div>
                <p className="mono-label">Evidence overview</p>
                <h2>结果总览</h2>
                <p>同一批任务在不同模型与智能体上的最终状态。判卷只看最终工作区，过程异常也会照常判卷。</p>
              </div>
              {group && <span className="group-id" title={group.dir}>{group.id}</span>}
            </div>

            {group ? (
              <>
                <section className="kpi-grid rise" style={{ animationDelay: "60ms" }} aria-label="运行概况">
                  <div className="kpi-card accent-top">
                    <span className="mono-label">Pass rate · 通过率</span>
                    <span className="kpi-value">{totalTrials ? `${Math.round(passRate * 100)}%` : "—"}</span>
                    <span className="kpi-sub">{totalPassed} / {totalTrials} 个 trial 通过</span>
                    <span className="progress-track"><span className={`progress-fill ${passClass(passRate)}`} style={{ display: "block", width: `${Math.round(passRate * 100)}%` }} /></span>
                  </div>
                  <div className="kpi-card">
                    <span className="mono-label">Trials · 总次数</span>
                    <span className="kpi-value">{int.format(totalTrials)}</span>
                    <span className="kpi-sub">{group.cells.length} 个目标 · {taskIds.length} 个任务</span>
                  </div>
                  <div className="kpi-card">
                    <span className="mono-label">Tokens · 非缓存</span>
                    <span className="kpi-value">{tokenUsage ? formatTokens(tokenUsage) : "—"}</span>
                    <span className="kpi-sub">{tokenUsage ? `${int.format(tokenUsage.steps)} steps · ${tokenUsage.trials} 个已计价 trial` : "当前 harness 未上报 usage"}</span>
                  </div>
                  <div className="kpi-card">
                    <span className="mono-label">Failures · 失败/错误</span>
                    <span className="kpi-value">{failureTotal}</span>
                    <span className="kpi-sub">{errorTotal} 个 harness 错误 · 已计入分母{group.suspectTasks.length ? ` · ${group.suspectTasks.length} 个可疑任务` : ""}</span>
                  </div>
                </section>

                <section className="rise" style={{ animationDelay: "100ms" }}>
                  <div className="block-head">
                    <span className="mono-label">Runs</span>
                    <h3>运行记录</h3>
                    <span className="head-note">{runs.length} groups · 最新在前</span>
                  </div>
                  <div className="history-scroll">
                    {runs.map((g) => {
                      const rate = g.trials ? groupPassed(g) / g.trials : 0;
                      const selected = g.id === group.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          className={`history-card ${selected ? "selected" : ""}`}
                          aria-pressed={selected}
                          title={g.id}
                          onClick={() => { setGroupId(g.id); setTrialName(""); }}
                        >
                          <span className="history-date">{formatGroupDate(g.id)}</span>
                          <span className="history-meta" style={{ display: "block" }}>{groupSuite(g.id)} · {g.trials} trials · {g.cells.length} targets</span>
                          <span className="history-rate">
                            {Math.round(rate * 100)}%
                            <span className="progress-track"><span className={`progress-fill ${passClass(rate)}`} style={{ display: "block", width: `${Math.round(rate * 100)}%` }} /></span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rise" style={{ animationDelay: "140ms" }}>
                  <div className="block-head">
                    <span className="mono-label">Matrix</span>
                    <h3>模型矩阵</h3>
                    <span className="head-note">每格为 passed / attempts</span>
                  </div>
                  {group.suspectTasks.length > 0 && (
                    <div className="warning-banner">
                      <AlertIcon />
                      <span>以下任务未通过自检（oracle 应为 1、nop 应为 0），结果不可信：{group.suspectTasks.join("、")}</span>
                    </div>
                  )}
                  <div className="matrix-card">
                    <table className="matrix-table">
                      <thead>
                        <tr>
                          <th>Target</th>
                          {taskIds.map((id) => <th key={id}>{id}</th>)}
                          <th>Overall</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.cells.map((c) => (
                          <tr key={c.target}>
                            <td>
                              <div className="target-cell-name">{c.target}</div>
                              <div className="target-cell-sub">{c.agent}{c.model ? ` · ${c.model}` : ""}</div>
                            </td>
                            {taskIds.map((id) => {
                              const t = c.byTask[id];
                              const rate = t && t.trials ? t.passed / t.trials : 0;
                              return (
                                <td key={id} className="pass-cell">
                                  {t ? (
                                    <>
                                      <span className="pass-fraction">{t.passed}/{t.trials}</span>
                                      <span className="progress-track"><span className={`progress-fill ${passClass(rate)}`} style={{ display: "block", width: `${Math.round(rate * 100)}%` }} /></span>
                                    </>
                                  ) : <span style={{ color: "var(--c-dim)" }}>—</span>}
                                </td>
                              );
                            })}
                            <td>
                              <span className="overall-rate">{Math.round(c.passRate * 100)}%</span>
                              <span style={{ color: "var(--c-muted)", fontSize: 11, marginLeft: 7 }}>mean {c.meanReward.toFixed(2)} · {c.errors} err</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="rise" style={{ animationDelay: "180ms" }}>
                  <div className="block-head">
                    <span className="mono-label">Evidence</span>
                    <h3>证据检查器</h3>
                    <span className="head-note">{filteredTrials.length} / {trials.length} trials</span>
                  </div>
                  <div className="evidence-grid">
                    <div className="panel-card">
                      <div className="panel-card-head">
                        <p className="mono-label">Trials</p>
                        <h4>每次尝试</h4>
                      </div>
                      <label className="search-box">
                        <SearchIcon />
                        <input value={trialQuery} onChange={(e) => setTrialQuery(e.target.value)} placeholder="搜索任务、模型或失败类型" aria-label="搜索 trial" />
                      </label>
                      <div className="trial-list">
                        {filteredTrials.map((t) => {
                          const selected = t.name === trialName;
                          const passed = t.reward >= 1;
                          return (
                            <button
                              key={t.name}
                              type="button"
                              className={`trial-row ${selected ? "selected" : ""}`}
                              aria-pressed={selected}
                              title={t.name}
                              onClick={() => setTrialName(t.name)}
                            >
                              <span className={`trial-status ${selectedTrial || t.status !== "unknown" ? (passed ? "pass" : "fail") : ""}`} />
                              <span style={{ flex: 1, minWidth: 0 }}>
                                <span className="trial-title" style={{ display: "block" }}>{t.taskId}</span>
                                <span className="trial-sub" style={{ display: "block" }}>{t.target} · attempt {t.attempt}{t.failureKind ? ` · ${t.failureKind}` : ""}{t.durationSec !== null ? ` · ${formatDuration(t.durationSec)}` : ""}</span>
                              </span>
                              <span className={`trial-reward ${passed ? "pass" : "fail"}`}>{t.reward.toFixed(1)}</span>
                            </button>
                          );
                        })}
                        {filteredTrials.length === 0 && (
                          <p style={{ margin: 0, padding: "16px 14px", color: "var(--c-muted)", fontSize: 12.5 }}>{trials.length ? "没有匹配的 trial。" : "这组运行还没有 trial 证据。"}</p>
                        )}
                      </div>
                    </div>

                    <div className="panel-card inspector">
                      {detail || selectedTrial ? (
                        <>
                          <div className="inspector-title-row">
                            <div>
                              <p className="mono-label">Reward</p>
                              <div className={`reward-number ${detailPass ? "pass" : "fail"}`}>{detailReward.toFixed(1)}</div>
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className="inspector-name">{selectedTrial?.name ?? trialName}</div>
                              <div className="inspector-sub">
                                {str("agent") !== "—" ? str("agent") : selectedTrial?.target}
                                {str("model") !== "—" ? ` · ${str("model")}` : ""}
                                {` · ${str("sandbox") === "—" ? selectedTrial?.status ?? "" : str("sandbox")}`}
                              </div>
                            </div>
                          </div>
                          <div className="metric-strip">
                            <div className="metric-cell"><span className="mono-label">Status</span><div className="metric-value">{str("status") === "—" ? selectedTrial?.status ?? "—" : str("status")}</div></div>
                            <div className="metric-cell"><span className="mono-label">Failure</span><div className="metric-value">{str("failure_kind") === "—" ? selectedTrial?.failureKind || "—" : str("failure_kind")}</div></div>
                            <div className="metric-cell"><span className="mono-label">Agent</span><div className="metric-value">{formatDuration(typeof r.agent_duration_sec === "number" ? r.agent_duration_sec : selectedTrial?.durationSec ?? null)}</div></div>
                            <div className="metric-cell"><span className="mono-label">Verifier</span><div className="metric-value">{str("verifier_duration_sec") === "—" ? "—" : `${str("verifier_duration_sec")}s`}</div></div>
                          </div>
                          <div className="tabs" role="tablist" aria-label="Trial evidence">
                            {DETAIL_TABS.map((t) => (
                              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`tab-button ${tab === t.id ? "selected" : ""}`} onClick={() => setTab(t.id)}>{t.label}</button>
                            ))}
                          </div>
                          {tab === "result" ? (
                            <div className="result-grid">
                              {resultCells.map((cell) => (
                                <div key={cell.label} className="result-cell">
                                  <span className="mono-label">{cell.label}</span>
                                  <div className={`result-value ${cell.mono ? "mono" : ""}`} style={{ whiteSpace: "pre-line" }}>{cell.value}</div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <pre className="evidence-plate">
                              {!detail ? "Loading evidence…" : tab === "diff" ? (detail.diff ? <DiffView text={detail.diff} /> : "(no diff)") : tab === "trajectory" ? detail.trajectory || "(empty)" : tab === "verifier" ? detail.verifier || "(empty)" : detail.stdout || "(empty)"}
                            </pre>
                          )}
                        </>
                      ) : (
                        <div style={{ padding: 22 }}>
                          <p className="mono-label">Inspector</p>
                          <h4 style={{ margin: "8px 0 6px", fontSize: 16 }}>选择一个 trial 查看证据</h4>
                          <p style={{ margin: 0, color: "var(--c-muted)", fontSize: 12.5, lineHeight: 1.65 }}>左侧列表会显示每次尝试的任务、目标、耗时与 reward；点开后可查看 diff、轨迹、判卷输出和结构化结果。</p>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              </>
            ) : (
              <section className="empty-panel rise">
                <BrandMark />
                <h3>还没有运行记录</h3>
                <p>在左侧新建一次评测后，结果、矩阵和每个 trial 的证据会出现在这里。建议先选择 `smoke` 套件与 `oracle` 目标，用 local 沙箱跑通完整流程。</p>
              </section>
            )}
          </div>
        </main>
      </div>
      )}

      {mode === "pro" && (
        <footer className="statusbar">
          <span>{suite ? `${suite.name} · ${selectedTaskCount} tasks · ${pickedTargets.size} targets × ${nAttempts}` : "no suite"}</span>
          <span title={doctor?.runsRoot ?? ""}>local evidence</span>
          <span className="right">{runs.length} runs · {doctor?.engine ?? "engine probing"}</span>
        </footer>
      )}
    </div>
  );
}
