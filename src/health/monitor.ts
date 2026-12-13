import type { RestartPolicy } from "../config/schema.js";
import { logEvent } from "../logging/logger.js";
import { spawnLegProcess, stopLegProcess, type LegProcessHandle } from "../legs/legProcess.js";
import type { parseFfmpegStatsLine } from "../legs/statsParser.js";
import type { SourceGate } from "./sourceGate.js";

/**
 * - starting: first attempt, no frames yet
 * - running: producing frames
 * - restarting: exited unexpectedly, retrying with backoff
 * - waiting: the source (OBS, or the combined encode for a destination leg) isn't there yet
 * - problem: restarted too often in the last hour. Still retrying, never given up.
 * - stopped: deliberately stopped
 */
export type LegSupervisorState = "starting" | "running" | "restarting" | "waiting" | "problem" | "stopped";

export interface LegSupervisorOptions {
  legId: string;
  encoderLabel: string;
  /** Called fresh on every (re)start — lets a local-file leg pick a new timestamped filename per attempt, rather than reusing/overwriting a prior partial file. */
  buildArgv: () => string[];
  restartPolicy: RestartPolicy;
  /** Milliseconds with no stats sample, after the first one, before a live process is treated as hung and force-restarted. */
  watchdogTimeoutMs?: number;
  /** Same, for a process that hasn't produced its first sample yet. `null` waits indefinitely. Defaults to watchdogTimeoutMs. */
  startupWatchdogMs?: number | null;
  /** When set, the process is only spawned while the gate is live (destination legs). */
  sourceGate?: SourceGate;
  /** Recognises "the source simply isn't there" from stderr. Such exits are retried quietly and never count as failures. */
  isSourceMissing?: (stderrTail: string[]) => boolean;
  /** Told when this process starts and stops producing frames (the combined encode drives the source gate with this). */
  onLiveChange?: (live: boolean) => void;
  /** Test seam. */
  spawn?: typeof spawnLegProcess;
}

export interface LegSupervisor {
  legId: string;
  getState(): LegSupervisorState;
  /** Resolves once the leg has produced its first stats sample (initial "ready"), on any attempt. */
  ready: Promise<void>;
  stop(): Promise<void>;
}

const DEFAULT_WATCHDOG_TIMEOUT_MS = 20_000;
/** How often to look for a source that isn't there yet. */
export const SOURCE_RETRY_MS = 3_000;
/** An attempt that produced frames for at least this long resets the backoff. */
export const STABLE_AFTER_MS = 60_000;

/** Exponential backoff, capped — pure function, unit tested directly. */
export function computeBackoffMs(attempt: number, policy: Pick<RestartPolicy, "backoffInitialMs" | "backoffMaxMs">): number {
  const raw = policy.backoffInitialMs * 2 ** Math.max(0, attempt - 1);
  return Math.min(raw, policy.backoffMaxMs);
}

/** Rolling-hour restart threshold check — pure function, unit tested directly. */
export function isOverRestartCap(
  restartTimestamps: number[],
  nowMs: number,
  policy: Pick<RestartPolicy, "maxRestartsPerHour">,
): boolean {
  const oneHourAgo = nowMs - 60 * 60 * 1000;
  const recentCount = restartTimestamps.filter((t) => t > oneHourAgo).length;
  return recentCount >= policy.maxRestartsPerHour;
}

/**
 * Owns a leg's (or the combined encode process's) full lifecycle: spawn,
 * watch, and restart with exponential backoff on any exit that wasn't a
 * deliberate stop(). It never gives up: a platform or internet outage, or OBS
 * being closed, must recover on its own. Restarting too often only changes the
 * reported state to "problem" (see restartPolicy.maxRestartsPerHour). One
 * leg's restart loop and backoff state is fully independent of every other
 * leg's — a crash loop on one destination must never affect a sibling (see
 * CLAUDE.md §5's "isolate failures per leg").
 */
export function superviseLeg(opts: LegSupervisorOptions): LegSupervisor {
  const watchdogTimeoutMs = opts.watchdogTimeoutMs ?? DEFAULT_WATCHDOG_TIMEOUT_MS;
  const startupWatchdogMs = opts.startupWatchdogMs === undefined ? watchdogTimeoutMs : opts.startupWatchdogMs;
  const spawn = opts.spawn ?? spawnLegProcess;

  let state: LegSupervisorState = "starting";
  let stopped = false;
  let currentHandle: LegProcessHandle | undefined;
  let watchdogTimer: NodeJS.Timeout | undefined;
  let liveSince: number | undefined;
  let missedInARow = 0;
  let restartTimestamps: number[] = [];

  let resolveReady: () => void;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  let signalStop: () => void;
  const stopSignal = new Promise<void>((resolve) => {
    signalStop = resolve;
  });

  /** A delay that stop() cuts short, so no timer outlives the supervisor. */
  function pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      void stopSignal.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  function clearWatchdog(): void {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = undefined;
    }
  }

  function armWatchdog(timeoutMs: number | null): void {
    clearWatchdog();
    if (timeoutMs === null) return;
    watchdogTimer = setTimeout(() => {
      if (stopped || !currentHandle) return;
      console.warn(`[oneencode] leg "${opts.legId}": no stats for ${timeoutMs}ms — treating as hung, forcing restart`);
      // stopLegProcess resolves once the process actually exits, which
      // triggers the same exit-handling path (including the restart
      // decision) as any other exit — no separate restart call needed here.
      void stopLegProcess(currentHandle);
    }, timeoutMs);
  }

  function endLive(): void {
    if (liveSince === undefined) return;
    liveSince = undefined;
    opts.onLiveChange?.(false);
  }

  function onStats(sample: ReturnType<typeof parseFfmpegStatsLine>): void {
    if (!sample || stopped) return;
    armWatchdog(watchdogTimeoutMs);
    if (liveSince === undefined) {
      if (missedInARow > 0) console.log(`[oneencode] leg "${opts.legId}": source connected`);
      liveSince = Date.now();
      missedInARow = 0;
      state = "running";
      opts.onLiveChange?.(true);
      resolveReady();
    }
  }

  async function runLoop(): Promise<void> {
    let failures = 0;
    while (!stopped) {
      if (opts.sourceGate && !opts.sourceGate.isLive()) {
        state = "waiting";
        await Promise.race([opts.sourceGate.whenLive(), stopSignal]);
        if (stopped) break;
        failures = 0;
        state = "starting";
      }

      const handle = spawn(opts.legId, opts.buildArgv(), opts.encoderLabel, onStats, {
        // The first couple of misses are logged; after that it's just noise.
        quietStart: missedInARow >= 2,
        quietExit: opts.isSourceMissing,
      });
      currentHandle = handle;
      armWatchdog(startupWatchdogMs);

      await handle.exited;
      clearWatchdog();

      const now = Date.now();
      const producedFrames = liveSince !== undefined;
      if (liveSince !== undefined && now - liveSince >= STABLE_AFTER_MS) failures = 0;
      endLive();
      if (stopped) break;

      if (!producedFrames && opts.isSourceMissing?.(handle.stderrTail())) {
        if (missedInARow === 0) console.log(`[oneencode] leg "${opts.legId}": waiting for the source to start sending video`);
        missedInARow++;
        failures = 0;
        state = "waiting";
        await pause(SOURCE_RETRY_MS);
        continue;
      }
      missedInARow = 0;

      // The source went away, not this destination: go back to waiting without counting it.
      if (opts.sourceGate && !opts.sourceGate.isLive()) continue;

      failures++;
      restartTimestamps = [...restartTimestamps.filter((t) => t > now - 60 * 60 * 1000), now];
      const wasProblem = state === "problem";
      const isProblem = isOverRestartCap(restartTimestamps, now, opts.restartPolicy);
      state = isProblem ? "problem" : "restarting";
      if (isProblem && !wasProblem) {
        logEvent({ event: "leg_unstable", legId: opts.legId, restartsLastHour: restartTimestamps.length });
      }
      const backoffMs = computeBackoffMs(failures, opts.restartPolicy);
      logEvent({
        event: "leg_restart",
        legId: opts.legId,
        attemptNumber: failures,
        backoffMs,
        reason: producedFrames ? "crashed after running" : "not producing frames yet",
      });
      await pause(backoffMs);
    }
    state = "stopped";
  }

  void runLoop();

  return {
    legId: opts.legId,
    getState: () => state,
    ready,
    stop: async () => {
      stopped = true;
      state = "stopped";
      signalStop();
      clearWatchdog();
      endLive();
      if (currentHandle) await stopLegProcess(currentHandle);
    },
  };
}
