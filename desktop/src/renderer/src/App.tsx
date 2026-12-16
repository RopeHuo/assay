import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Doctor, GroupInfo, Suite, TargetInfo, TrialDetail, TrialSummary, UsageInfo } from "../../preload/index";

const api = window.assayApi;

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

  const [suiteName, setSuiteName] = useState("");
  const [pickedTargets, setPickedTargets] = useState<Set<string>>(new Set());
  const [pickedTasks, setPickedTasks] = useState<Set<string>>(new Set());
  const [sandbox, setSandbox] = useState("");
  const [nAttempts, setNAttempts] = useState(1);
  const [jobs, setJobs] = useState(2);
  const [running, setRunning] = useState(false);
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
    void api.listSuites().then((s) => { setSuites(s); if (s[0]) setSuiteName(s[0].name); });
    void api.listTargets().then((t) => {
      setTargets(t);
      const preferred =
        t.find((x) => x.name === "opencode-deepseek-flash-free") ??
        t.find((x) => isFreeTarget(x)) ??
        t.find((x) => x.agent === "oracle") ??
        t[0];
      if (preferred) setPickedTargets(new Set([preferred.name]));
    });
    void refreshRuns();
    const offLog = api.onLog((text) => setLog((cur) => (cur + text).slice(-120_000)));
    const offDone = api.onDone((info) => {
      setRunning(false);
      if (info.groupDir) void refreshRuns(info.groupDir.split("/").pop() ?? undefined);
      else void refreshRuns();
    });
    return () => { offLog(); offDone(); };
  }, [refreshRuns]);

  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [log]);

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

  const toggle = (set: Set<string>, value: string, apply: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value); else next.add(value);
    apply(next);
  };

  async function startRun() {
    if (!suite || running) return;
    setLog("");
    setRunning(true);
    const res = await api.startRun({
      suitePath: suite.path,
      targets: [...pickedTargets],
      sandbox,
      nAttempts,
      jobs,
      tasks: [...pickedTasks],
    });
    if (!res.ok) { setRunning(false); setLog(`[error] ${res.error ?? "could not start"}\n`); }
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
          <span className="brand-sub" style={{ display: "block" }}>Any model × any harness</span>
        </span>
        <span style={{ flex: 1 }} />
        <span className="status-cluster">
          {doctor ? (
            <>
              <StatusPill ok={doctor.engine !== "unavailable"} label="Engine" value={doctor.engine.replace("assay ", "")} title={doctor.engine} />
              <StatusPill ok={doctor.dockerDaemon} label="Docker" value={doctor.dockerDaemon ? "Ready" : doctor.dockerCli ? "Daemon down" : "Not found"} />
              <StatusPill ok={doctor.opencode !== "not found"} label="OpenCode" value={doctor.opencode} title={doctor.opencode} />
            </>
          ) : (
            <StatusPill ok={null} label="Engine" value="Probing…" />
          )}
          <button type="button" className={`icon-button ${refreshing ? "spinning" : ""}`} title="刷新状态与运行记录" onClick={() => void refreshDoctor()}>
            <RefreshIcon />
          </button>
        </span>
      </header>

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

      <footer className="statusbar">
        <span>{suite ? `${suite.name} · ${selectedTaskCount} tasks · ${pickedTargets.size} targets × ${nAttempts}` : "no suite"}</span>
        <span title={doctor?.runsRoot ?? ""}>local evidence</span>
        <span className="right">{runs.length} runs · {doctor?.engine ?? "engine probing"}</span>
      </footer>
    </div>
  );
}
