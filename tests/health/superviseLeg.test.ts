import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Keep logEvent() off the real filesystem (see legProcess.test.ts).
vi.mock("../../src/logging/logger.js", () => ({ logEvent: vi.fn() }));

const { superviseLeg, SOURCE_RETRY_MS } = await import("../../src/health/monitor.js");
const { createSourceGate } = await import("../../src/health/sourceGate.js");

type Spawned = {
  frame: () => void;
  exit: (stderr?: string[]) => Promise<void>;
};

/** A fake spawnLegProcess whose processes only do what the test tells them to. */
function fakeSpawner() {
  const spawned: Spawned[] = [];
  const spawn = ((_legId: string, _argv: string[], _label: string, onStats: (s: object) => void) => {
    let tail: string[] = [];
    let resolve!: (v: { code: number; signal: null }) => void;
    const exited = new Promise<{ code: number; signal: null }>((r) => (resolve = r));
    spawned.push({
      frame: () => onStats({ fps: 60 }),
      exit: async (stderr = []) => {
        tail = stderr;
        resolve({ code: 1, signal: null });
        await vi.advanceTimersByTimeAsync(0);
      },
    });
    return {
      legId: "x",
      process: { stdin: { write: () => resolve({ code: 0, signal: null }) }, kill: () => {} },
      startedAt: Date.now(),
      exited,
      markExpectedExit: () => {},
      stderrTail: () => tail,
    };
  }) as never;
  return { spawn, spawned, last: () => spawned[spawned.length - 1] };
}

const policy = { maxRestartsPerHour: 3, backoffInitialMs: 1000, backoffMaxMs: 8000 };
const base = { legId: "x", encoderLabel: "copy", buildArgv: () => [], restartPolicy: policy };

describe("superviseLeg", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for a missing source indefinitely without ever counting it as a failure", async () => {
    const f = fakeSpawner();
    const leg = superviseLeg({ ...base, spawn: f.spawn, startupWatchdogMs: null, isSourceMissing: (t) => t.includes("no source") });
    for (let i = 0; i < 50; i++) {
      await f.last().exit(["no source"]);
      expect(leg.getState()).toBe("waiting");
      await vi.advanceTimersByTimeAsync(SOURCE_RETRY_MS);
    }
    expect(f.spawned).toHaveLength(51);
    f.last().frame();
    expect(leg.getState()).toBe("running");
    await leg.stop();
  });

  it("does not kill a process that has not produced frames when the startup watchdog is off", async () => {
    const f = fakeSpawner();
    const leg = superviseLeg({ ...base, spawn: f.spawn, startupWatchdogMs: null });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(f.spawned).toHaveLength(1);
    await leg.stop();
  });

  it("keeps retrying past the restart threshold, reporting a problem instead of giving up", async () => {
    const f = fakeSpawner();
    const leg = superviseLeg({ ...base, spawn: f.spawn });
    for (let i = 0; i < 20; i++) {
      await f.last().exit();
      await vi.advanceTimersByTimeAsync(policy.backoffMaxMs);
    }
    expect(f.spawned).toHaveLength(21);
    expect(leg.getState()).toBe("problem");
    f.last().frame();
    expect(leg.getState()).toBe("running");
    await leg.stop();
  });

  it("waits on the source gate, and a source outage never counts against the leg", async () => {
    const f = fakeSpawner();
    const gate = createSourceGate();
    const leg = superviseLeg({ ...base, spawn: f.spawn, sourceGate: gate });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.spawned).toHaveLength(0);
    expect(leg.getState()).toBe("waiting");

    for (let i = 0; i < 10; i++) {
      gate.set(true);
      await vi.advanceTimersByTimeAsync(0);
      f.last().frame();
      gate.set(false);
      await f.last().exit();
      expect(leg.getState()).toBe("waiting");
    }
    gate.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.spawned).toHaveLength(11);
    await leg.stop();
  });

  it("stays stopped when stopped during a backoff or a source wait", async () => {
    const f = fakeSpawner();
    const leg = superviseLeg({ ...base, spawn: f.spawn });
    await f.last().exit();
    await leg.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.spawned).toHaveLength(1);
    expect(leg.getState()).toBe("stopped");

    const gate = createSourceGate();
    const waiting = superviseLeg({ ...base, spawn: f.spawn, sourceGate: gate });
    await waiting.stop();
    gate.set(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.spawned).toHaveLength(1);
  });
});
