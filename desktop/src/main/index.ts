import { app, BrowserWindow, ipcMain, shell } from "electron";
import { checkForUpdates, getUpdateStatus, initUpdater, installUpdate } from "./updater";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)); // out/main (dev) or bundled

interface EngineCmd {
  file: string;
  prefix: string[];
}

// Dev tree: desktop/out/main -> repo root is ../../..
function devRepoRoot(): string | null {
  const root = path.resolve(here, "../../..");
  return existsSync(path.join(root, "pyproject.toml")) ? root : null;
}

function engineCommand(): EngineCmd {
  const fromEnv = process.env.ASSAY_BIN;
  if (fromEnv) return { file: fromEnv, prefix: [] };
  if (app.isPackaged) {
    return { file: path.join(process.resourcesPath, "assay-backend", "assay"), prefix: [] };
  }
  const root = devRepoRoot();
  if (root) return { file: "uv", prefix: ["run", "--project", root, "assay"] };
  return { file: "uv", prefix: ["run", "assay"] };
}

function repoRoot(): string {
  return devRepoRoot() ?? path.resolve(here, "../../..");
}

function runsRoot(): string {
  if (!app.isPackaged) return path.join(repoRoot(), "runs");
  return path.join(app.getPath("userData"), "runs");
}

function suitesRoot(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, "suites");
  return path.join(repoRoot(), "suites");
}

function targetsFile(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, "targets.example.json");
  return path.join(repoRoot(), "targets.example.json");
}

function spawnEngine(args: string[], opts: { cwd?: string } = {}): ChildProcess {
  const engine = engineCommand();
  const env = {
    ...process.env,
    PATH: `${process.env.HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}`,
  };
  // frozen dev uv needs the project dir for `uv run --project`; packaged
  // binary ignores cwd, but keep it at a writable place either way.
  return spawn(engine.file, [...engine.prefix, ...args], {
    cwd: opts.cwd ?? repoRoot(),
    env,
  });
}

function runCapture(file: string, args: string[], timeoutMs = 8000): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:/opt/homebrew/bin:${process.env.PATH ?? ""}` } });
    let out = "";
    const timer = setTimeout(() => { child.kill(); resolve(out); }, timeoutMs);
    child.stdout.on("data", (d) => { out += String(d); });
    child.stderr.on("data", (d) => { out += String(d); });
    child.on("error", () => { clearTimeout(timer); resolve(""); });
    child.on("close", () => { clearTimeout(timer); resolve(out); });
  });
}

interface Doctor {
  engine: string;
  dockerCli: boolean;
  dockerDaemon: boolean;
  opencode: string;
  claudeCode: string;
  codex: string;
  runsRoot: string;
}

function firstLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

async function doctor(): Promise<Doctor> {
  const [version, dockerVersion, dockerInfo, opencodeVersion, claudeVersion, codexVersion] = await Promise.all([
    runCapture(engineCommand().file, [...engineCommand().prefix, "--version"], 20000),
    runCapture("docker", ["--version"]),
    runCapture("docker", ["info", "--format", "{{.ServerVersion}}"]),
    runCapture("opencode", ["--version"]),
    runCapture("claude", ["--version"]),
    runCapture("codex", ["--version"]),
  ]);
  return {
    engine: version.trim() || "unavailable",
    dockerCli: dockerVersion.trim().length > 0,
    dockerDaemon: /^[0-9]/.test(dockerInfo.trim()),
    opencode: firstLine(opencodeVersion) || "not found",
    claudeCode: firstLine(claudeVersion) || "not found",
    codex: firstLine(codexVersion) || "not found",
    runsRoot: runsRoot(),
  };
}

interface SuiteTask { id: string; title: string; category: string; difficulty: string; tags: string[] }
interface Suite { name: string; path: string; tasks: SuiteTask[] }

async function listSuites(): Promise<Suite[]> {
  const rootDir = suitesRoot();
  const suites: Suite[] = [];
  let entries: string[] = [];
  try { entries = await readdir(rootDir); } catch { return suites; }
  for (const name of entries.sort()) {
    const suitePath = path.join(rootDir, name);
    if (!(await stat(suitePath).catch(() => null))?.isDirectory()) continue;
    const tasks: SuiteTask[] = [];
    for (const child of (await readdir(suitePath)).sort()) {
      const taskDir = path.join(suitePath, child);
      const instruction = path.join(taskDir, "instruction.md");
      if (!(await stat(instruction).catch(() => null))?.isFile()) continue;
      const text = await readFile(instruction, "utf8").catch(() => "");
      const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? child;
      let category = "", difficulty = "", tags: string[] = [];
      const toml = await readFile(path.join(taskDir, "task.toml"), "utf8").catch(() => "");
      category = toml.match(/category\s*=\s*"([^"]*)"/)?.[1] ?? "";
      difficulty = toml.match(/difficulty\s*=\s*"([^"]*)"/)?.[1] ?? "";
      const tagsMatch = toml.match(/tags\s*=\s*\[([^\]]*)\]/);
      if (tagsMatch) tags = [...tagsMatch[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      tasks.push({ id: child, title, category, difficulty, tags });
    }
    if (tasks.length) suites.push({ name, path: suitePath, tasks });
  }
  return suites;
}

interface TargetInfo { name: string; agent: string; model: string; sandbox: string }

async function listTargets(): Promise<TargetInfo[]> {
  try {
    const raw = JSON.parse(await readFile(targetsFile(), "utf8")) as { targets?: unknown[] };
    return (raw.targets ?? []).map((t) => {
      const o = t as Record<string, unknown>;
      return {
        name: String(o.name ?? ""),
        agent: String(o.agent ?? ""),
        model: String(o.model ?? ""),
        sandbox: String(o.sandbox ?? "local"),
      };
    });
  } catch { return []; }
}

interface RunParams {
  suitePath: string;
  targets: string[];
  sandbox: string;
  nAttempts: number;
  jobs: number;
  tasks: string[];
}

let activeRun: ChildProcess | null = null;

function startRun(win: BrowserWindow, params: RunParams): { ok: boolean; error?: string } {
  if (activeRun) return { ok: false, error: "A run is already in progress" };
  const args = ["run", "--suite", params.suitePath, "--targets", targetsFile(),
    "--runs", runsRoot(), "--n-attempts", String(params.nAttempts), "--jobs", String(params.jobs)];
  if (params.sandbox) args.push("--sandbox", params.sandbox);
  for (const t of params.targets) args.push("--target", t);
  for (const t of params.tasks) args.push("--task", t);
  const child = spawnEngine(args);
  activeRun = child;
  let buffered = "";
  let stdoutPending = "";
  const forwardStdoutLine = (line: string) => {
    if (line.startsWith("ASSAY_PROGRESS ")) {
      try {
        const p = JSON.parse(line.slice("ASSAY_PROGRESS ".length)) as Record<string, unknown>;
        win.webContents.send("run:progress", {
          event: String(p.event ?? "completed"),
          done: Number(p.done ?? 0) || 0,
          total: Number(p.total ?? 0) || 0,
          started: Number(p.started ?? 0) || 0,
          taskId: String(p.task_id ?? ""),
          target: String(p.target ?? ""),
          attempt: Number(p.attempt ?? 1) || 1,
          status: typeof p.status === "string" ? p.status : undefined,
          reward: typeof p.reward === "number" ? p.reward : undefined,
          failureKind: typeof p.failure_kind === "string" ? p.failure_kind : undefined,
          durationSec: typeof p.duration_sec === "number" ? p.duration_sec : null,
        });
      } catch {
        win.webContents.send("run:log", `${line}\n`);
      }
      return;
    }
    win.webContents.send("run:log", `${line}\n`);
  };
  const lines = (chunk: Buffer, stream: "stdout" | "stderr") => {
    const text = chunk.toString();
    if (stream === "stderr") {
      win.webContents.send("run:log", text);
      return;
    }
    buffered += text;
    stdoutPending += text;
    const parts = stdoutPending.split("\n");
    stdoutPending = parts.pop() ?? "";
    for (const line of parts) forwardStdoutLine(line);
  };
  child.stdout?.on("data", (d: Buffer) => lines(d, "stdout"));
  child.stderr?.on("data", (d: Buffer) => lines(d, "stderr"));
  child.on("error", (err) => {
    activeRun = null;
    win.webContents.send("run:log", `[spawn error] ${err.message}\n`);
    win.webContents.send("run:done", { code: -1, groupDir: null });
  });
  child.on("close", (code) => {
    if (stdoutPending) forwardStdoutLine(stdoutPending);
    activeRun = null;
    const group = buffered.match(/^group:\s*(.+)$/m)?.[1]?.trim() ?? null;
    win.webContents.send("run:done", { code, groupDir: group });
  });
  return { ok: true };
}

interface UsageInfo {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  steps: number;
  trials: number;
}

function mapUsage(raw: unknown): UsageInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw as Record<string, unknown>;
  const num = (key: string) => Number(u[key] ?? 0) || 0;
  return {
    inputTokens: num("input_tokens"),
    outputTokens: num("output_tokens"),
    reasoningTokens: num("reasoning_tokens"),
    cacheReadTokens: num("cache_read_tokens"),
    cacheWriteTokens: num("cache_write_tokens"),
    costUsd: num("cost_usd"),
    steps: num("steps"),
    trials: num("trials"),
  };
}

interface GroupInfo {
  id: string;
  dir: string;
  trials: number;
  failures: Record<string, number>;
  suspectTasks: string[];
  cells: { target: string; agent: string; model: string; trials: number; passRate: number; meanReward: number; errors: number; usage: UsageInfo | null; byTask: Record<string, { trials: number; passed: number }> }[];
}

interface TrialSummary {
  name: string;
  taskId: string;
  target: string;
  attempt: number;
  status: string;
  reward: number;
  failureKind: string;
  durationSec: number | null;
  usage: UsageInfo | null;
}

async function listRuns(): Promise<GroupInfo[]> {
  const rootDir = runsRoot();
  let entries: string[] = [];
  try { entries = await readdir(rootDir); } catch { return []; }
  const groups: GroupInfo[] = [];
  for (const id of entries.sort().reverse()) {
    const dir = path.join(rootDir, id);
    const summaryPath = path.join(dir, "summary.json");
    try {
      // summary.json is written by the Python engine in snake_case;
      // normalize to the renderer's camelCase at this boundary.
      const raw = JSON.parse(await readFile(summaryPath, "utf8")) as {
        trials: number;
        failures?: Record<string, number>;
        suspect_tasks?: string[];
        cells?: Record<string, unknown>[];
      };
      const cells = (raw.cells ?? []).map((c) => ({
        target: String(c.target ?? ""),
        agent: String(c.agent ?? ""),
        model: String(c.model ?? ""),
        trials: Number(c.trials ?? 0),
        passRate: Number(c.pass_rate ?? 0),
        meanReward: Number(c.mean_reward ?? 0),
        errors: Number(c.errors ?? 0),
        usage: mapUsage(c.usage),
        byTask: (c.by_task ?? {}) as GroupInfo["cells"][number]["byTask"],
      }));
      groups.push({ id, dir, trials: raw.trials, failures: raw.failures ?? {}, suspectTasks: raw.suspect_tasks ?? [], cells });
    } catch { /* group without summary (in-progress or failed early) */ }
  }
  return groups;
}

function safeJoin(base: string, ...parts: string[]): string {
  const target = path.resolve(base, ...parts);
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error("path escapes runs root");
  return target;
}

async function trialDetail(groupId: string, trialName: string) {
  const dir = safeJoin(runsRoot(), groupId, trialName);
  const read = (name: string) => readFile(path.join(dir, name), "utf8").catch(() => "");
  const [resultRaw, diff, trajectory, verifier, stdout] = await Promise.all([
    read("result.json"), read("diff.patch"), read("trajectory.json"),
    read("verifier-stdout.txt"), read("stdout.txt"),
  ]);
  let result: Record<string, unknown> = {};
  try { result = JSON.parse(resultRaw) as Record<string, unknown>; } catch { /* keep {} */ }
  return { result, diff, trajectory, verifier, stdout: stdout.slice(0, 200_000) };
}

async function listTrials(groupId: string): Promise<TrialSummary[]> {
  try {
    const dir = safeJoin(runsRoot(), groupId);
    const names: string[] = [];
    for (const entry of (await readdir(dir)).sort()) {
      if (entry.startsWith(".")) continue;
      const st = await stat(path.join(dir, entry)).catch(() => null);
      if (st?.isDirectory() && existsSync(path.join(dir, entry, "result.json"))) names.push(entry);
    }
    return Promise.all(names.map(async (name) => {
      const fallbackTask = name.split("__")[0] ?? name;
      const fallbackTarget = (name.split("__")[1] ?? "").replace(/#\d+$/, "");
      const attemptMatch = name.match(/#(\d+)$/);
      const summary: TrialSummary = {
        name,
        taskId: fallbackTask,
        target: fallbackTarget,
        attempt: attemptMatch ? Number(attemptMatch[1]) : 1,
        status: "unknown",
        reward: 0,
        failureKind: "",
        durationSec: null,
        usage: null,
      };
      try {
        const result = JSON.parse(await readFile(path.join(dir, name, "result.json"), "utf8")) as Record<string, unknown>;
        summary.taskId = String(result.task_id ?? summary.taskId);
        summary.target = String(result.target ?? summary.target);
        summary.attempt = Number(result.attempt ?? summary.attempt) || summary.attempt;
        summary.status = String(result.status ?? summary.status);
        summary.reward = Number(result.reward ?? 0) || 0;
        summary.failureKind = String(result.failure_kind ?? "");
        const duration = Number(result.agent_duration_sec ?? Number.NaN);
        summary.durationSec = Number.isFinite(duration) ? duration : null;
        summary.usage = mapUsage(result.usage);
      } catch { /* keep name-parsed summary */ }
      return summary;
    }));
  } catch { return []; }
}

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 700,
    title: "assay",
    backgroundColor: "#F3EFE6",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.on("closed", () => { if (mainWindow === win) mainWindow = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { void shell.openExternal(url); return { action: "deny" }; });
  ipcMain.handle("doctor", () => doctor());
  ipcMain.handle("suites:list", () => listSuites());
  ipcMain.handle("targets:list", () => listTargets());
  ipcMain.handle("runs:list", () => listRuns());
  ipcMain.handle("runs:trials", (_e, groupId: string) => listTrials(groupId));
  ipcMain.handle("trial:detail", (_e, groupId: string, trial: string) => trialDetail(groupId, trial));
  ipcMain.handle("run:start", (_e, params: RunParams) => startRun(win, params));
  ipcMain.handle("run:cancel", () => { activeRun?.kill("SIGTERM"); return { ok: true }; });
  if (process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    void win.loadFile(path.join(here, "../renderer/index.html"));
  }
}

app.whenReady().then(() => {
  ipcMain.handle("update:status", () => getUpdateStatus());
  ipcMain.handle("update:check", () => { checkForUpdates(true); });
  ipcMain.handle("update:install", () => { installUpdate(); });
  createWindow();
  void initUpdater(() => mainWindow);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
