import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Doctor, GroupInfo, Suite, TargetInfo, TrialDetail } from "../../preload/index";

const api = window.assayApi;

function Pill({ ok, label, value }: { ok: boolean | null; label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 border px-2 py-1" style={{ borderColor: "var(--c-line-strong)" }}>
      <span
        className="inline-block h-1.5 w-1.5"
        style={{ background: ok === null ? "var(--c-dim)" : ok ? "var(--c-success)" : "var(--c-danger)" }}
      />
      <span className="mono-label">{label}</span>
      <span className="text-xs">{value}</span>
    </span>
  );
}

type DetailTab = "diff" | "trajectory" | "verifier" | "output" | "result";

export default function App() {
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [suites, setSuites] = useState<Suite[]>([]);
  const [targets, setTargets] = useState<TargetInfo[]>([]);
  const [runs, setRuns] = useState<GroupInfo[]>([]);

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
  const [trials, setTrials] = useState<string[]>([]);
  const [trialName, setTrialName] = useState("");
  const [detail, setDetail] = useState<TrialDetail | null>(null);
  const [tab, setTab] = useState<DetailTab>("diff");

  const suite = suites.find((s) => s.name === suiteName) ?? suites[0];
  const group = runs.find((g) => g.id === groupId) ?? runs[0];

  const refreshRuns = useCallback(async (selectId?: string) => {
    const list = await api.listRuns();
    setRuns(list);
    if (selectId) setGroupId(selectId);
    else if (list.length) setGroupId((cur) => (list.some((g) => g.id === cur) ? cur : list[0].id));
  }, []);

  useEffect(() => {
    void api.doctor().then(setDoctor);
    void api.listSuites().then((s) => { setSuites(s); if (s[0]) setSuiteName(s[0].name); });
    void api.listTargets().then((t) => {
      setTargets(t);
      const preferred = t.find((x) => x.name === "opencode-default") ?? t.find((x) => x.agent !== "oracle" && x.agent !== "nop") ?? t[0];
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
    setPickedTasks(new Set());
    setTrialName("");
    if (!group) return;
    void api.listTrials(group.id).then(setTrials);
  }, [group]);

  useEffect(() => {
    if (!group || !trialName) { setDetail(null); return; }
    void api.trialDetail(group.id, trialName).then(setDetail);
  }, [group, trialName]);

  const taskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const cell of group?.cells ?? []) for (const id of Object.keys(cell.byTask ?? {})) ids.add(id);
    return [...ids].sort();
  }, [group]);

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

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b px-5 py-3" style={{ borderColor: "var(--c-line-strong)", paddingLeft: 84 }}>
        <span className="text-lg font-semibold tracking-tight">assay</span>
        <span className="mono-label">any model × any harness</span>
        <span className="flex-1" />
        {doctor ? (
          <>
            <Pill ok={doctor.engine !== "unavailable"} label="engine" value={doctor.engine.replace("assay ", "")} />
            <Pill ok={doctor.dockerDaemon} label="docker" value={doctor.dockerDaemon ? "daemon up" : doctor.dockerCli ? "daemon down" : "not found"} />
            <Pill ok={doctor.opencode !== "not found"} label="opencode" value={doctor.opencode} />
          </>
        ) : <Pill ok={null} label="engine" value="probing…" />}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* left: run form + log */}
        <aside className="flex w-[340px] shrink-0 flex-col gap-4 overflow-y-auto border-r p-4" style={{ borderColor: "var(--c-line-strong)" }}>
          <section>
            <p className="mono-label mb-2">Suite</p>
            <div className="flex flex-col gap-1">
              {suites.map((s) => (
                <button key={s.name} onClick={() => setSuiteName(s.name)}
                  className="border px-3 py-2 text-left text-[13px]"
                  style={{
                    borderColor: suite?.name === s.name ? "var(--c-ink)" : "var(--c-line)",
                    background: suite?.name === s.name ? "var(--c-panel)" : "transparent",
                    borderLeft: suite?.name === s.name ? "3px solid var(--c-accent)" : "3px solid var(--c-line)",
                  }}>
                  {s.name} <span style={{ color: "var(--c-muted)" }}>· {s.tasks.length} tasks</span>
                </button>
              ))}
              {suites.length === 0 && <p className="text-[13px]" style={{ color: "var(--c-muted)" }}>no suites found</p>}
            </div>
          </section>

          <section>
            <p className="mono-label mb-2">Tasks (empty = all)</p>
            <div className="flex flex-wrap gap-1.5">
              {(suite?.tasks ?? []).map((t) => {
                const on = pickedTasks.has(t.id);
                return (
                  <button key={t.id} onClick={() => toggle(pickedTasks, t.id, setPickedTasks)}
                    className="border px-2 py-1 text-xs"
                    title={`${t.title} [${t.category}/${t.difficulty}]`}
                    style={{
                      borderColor: on ? "var(--c-ink)" : "var(--c-line-strong)",
                      background: on ? "var(--c-accent-soft)" : "transparent",
                      color: on ? "var(--c-ink)" : "var(--c-muted)",
                    }}>{t.id}</button>
                );
              })}
            </div>
          </section>

          <section>
            <p className="mono-label mb-2">Targets</p>
            <div className="flex flex-col gap-1">
              {targets.map((t) => (
                <label key={t.name} className="flex cursor-pointer items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={pickedTargets.has(t.name)}
                    onChange={() => toggle(pickedTargets, t.name, setPickedTargets)} />
                  <span className="font-medium whitespace-nowrap">{t.name}</span>
                  <span className="min-w-0 break-all" style={{ color: "var(--c-muted)" }}>{t.agent}{t.model ? ` · ${t.model}` : ""} · {t.sandbox}</span>
                </label>
              ))}
            </div>
          </section>

          <section className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1">
              <span className="mono-label">Sandbox</span>
              <select value={sandbox} onChange={(e) => setSandbox(e.target.value)} className="border px-2 py-1.5 text-[13px]" style={{ borderColor: "var(--c-line-strong)", background: "var(--c-panel)", color: "var(--c-ink)" }}>
                <option value="">per target</option>
                <option value="local">local</option>
                <option value="docker">docker</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="mono-label">Attempts</span>
              <input type="number" min={1} max={10} value={nAttempts} onChange={(e) => setNAttempts(Math.max(1, Number(e.target.value) || 1))}
                className="border px-2 py-1.5 text-[13px]" style={{ borderColor: "var(--c-line-strong)", background: "var(--c-panel)", color: "var(--c-ink)" }} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="mono-label">Jobs</span>
              <input type="number" min={1} max={8} value={jobs} onChange={(e) => setJobs(Math.max(1, Number(e.target.value) || 1))}
                className="border px-2 py-1.5 text-[13px]" style={{ borderColor: "var(--c-line-strong)", background: "var(--c-panel)", color: "var(--c-ink)" }} />
            </label>
          </section>

          <div className="flex gap-2">
            <button disabled={running || pickedTargets.size === 0} onClick={() => void startRun()}
              className="h-[42px] flex-1 text-[11px] font-semibold tracking-[0.08em] uppercase disabled:opacity-40"
              style={{ background: "var(--c-ink)", color: "var(--c-bg)" }}>
              {running ? "Running…" : "Run evaluation"}
            </button>
            {running && (
              <button onClick={() => void api.cancelRun()} className="h-[42px] border px-4 text-[11px] tracking-[0.08em] uppercase"
                style={{ borderColor: "var(--c-line-strong)" }}>Cancel</button>
            )}
          </div>

          <section className="flex min-h-[180px] flex-1 flex-col">
            <p className="mono-label mb-2">Live log</p>
            <pre ref={logRef} className="plate-dark flex-1 overflow-auto border p-3" style={{ borderColor: "var(--c-line-strong)" }}>
              {log || "No run yet. Pick targets and press Run evaluation."}
            </pre>
          </section>
        </aside>

        {/* right: history + matrix + trial detail */}
        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5">
          <p className="mono-label mb-2">Run history</p>
          <div className="mb-4 flex flex-wrap gap-1.5">
            {runs.map((g) => (
              <button key={g.id} onClick={() => { setGroupId(g.id); setTrialName(""); }}
                className="border px-2.5 py-1.5 text-xs"
                style={{
                  borderColor: group?.id === g.id ? "var(--c-ink)" : "var(--c-line)",
                  background: group?.id === g.id ? "var(--c-panel)" : "transparent",
                  borderLeft: group?.id === g.id ? "3px solid var(--c-accent)" : "3px solid var(--c-line)",
                  fontFamily: "ui-monospace, Menlo, monospace",
                }}>{g.id}</button>
            ))}
            {runs.length === 0 && <p className="text-[13px]" style={{ color: "var(--c-muted)" }}>No runs yet — evidence will appear here.</p>}
          </div>

          {group && (
            <>
              <p className="mono-label mb-2">Matrix · {group.trials} trials · failures {JSON.stringify(group.failures)}</p>
              <div className="overflow-x-auto border" style={{ borderColor: "var(--c-line-strong)", background: "var(--c-panel)" }}>
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr>
                      <th className="border-b px-3 py-2 text-left" style={{ borderColor: "var(--c-line)" }}>target</th>
                      {taskIds.map((id) => <th key={id} className="border-b px-3 py-2 text-left whitespace-nowrap" style={{ borderColor: "var(--c-line)" }}>{id}</th>)}
                      <th className="border-b px-3 py-2 text-left" style={{ borderColor: "var(--c-line)" }}>overall</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.cells.map((c) => (
                      <tr key={c.target}>
                        <td className="border-b px-3 py-2 font-semibold whitespace-nowrap" style={{ borderColor: "var(--c-line)", borderLeft: "3px solid var(--c-accent)" }}>{c.target}</td>
                        {taskIds.map((id) => {
                          const t = c.byTask[id];
                          return <td key={id} className="border-b px-3 py-2 whitespace-nowrap" style={{ borderColor: "var(--c-line)" }}>{t ? `${t.passed}/${t.trials}` : "—"}</td>;
                        })}
                        <td className="border-b px-3 py-2 whitespace-nowrap" style={{ borderColor: "var(--c-line)" }}>
                          {(c.passRate * 100).toFixed(0)}% <span style={{ color: "var(--c-muted)" }}>(mean {c.meanReward.toFixed(2)}, {c.errors} err)</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="mono-label mt-5 mb-2">Trials — click to inspect evidence</p>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {trials.map((t) => (
                  <button key={t} onClick={() => setTrialName(t)}
                    className="border px-2 py-1 text-xs"
                    style={{
                      borderColor: trialName === t ? "var(--c-ink)" : "var(--c-line-strong)",
                      background: trialName === t ? "var(--c-accent-soft)" : "transparent",
                      fontFamily: "ui-monospace, Menlo, monospace",
                    }}>{t}</button>
                ))}
              </div>

              {detail ? (
                <section className="border" style={{ borderColor: "var(--c-line-strong)" }}>
                  <div className="flex flex-wrap items-center gap-4 border-b px-3 py-2" style={{ borderColor: "var(--c-line)", background: "var(--c-panel)" }}>
                    <span className="text-[13px] font-semibold">reward {str("reward")}</span>
                    <span className="text-[13px]" style={{ color: "var(--c-muted)" }}>status {str("status")}</span>
                    <span className="text-[13px]" style={{ color: "var(--c-muted)" }}>failure {str("failure_kind") || "—"}</span>
                    <span className="text-[13px]" style={{ color: "var(--c-muted)" }}>agent {str("agent_duration_sec")}s · verifier {str("verifier_duration_sec")}s</span>
                    <span className="flex-1" />
                    {(["diff", "trajectory", "verifier", "output", "result"] as DetailTab[]).map((t) => (
                      <button key={t} onClick={() => setTab(t)} className="mono-label"
                        style={{ color: tab === t ? "var(--c-accent)" : "var(--c-muted)", textDecoration: tab === t ? "underline" : "none" }}>{t}</button>
                    ))}
                  </div>
                  {tab === "result" ? (
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 p-3 text-[12.5px]">
                      {Object.entries(r).map(([k, v]) => (
                        <div key={k} className="flex gap-2">
                          <span className="mono-label shrink-0 pt-0.5">{k}</span>
                          <span className="break-all">{Array.isArray(v) ? v.join(", ") || "—" : typeof v === "object" ? JSON.stringify(v) : String(v)}</span>
                        </div>
                      ))}
                      <div className="flex gap-2"><span className="mono-label shrink-0 pt-0.5">changed</span><span>{list("changed_files").join(", ") || "—"}</span></div>
                      <div className="flex gap-2"><span className="mono-label shrink-0 pt-0.5">added</span><span>{list("added_files").join(", ") || "—"}</span></div>
                      <div className="flex gap-2"><span className="mono-label shrink-0 pt-0.5">removed</span><span>{list("removed_files").join(", ") || "—"}</span></div>
                    </div>
                  ) : (
                    <pre className="evidence max-h-[380px] overflow-auto p-3">
                      {tab === "diff" ? detail.diff || "(no diff)" : tab === "trajectory" ? detail.trajectory || "(empty)" : tab === "verifier" ? detail.verifier || "(empty)" : detail.stdout || "(empty)"}
                    </pre>
                  )}
                </section>
              ) : (
                <p className="text-[13px]" style={{ color: "var(--c-muted)" }}>Select a trial to inspect its diff, trajectory and verifier output.</p>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
