import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDiskGuard, recordingMatcher } from "../../src/health/diskGuard.js";

const GB = 1024 ** 3;
const settings = { warnFreeGb: 20, stopFreeGb: 5, deleteOldRecordings: false };
const stamp = (day: number) => `2026-01-0${day}T10-00-00-000Z`;

afterEach(() => vi.restoreAllMocks());

function setup(dir: string, free: () => number, overrides = {}) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  const leg = { id: "archive", outputDir: dir, filenamePattern: "a_{timestamp}.mp4", active: true };
  const stop = vi.fn(async () => {
    leg.active = false;
  });
  const resume = vi.fn(async () => {
    leg.active = true;
  });
  const guard = createDiskGuard({
    getArchives: () => [leg],
    getSettings: () => ({ ...settings, ...overrides }),
    stop,
    resume,
    freeBytes: async () => free(),
  });
  return { guard, leg, stop, resume };
}

describe("disk guard", () => {
  it("warns, stops below the floor, and resumes only with comfortable room", async () => {
    let free = 15 * GB;
    const { guard, stop, resume } = setup(os.tmpdir(), () => free);

    await guard.check();
    expect(stop).not.toHaveBeenCalled();
    expect(guard.problems()[0]).toMatch(/Low disk space: 15\.0 GB/);

    free = 4 * GB;
    await guard.check();
    expect(stop).toHaveBeenCalledWith("archive");
    expect(guard.isHolding("archive")).toBe(true);

    free = 7 * GB;
    await guard.check();
    expect(resume).not.toHaveBeenCalled();

    free = 30 * GB;
    await guard.check();
    expect(resume).toHaveBeenCalledWith("archive");
    expect(guard.problems()).toEqual([]);
  });

  it("leaves a recording the user stopped alone", async () => {
    let free = 1 * GB;
    const { guard, leg, stop, resume } = setup(os.tmpdir(), () => free);
    leg.active = false;
    await guard.check();
    free = 100 * GB;
    await guard.check();
    expect(stop).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it("deletes only its own old recordings, never the newest, and only when asked to", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-disk-"));
    const names = [`a_${stamp(1)}.mp4`, `a_${stamp(2)}.mp4`, `a_${stamp(3)}.mp4`, "holiday.mp4", `b_${stamp(1)}.mp4`];
    const old = new Date(Date.now() - 3_600_000);
    for (const name of names) {
      fs.writeFileSync(path.join(dir, name), "x");
      fs.utimesSync(path.join(dir, name), old, old);
    }

    await setup(dir, () => 1 * GB).guard.check();
    expect(fs.readdirSync(dir)).toHaveLength(5);

    await setup(dir, () => 1 * GB, { deleteOldRecordings: true }).guard.check();
    expect(fs.readdirSync(dir).sort()).toEqual([`a_${stamp(3)}.mp4`, `b_${stamp(1)}.mp4`, "holiday.mp4"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("refuses to delete anything for a pattern without a timestamp", () => {
    expect(recordingMatcher("recording.mp4")).toBeUndefined();
  });
});
