import "./env.js";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, Menu, shell, Tray } from "electron";
import { keepRunningThroughErrors, startOneEncode, type RunningApp } from "../src/app.js";
import { ConfigError } from "../src/config/load.js";
import { importOldSettings } from "../src/config/importOld.js";
import { mirrorConsoleToFile } from "../src/logging/consoleMirror.js";
import { dataDir } from "./env.js";

const iconPath = path.join(app.getAppPath(), "assets", "icon.ico");

let running: RunningApp | null = null;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let toldAboutTray = false;

function showWindow(): void {
  if (!window || window.isDestroyed()) {
    if (!running) return;
    window = createWindow();
    void window.loadURL(running.url).then(showWindow);
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function createWindow(): BrowserWindow {
  const created = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "OneEncode",
    icon: iconPath,
    backgroundColor: "#0b0d10",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  created.removeMenu();
  // The window only ever shows the dashboard; real links open in the browser.
  created.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  created.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== new URL(created.webContents.getURL()).origin) event.preventDefault();
  });
  // Closing the window must never end a stream.
  created.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    created.hide();
    if (!toldAboutTray) {
      toldAboutTray = true;
      tray?.displayBalloon({
        title: "OneEncode is still running",
        content: "Your streams carry on. Right-click the tray icon to quit.",
        icon: iconPath,
      });
    }
  });
  return created;
}

function createTray(): void {
  tray = new Tray(iconPath);
  tray.setToolTip("OneEncode");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open OneEncode", click: showWindow },
      { label: "Open settings folder", click: () => void shell.openPath(dataDir) },
      { type: "separator" },
      { label: "Quit OneEncode", click: () => app.quit() },
    ]),
  );
  tray.on("click", showWindow);
}

/** First run of the installed app: offer to carry an older folder's settings over. */
async function offerImport(): Promise<void> {
  if (!app.isPackaged || fs.existsSync(path.join(dataDir, "config", "legs.local.yaml"))) return;
  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: "question",
      title: "OneEncode",
      message: "Have you used OneEncode before?",
      detail: "You can bring your platforms and settings over from an older OneEncode folder. The old folder is not changed.",
      buttons: ["I'm new here", "Choose my old folder"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 0) return;
    const picked = await dialog.showOpenDialog({ title: "Choose your old OneEncode folder", properties: ["openDirectory"] });
    if (picked.canceled) continue;
    try {
      if (importOldSettings(picked.filePaths[0], dataDir)) return;
      dialog.showErrorBox("OneEncode", "That folder has no OneEncode settings in it (no config/legs.local.yaml).");
    } catch (err) {
      dialog.showErrorBox("OneEncode", `Those settings couldn't be copied: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function fail(message: string): void {
  dialog.showErrorBox("OneEncode can't start", message);
  quitting = true;
  app.quit();
}

async function start(): Promise<void> {
  await offerImport();
  window = createWindow();
  createTray();
  try {
    running = await startOneEncode({
      onListening: () => {
        void window?.loadURL(running!.url).then(showWindow);
      },
      onListenError: fail,
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      void shell.openPath(path.join(dataDir, "config"));
      fail(`Your settings file has a problem:\n\n${err.message}`);
    } else {
      console.error("[oneencode] fatal error:", err);
      fail(err instanceof Error ? err.message : String(err));
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  keepRunningThroughErrors();
  mirrorConsoleToFile();
  app.setAppUserModelId("com.oneencode.app");
  app.on("second-instance", showWindow);
  app.on("window-all-closed", () => {});

  app.on("before-quit", (event) => {
    if (!running) {
      quitting = true;
      return;
    }
    event.preventDefault();
    if (!quitting && running.isLive()) {
      const choice = dialog.showMessageBoxSync({
        type: "warning",
        title: "OneEncode",
        message: "You're live. Quit and end your streams?",
        buttons: ["Keep streaming", "End streams and quit"],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice === 0) return;
    }
    quitting = true;
    const stopped = running.shutdown();
    // Never hang on the way out.
    const deadline = new Promise<void>((resolve) => setTimeout(resolve, 8000));
    void Promise.race([stopped, deadline]).finally(() => app.exit(0));
  });

  void app.whenReady().then(start);
}
