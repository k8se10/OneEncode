import { spawn, type ChildProcess } from "node:child_process";
import readline from "node:readline";
import path from "node:path";
import { logEvent } from "../logging/logger.js";
import { resourcePath } from "../paths.js";

const MEDIAMTX_EXE = resourcePath("tools/mediamtx/mediamtx.exe");
const MEDIAMTX_CONFIG = path.resolve(process.cwd(), "config/mediamtx.yml");
const RESPAWN_DELAY_MS = 3_000;

export interface RelayServerHandle {
  /** The current MediaMTX process (replaced on every respawn). */
  process: ChildProcess;
  /** Resolves once MediaMTX has first logged that its RTMP listener is up. */
  ready: Promise<void>;
  /** A plain-English description of why the relay is down, or undefined while it's up. */
  problem(): string | undefined;
  /** Stop respawning. Called before the process is killed on shutdown. */
  stopped: boolean;
}

/** Turns MediaMTX's own output into something a streamer can act on. */
export function describeRelayFailure(lastError: string): string {
  if (/bind|address already in use|only one usage/i.test(lastError)) {
    return "The relay server can't start because its port is already in use. Close any other copy of OneEncode or other RTMP server.";
  }
  return `The relay server (MediaMTX) is not running${lastError ? `: ${lastError}` : ""}. Retrying.`;
}

/**
 * Spawns the local MediaMTX relay server. This is the process that lets N
 * independent leg processes each read the mezzanine stream without any of
 * them touching the original source — see CLAUDE.md §1 for why this exists.
 * Everything depends on it, so it is respawned for as long as OneEncode runs.
 */
export function startRelayServer(): RelayServerHandle {
  let resolveReady: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let problem: string | undefined;
  let reported: string | undefined;
  let handle: RelayServerHandle;

  function launch(): ChildProcess {
    const child = spawn(MEDIAMTX_EXE, [MEDIAMTX_CONFIG], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let lastError = "";
    let ended = false;

    const onLine = (line: string) => {
      if (line.includes("[RTMP] started with listener")) {
        problem = reported = undefined;
        logEvent({ event: "relay_health", status: "up", detail: "mediamtx RTMP listener ready" });
        resolveReady();
      } else if (/ ERR /.test(line)) {
        lastError = line.slice(line.indexOf(" ERR ") + 5);
      }
    };
    readline.createInterface({ input: child.stdout! }).on("line", onLine);
    readline.createInterface({ input: child.stderr! }).on("line", onLine);

    const onEnd = (detail: string) => {
      if (ended || handle.stopped) return;
      ended = true;
      problem = describeRelayFailure(lastError || detail);
      // Say it once per distinct cause rather than every few seconds.
      if (problem !== reported) {
        reported = problem;
        logEvent({ event: "relay_health", status: "down", detail: problem });
        console.error(`[oneencode] ${problem}`);
      }
      setTimeout(() => {
        if (!handle.stopped) handle.process = launch();
      }, RESPAWN_DELAY_MS);
    };
    child.on("close", (code) => onEnd(`it exited with code ${code}`));
    child.on("error", (err) => onEnd(`it could not be launched (${err.message})`));

    return child;
  }

  handle = { process: undefined as unknown as ChildProcess, ready, problem: () => problem, stopped: false };
  handle.process = launch();
  return handle;
}

/**
 * MediaMTX has no graceful-quit stdin protocol like ffmpeg does, so a plain
 * kill is the correct shutdown path here. On Windows this is a tree-kill by
 * PID (taskkill /T) rather than child.kill() — plain child.kill() only
 * targets the immediate process and has been observed (Phase 1 testing) to
 * leave the process running when the parent Node process itself was
 * terminated abruptly rather than exiting through its own SIGINT handler.
 */
export function stopRelayServer(handle: RelayServerHandle): void {
  handle.stopped = true;
  const pid = handle.process.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    handle.process.kill();
  }
}
