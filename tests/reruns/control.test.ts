import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "../../src/reruns/engine.js";
import type { PickerClock } from "../../src/reruns/picker.js";
import { createRerunStore } from "../../src/reruns/store.js";

let now = new Date(2026, 5, 1, 18, 0).getTime();
const clock: PickerClock = { now: () => now, hour: () => 18, random: () => 0 };

function setup() {
  const store = createRerunStore(null);
  store.addOrUpdate(["aaaaaaaaaaa", "bbbbbbbbbbb"].map((id) => ({ id, title: `Stream ${id[0]}`, durationSeconds: 7200 })));
  const engine = createEngine(store, { clock });
  const view = engine.snapshot();
  engine.event(view.seq, "progress", 600);
  return { engine, view };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("controlling what's on", () => {
  it("picks up 15 seconds before the point a live show cut in", () => {
    const { engine, view } = setup();
    engine.goLive();
    engine.endLive();
    expect(engine.snapshot()).toMatchObject({ videoId: view.videoId, startSeconds: 585 });
  });

  it("jumps without reloading the player, and ignores the old position it was still reporting", () => {
    const { engine, view } = setup();
    expect(engine.seek(3000)).toBe(true);
    now += 500;
    engine.event(view.seq, "progress", 601);
    expect(engine.status().position).toBe(3000);
    expect(engine.snapshot()).toMatchObject({ seq: view.seq, seek: { to: 3000 } });
    now += 2000;
    engine.event(view.seq, "progress", 3002);
    expect(engine.status().position).toBe(3002);
  });

  it("keeps a jump inside the video, and refuses one with nothing on", () => {
    const { engine } = setup();
    engine.seek(99_999);
    expect(engine.status().position).toBe(7198);
    engine.seek(-5);
    expect(engine.status().position).toBe(0);
    engine.goLive();
    expect(engine.seek(10)).toBe(false);
  });

  it("can end the opening countdown early", () => {
    const store = createRerunStore(null);
    store.addOrUpdate([{ id: "aaaaaaaaaaa", title: "Stream a", durationSeconds: 7200 }]);
    const engine = createEngine(store, { clock, startsOnAir: false });
    engine.goOnAir(60);
    expect(engine.snapshot().videoId).toBeNull();
    engine.skipOpening();
    expect(engine.snapshot().videoId).toBe("aaaaaaaaaaa");
  });
});
