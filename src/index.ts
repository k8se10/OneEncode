import path from "node:path";
import { spawn } from "node:child_process";
import { keepRunningThroughErrors, startOneEncode, type RunningApp } from "./app.js";
import { ConfigError } from "./config/load.js";
import { logEvent } from "./logging/logger.js";
import { mirrorConsoleToFile } from "./logging/consoleMirror.js";

// First thing, before anything else can log — every console.log/warn/error
// call for the rest of this process's lifetime now also lands in
// logs/oneencode-console-<date>.log, not just whatever terminal happens to
// be watching (or isn't, if the exe was double-clicked rather than launched
// from a console). See consoleMirror.ts for why this exists.
mirrorConsoleToFile();

/**
 * When running as the packaged standalone exe (npm run package:win),
 * ffmpeg.exe may be dropped in the same directory as the exe rather than
 * installed system-wide (see scripts/package-win.ps1). child_process.spawn
 * on Windows resolves a bare command name ("ffmpeg") ONLY via the PATH env
 * var — unlike Windows' own CreateProcess, it does NOT also fall back to
 * checking the launching process's own directory, so a co-located
 * ffmpeg.exe silently isn't found (confirmed: bundling it next to the exe
 * alone produced "spawn ffmpeg ENOENT"). Prepending process.execPath's
 * directory to PATH here fixes that. In a normal `tsx src/index.ts` dev run
 * process.execPath is just node.exe's own location, so this is a harmless
 * no-op there — it only does something useful for the packaged exe, where
 * process.execPath correctly points at the exe itself.
 */
if (process.platform === "win32") {
  process.env.PATH = `${path.dirname(process.execPath)};${process.env.PATH ?? ""}`;
}

/**
 * Auto-launches the system default browser to the dashboard on startup —
 * requested directly by the user, who didn't want to manually navigate to
 * the localhost URL every time. Best-effort only: a failure here (no
 * default browser configured, `start` unavailable, etc.) must never crash
 * the orchestrator itself, since the dashboard is still reachable manually.
 * `cmd /c start "" <url>` is the standard way to invoke the OS "open with
 * default app" behavior on Windows from a spawned child process — the empty
 * "" is required, otherwise `start` treats the URL as its window-title
 * argument instead of the target to open.
 */
function openBrowser(url: string): void {
  if (process.platform !== "win32") return;
  try {
    spawn("cmd", ["/c", "start", "", url], { windowsHide: true, stdio: "ignore", detached: true }).unref();
  } catch (err) {
    console.warn(`[oneencode] couldn't auto-open the dashboard in a browser: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * A double-clicked exe closes its console the moment the process exits, taking
 * the reason with it. Keep it open until the user has had a chance to read it.
 */
function holdThenExit(message: string): void {
  console.error(`\n[oneencode] ${message}`);
  if (!process.stdin.isTTY) process.exit(1);
  console.error("\nPress Enter to close this window.");
  process.stdin.resume();
  process.stdin.once("data", () => process.exit(1));
}

keepRunningThroughErrors();

/**
 * Command-line entrypoint: startup lives in app.ts (shared with the desktop
 * app), this file is the console's error handling and Ctrl+C.
 */
async function main(): Promise<void> {
  let running: RunningApp;
  try {
    running = await startOneEncode({
      onListening: () => openBrowser(running.url),
      onListenError: holdThenExit,
    });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    logEvent({ event: "config_validation_error", message: err.message });
    holdThenExit(`Your settings file has a problem, so OneEncode can't start:\n${err.message}`);
    return;
  }
  console.log(`[oneencode] Press Ctrl+C to stop.`);

  const shutdown = async () => {
    console.log(`\n[oneencode] shutting down...`);
    await running.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(`[oneencode] fatal error:`, err);
  holdThenExit(`OneEncode couldn't start: ${err instanceof Error ? err.message : String(err)}`);
});
