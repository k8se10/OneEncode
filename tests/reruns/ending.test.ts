import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "../../src/reruns/engine.js";
import type { PickerClock } from "../../src/reruns/picker.js";
import { createRerunStore } from "../../src/reruns/store.js";

let now = new Date(2026, 5, 1, 18, 0).getTime();
const clock: PickerClock = { now: () => now, hour: () => 18, random: () => 0 };
const [a, b, c] = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"];

function setup(endWhenDone = true) {
  const store = createRerunStore(null);
  store.addOrUpdate([a, b, c].map((id) => ({ id, title: `Stream ${id[0]}`, durationSeconds: 600 })));
  store.data.endWhenDone = endWhenDone;
  const onEnd = vi.fn();
  const engine = createEngine(store, { clock, onEnd, startsOnAir: false });
  return { store, engine, onEnd };
}
type Engine = ReturnType<typeof createEngine>;

/** The video on screen finishes. */
const finish = (engine: Engine) => engine.event(engine.snapshot().seq, "ended", 0);
const wait = (engine: Engine, seconds: number) => {
  for (let i = 0; i < seconds; i++) {
    now += 1000;
    engine.snapshot();
    engine.tick();
  }
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("ending the stream by itself", () => {
  it("plays what's queued, shows a closing card, then stops once", () => {
    const { engine, onEnd } = setup();
    engine.enqueue(b);
    engine.enqueue(c);
    engine.goOnAir();
    expect(engine.snapshot()).toMatchObject({ videoId: b, next: { videoId: c } });
    finish(engine);
    expect(engine.snapshot()).toMatchObject({ videoId: c, next: null });
    finish(engine);
    expect(engine.snapshot()).toMatchObject({ videoId: null, signOff: { at: now + 30_000 } });
    wait(engine, 29);
    expect(onEnd).not.toHaveBeenCalled();
    wait(engine, 5);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(engine.status().onAir).toBe(false);
    // The closing card stays up while the platform ends the broadcast.
    expect(engine.snapshot()).toMatchObject({ videoId: null, ended: true });
    engine.goOnAir();
    expect(engine.snapshot().ended).toBe(false);
  });

  it("plays one video when nothing is queued at the start", () => {
    const { engine, onEnd } = setup();
    engine.goOnAir();
    expect(engine.snapshot().videoId).not.toBeNull();
    finish(engine);
    wait(engine, 31);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("stays on if something is queued during the closing card", () => {
    const { engine, onEnd } = setup();
    engine.goOnAir();
    finish(engine);
    engine.enqueue(c);
    wait(engine, 40);
    expect(engine.snapshot().videoId).toBe(c);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("stays on for a slot that is due soon", () => {
    const { engine } = setup();
    engine.goOnAir();
    engine.snapshot();
    engine.addSlot({ kind: "live", startsAt: now + 10 * 60_000, weekly: false, videoId: null, title: "Later", minutes: 60 });
    finish(engine);
    expect(engine.snapshot().videoId).not.toBeNull();
  });

  it("keeps playing when the switch is off", () => {
    const { engine, onEnd } = setup(false);
    engine.goOnAir();
    finish(engine);
    wait(engine, 40);
    expect(engine.snapshot().videoId).not.toBeNull();
    expect(onEnd).not.toHaveBeenCalled();
  });
});
