import { app, BrowserWindow, dialog } from "electron";
import type { SparkleBridge, SparkleBridgeEvent } from "electron-sparkle-updater";

// Sparkle (EdDSA-signed appcast on GitHub Releases) is the macOS update path:
// it works with ad-hoc signing, unlike Squirrel.Mac behind electron-updater.
// The private half of this keypair lives outside the repo at
// ~/.config/assay/sparkle-ed25519.key; only the public key is embedded here.
const FEED_URL =
  process.env.ASSAY_SPARKLE_FEED_URL ??
  "https://github.com/RopeHuo/assay/releases/latest/download/appcast.xml";
const PUBLIC_KEY =
  process.env.ASSAY_SPARKLE_PUBLIC_KEY ??
  "2B6p0ECcnM4uATIvn9deVcXIL2D41o6rfc08eqjDw4c=";
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const INITIAL_CHECK_DELAY_MS = 10_000;

export interface UpdateStatus {
  state: "idle" | "checking" | "available" | "downloading" | "downloaded" | "not-available" | "error";
  version?: string;
  percent?: number;
  phase?: "download" | "apply";
  message?: string;
}

let bridge: SparkleBridge | null = null;
let status: UpdateStatus = { state: "idle" };
let currentVersion: string | null = null;
let manualCheck = false;
let checking = false;
let initialized = false;
let initialTimer: NodeJS.Timeout | null = null;
let checkTimer: NodeJS.Timeout | null = null;
let getWindow: () => BrowserWindow | null = () => null;

export function getUpdateStatus(): UpdateStatus {
  return status;
}

export async function initUpdater(windowGetter: () => BrowserWindow | null): Promise<void> {
  getWindow = windowGetter;
  if (initialized || !app.isPackaged || process.platform !== "darwin") return;
  initialized = true;

  app.once("will-quit", () => {
    if (initialTimer) clearTimeout(initialTimer);
    if (checkTimer) clearInterval(checkTimer);
    initialTimer = null;
    checkTimer = null;
    bridge?.setEventHandler(null);
    bridge = null;
  });

  try {
    const { loadSparkleBridgeForApp } = await import("electron-sparkle-updater");
    bridge = await loadSparkleBridgeForApp((message) => {
      console.log("[sparkle]", message);
    });
  } catch (error) {
    setStatus({ state: "error", message: errorMessage(error) });
    return;
  }

  if (!bridge) {
    setStatus({ state: "error", message: "The macOS update bridge could not be loaded." });
    return;
  }

  if (!bridge.init({ appcastUrl: FEED_URL, publicEdKey: PUBLIC_KEY })) {
    setStatus({ state: "error", message: "Sparkle could not be initialized." });
    bridge = null;
    return;
  }

  bridge.setEventHandler(handleSparkleEvent);
  // We drive checks ourselves so lifecycle events always reach the UI;
  // Sparkle's own scheduled driver would check silently with no events.
  bridge.setAutomaticChecks(false);
  initialTimer = setTimeout(() => checkForUpdates(false), INITIAL_CHECK_DELAY_MS);
  checkTimer = setInterval(() => checkForUpdates(false), CHECK_INTERVAL_MS);
}

export function checkForUpdates(manual = true): void {
  if (!bridge) {
    if (manual) {
      void showMessage(
        "error",
        "暂时不能检查更新",
        process.env.ASSAY_SPARKLE_FEED_URL
          ? "这个安装包的更新组件没有加载成功。"
          : "请在正式安装版里检查更新（开发版不检查）。",
      );
    }
    return;
  }
  if (checking || status.state === "downloading" || status.state === "downloaded") return;
  checking = true;
  manualCheck = manual;
  currentVersion = null;
  setStatus({ state: "checking" });
  try {
    bridge.checkForUpdates();
  } catch (error) {
    handleUpdateError(error);
  }
}

export function installUpdate(): void {
  if (!bridge) return;
  try {
    bridge.installUpdateNow();
  } catch (error) {
    handleUpdateError(error);
  }
}

function handleSparkleEvent(event: SparkleBridgeEvent): void {
  switch (event.type) {
    case "checking":
      setStatus({ state: "checking" });
      break;
    case "update-available":
      currentVersion = event.version ?? null;
      setStatus({ state: "available", version: currentVersion ?? "" });
      break;
    case "download-progress": {
      if (!currentVersion) currentVersion = event.version ?? null;
      setStatus({
        state: "downloading",
        version: currentVersion ?? "",
        percent: Math.max(0, Math.min(100, Math.round(event.percent ?? 0))),
        phase: event.phase === "apply" ? "apply" : "download",
      });
      break;
    }
    case "update-downloaded":
      currentVersion = event.version ?? currentVersion;
      checking = false;
      manualCheck = false;
      setStatus({ state: "downloaded", version: currentVersion ?? "" });
      // If the user ignores the restart prompt, the next quit installs it.
      bridge?.installUpdateOnQuit();
      break;
    case "update-not-available":
      checking = false;
      currentVersion = null;
      if (manualCheck) {
        setStatus({ state: "not-available" });
        void showMessage("info", "已经是最新版本了", `当前版本 v${app.getVersion()}`);
      } else {
        setStatus({ state: "idle" });
      }
      manualCheck = false;
      break;
    case "error":
      handleUpdateError(event.message ?? "Unknown update error.");
      break;
  }
}

function handleUpdateError(error: unknown): void {
  const message = errorMessage(error);
  checking = false;
  const wasManual = manualCheck;
  manualCheck = false;
  // Background failures stay silent; only manual checks surface them.
  if (wasManual || currentVersion) {
    setStatus({ state: "error", message });
  } else {
    setStatus({ state: "idle" });
  }
  if (wasManual) {
    void showMessage("error", "检查更新失败", message);
  }
}

function setStatus(next: UpdateStatus): void {
  status = next;
  getWindow()?.webContents.send("update:status", next);
}

async function showMessage(type: "info" | "error", message: string, detail: string): Promise<void> {
  const win = BrowserWindow.getFocusedWindow() ?? getWindow() ?? BrowserWindow.getAllWindows()[0];
  const options = { type, message, detail, buttons: ["OK"] as string[], noLink: true };
  if (win) await dialog.showMessageBox(win, options);
  else await dialog.showMessageBox(options);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
