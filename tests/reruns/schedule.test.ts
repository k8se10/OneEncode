import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine, type SlotInput } from "../../src/reruns/engine.js";
import type { PickerClock } from "../../src/reruns/picker.js";
import { occurrences, type Slot } from "../../src/reruns/schedule.js";
import { createRerunStore } from "../../src/reruns/store.js";

const MINUTE = 60_000;
const SIX_PM = new Date(2026, 5, 1, 18, 0).getTime();
let now = SIX_PM;
const clock: PickerClock = { now: () => now, hour: () => 18, random: () => 0 };
const [a, b, c] = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"];

function setup() {
  const store = createRerunStore(null);
  store.addOrUpdate([a, b, c].map((id) => ({ id, title: `Stream ${id[0]}`, durationSeconds: 7200 })));
  return { store, engine: createEngine(store, { clock }) };
}
type Engine = ReturnType<typeof createEngine>;

const slot = (over: Partial<SlotInput>): SlotInput => ({
  kind: "live",
  startsAt: now + 30 * MINUTE,
  weekly: false,
  videoId: null,
  title: "Friday night",
  minutes: 120,
  ...over,
});

/** A player on screen, its video advancing, a second at a time. */
function run(engine: Engine, minutes: number) {
  for (let i = 0; i < minutes * 60; i++) {
    now += 1000;
    const view = engine.snapshot();
    if (view.videoId) engine.event(view.seq, "progress", engine.status().position + 1);
    engine.tick();
  }
}

beforeEach(() => {
  now = SIX_PM;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("schedule", () => {
  it("starts a rerun slot on time, cutting whatever was filling", () => {
    const { engine } = setup();
    const first = engine.snapshot().videoId;
    const other = [a, b, c].find((id) => id !== first)!;
    engine.addSlot(slot({ kind: "rerun", videoId: other }));
    run(engine, 31);
    expect(engine.snapshot().videoId).toBe(other);
  });

  it("splits a rerun for a live show and finishes it afterwards", () => {
    const { engine } = setup();
    const first = engine.snapshot().videoId!;
    engine.addSlot(slot({}));
    run(engine, 26);
    expect(engine.snapshot().countdown?.title).toBe("Friday night");
    run(engine, 5);
    expect(engine.snapshot()).toMatchObject({ videoId: null, hold: { kind: "standby" } });

    engine.goLive();
    run(engine, 60);
    expect(engine.snapshot().hold?.kind).toBe("live");

    engine.endLive();
    const resumed = engine.snapshot();
    expect(resumed.videoId).toBe(first);
    expect(resumed.startSeconds).toBeGreaterThan(29 * 60);
    expect(resumed.notices.at(-1)?.text).toContain("continues");
  });

  it("carries on with reruns if a live show is never confirmed", () => {
    const { engine } = setup();
    const first = engine.snapshot().videoId;
    engine.addSlot(slot({}));
    run(engine, 42);
    const view = engine.snapshot();
    expect(view).toMatchObject({ videoId: first, hold: null });
    expect(view.notices.map((n) => n.text)).toContain("Friday night has been postponed");
  });

  it("plays a rerun slot that came due during a live show before the split one", () => {
    const { engine } = setup();
    const first = engine.snapshot().videoId!;
    const booked = [a, b, c].find((id) => id !== first)!;
    engine.goLive("Unplanned");
    engine.addSlot(slot({ kind: "rerun", videoId: booked }));
    run(engine, 40);
    expect(engine.snapshot().videoId).toBeNull();
    engine.endLive();
    const view = engine.snapshot();
    expect(view.videoId).toBe(booked);
    engine.event(view.seq, "ended", 0);
    expect(engine.snapshot().videoId).toBe(first);
  });

  it("tells viewers about every change and locks a slot's details once it starts", () => {
    const { engine } = setup();
    const made = engine.addSlot(slot({}));
    engine.updateSlot(made.id, slot({ startsAt: now + 45 * MINUTE }));
    expect(engine.snapshot().notices).toHaveLength(2);
    now += 46 * MINUTE;
    expect(() => engine.updateSlot(made.id, slot({}))).toThrow(/already started/);
    engine.removeSlot(made.id);
    expect(engine.status().schedule).toHaveLength(0);
  });

  it("carries on with reruns when a live show that's due is taken off", () => {
    const { engine } = setup();
    const first = engine.snapshot().videoId;
    const made = engine.addSlot(slot({}));
    run(engine, 31);
    expect(engine.snapshot().hold?.kind).toBe("standby");
    engine.removeSlot(made.id);
    expect(engine.snapshot()).toMatchObject({ videoId: first, hold: null });
    expect(engine.snapshot().notices.map((n) => n.text)).toContain("Friday night has been called off");
  });

  it("counts viewers into a change of programme, which live overrides", () => {
    const { engine } = setup();
    const first = engine.snapshot().videoId!;
    const other = [a, b, c].find((id) => id !== first)!;
    expect(engine.switchTo(other, 30)).toBe(true);
    expect(engine.snapshot()).toMatchObject({ videoId: first, countdown: { kind: "switch" } });
    expect(engine.snapshot().notices.at(-1)?.text).toContain("Coming up shortly");
    run(engine, 1);
    expect(engine.snapshot().videoId).toBe(other);

    engine.switchTo(first, 30);
    engine.goLive();
    engine.endLive();
    expect(engine.snapshot().videoId).toBe(other);
    expect(engine.snapshot().countdown).toBeNull();
  });

  it("never puts a bare video id on screen", () => {
    const { store, engine } = setup();
    store.get(a)!.title = a;
    engine.addSlot(slot({ kind: "rerun", videoId: a }));
    expect(engine.snapshot().notices.at(-1)?.text).toContain("A past stream");
  });

  it("refuses overlapping slots of the same kind but lets live cut into a rerun", () => {
    const { engine } = setup();
    engine.addSlot(slot({ kind: "rerun", videoId: a }));
    expect(() => engine.addSlot(slot({ kind: "rerun", videoId: b, startsAt: now + 60 * MINUTE }))).toThrow(/overlaps/);
    expect(() => engine.addSlot(slot({ startsAt: now + 60 * MINUTE }))).not.toThrow();
    expect(() => engine.addSlot(slot({ startsAt: now - MINUTE }))).toThrow(/future/);
  });

  it("repeats weekly at the same local time and can skip one week", () => {
    const weekly: Slot = { ...slot({ weekly: true }), id: "w", skipped: [] };
    const month = occurrences([weekly], now, now + 28 * 86_400_000, () => MINUTE);
    expect(month.map((o) => new Date(o.start).getHours())).toEqual([18, 18, 18, 18]);
    weekly.skipped = [month[1].start];
    expect(occurrences([weekly], now, now + 28 * 86_400_000, () => MINUTE)).toHaveLength(3);
  });
});
