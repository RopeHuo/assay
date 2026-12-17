import { contextBridge, ipcRenderer } from "electron";

export interface Doctor {
  engine: string;
  dockerCli: boolean;
  dockerDaemon: boolean;
  opencode: string;
  claudeCode: string;
  codex: string;
  runsRoot: string;
}
export interface SuiteTask { id: string; title: string; category: string; difficulty: string; tags: string[] }
export interface Suite { name: string; path: string; tasks: SuiteTask[] }
export interface TargetInfo { name: string; agent: string; model: string; sandbox: string }
export interface UsageInfo {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  steps: number;
  trials: number;
}
export interface RunParams {
  suitePath: string;
  targets: string[];
  sandbox: string;
  nAttempts: number;
  jobs: number;
  tasks: string[];
}
export interface GroupInfo {
  id: string;
  dir: string;
  trials: number;
  failures: Record<string, number>;
  suspectTasks: string[];
  cells: { target: string; agent: string; model: string; trials: number; passRate: number; meanReward: number; errors: number; usage: UsageInfo | null; byTask: Record<string, { trials: number; passed: number }> }[];
}
export interface TrialSummary {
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
export interface RunProgress {
  event: string;
  done: number;
  total: number;
  started: number;
  taskId: string;
  target: string;
  attempt: number;
  status?: string;
  reward?: number;
  failureKind?: string;
  durationSec?: number | null;
}
export interface UpdateStatus {
  state: "idle" | "checking" | "available" | "downloading" | "downloaded" | "not-available" | "error";
  version?: string;
  percent?: number;
  phase?: "download" | "apply";
  message?: string;
}
export interface TrialDetail {
  result: Record<string, unknown>;
  diff: string;
  trajectory: string;
  verifier: string;
  stdout: string;
}

const api = {
  doctor: (): Promise<Doctor> => ipcRenderer.invoke("doctor"),
  listSuites: (): Promise<Suite[]> => ipcRenderer.invoke("suites:list"),
  listTargets: (): Promise<TargetInfo[]> => ipcRenderer.invoke("targets:list"),
  startRun: (params: RunParams): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("run:start", params),
  cancelRun: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("run:cancel"),
  listRuns: (): Promise<GroupInfo[]> => ipcRenderer.invoke("runs:list"),
  listTrials: (groupId: string): Promise<TrialSummary[]> => ipcRenderer.invoke("runs:trials", groupId),
  trialDetail: (groupId: string, trial: string): Promise<TrialDetail> => ipcRenderer.invoke("trial:detail", groupId, trial),
  onLog: (cb: (text: string) => void) => {
    const handler = (_e: unknown, text: string) => cb(text);
    ipcRenderer.on("run:log", handler);
    return () => ipcRenderer.removeListener("run:log", handler);
  },
  onProgress: (cb: (progress: RunProgress) => void) => {
    const handler = (_e: unknown, progress: RunProgress) => cb(progress);
    ipcRenderer.on("run:progress", handler);
    return () => ipcRenderer.removeListener("run:progress", handler);
  },
  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke("update:status"),
  checkForUpdate: (): Promise<void> => ipcRenderer.invoke("update:check"),
  installUpdate: (): Promise<void> => ipcRenderer.invoke("update:install"),
  onUpdateStatus: (cb: (status: UpdateStatus) => void) => {
    const handler = (_e: unknown, status: UpdateStatus) => cb(status);
    ipcRenderer.on("update:status", handler);
    return () => ipcRenderer.removeListener("update:status", handler);
  },
  onDone: (cb: (info: { code: number; groupDir: string | null }) => void) => {
    const handler = (_e: unknown, info: { code: number; groupDir: string | null }) => cb(info);
    ipcRenderer.on("run:done", handler);
    return () => ipcRenderer.removeListener("run:done", handler);
  },
};

contextBridge.exposeInMainWorld("assayApi", api);
export type AssayApi = typeof api;
